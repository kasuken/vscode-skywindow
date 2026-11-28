# Captures a real VS Code window running Sky Window, for the README.
# It starts the installed VS Code with a throwaway profile pinned to a demo city
# (so the picture never shows where you are), opens a file and the Sky Window
# panel, then grabs only that window with PrintWindow.
#   .\tools\capture.ps1 -Out docs\vscode.png [-City Amsterdam] [-Width 1500 -Height 920]
param(
    [string] $Out = "docs\vscode.png",
    [string] $City = "Amsterdam",
    [int] $Width = 1500,
    [int] $Height = 920,
    [int] $SettleSeconds = 14,
    [int] $Wider = 4,
    [int] $Taller = 0,
    [string] $Hover = "",   # "x,y" to rest the pointer on, e.g. the status bar item
    [string] $Drags = "",   # "x1,y1,x2,y2;..." sash drags in window pixels, e.g. "229,450,520,450;380,727,380,360"
    [string] $Open = "src\extension.ts",
    [string] $Code = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..").Path
$profile = Join-Path $env:TEMP ("skywindow-shot-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force "$profile\data\User", "$profile\extensions" | Out-Null
@{
    "skyWindow.location.city" = $City
    "workbench.colorTheme" = "Default Dark Modern"
    "workbench.startupEditor" = "none"
    "workbench.secondarySideBar.defaultVisibility" = "hidden"
    "chat.commandCenter.enabled" = $false
    "workbench.tips.enabled" = $false
    "editor.minimap.enabled" = $false
    "window.zoomLevel" = 0
} | ConvertTo-Json | Set-Content "$profile\data\User\settings.json" -Encoding UTF8

Add-Type -ReferencedAssemblies System.Drawing.Common, System.Drawing.Primitives, System.Private.Windows.GdiPlus, System.Private.Windows.Core, System.Threading.Thread -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class Grab {
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int w, int h, bool repaint);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPoint(IntPtr hWnd, POINT p);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    static IntPtr Pos(int x, int y) { return (IntPtr)((y << 16) | (x & 0xFFFF)); }
    // drags inside the window with posted mouse messages: the real pointer never moves
    public static void Hover(IntPtr top, int x, int y) {
        var p = new POINT { X = x, Y = y };
        IntPtr h = ChildWindowFromPoint(top, p);
        if (h == IntPtr.Zero) h = top;
        for (int i = 0; i < 6; i++) { PostMessage(h, 0x200, IntPtr.Zero, Pos(x + (i % 2), y)); System.Threading.Thread.Sleep(80); }
    }
    public static void Drag(IntPtr top, int x1, int y1, int x2, int y2) {
        var p = new POINT { X = x1, Y = y1 };
        IntPtr h = ChildWindowFromPoint(top, p);
        if (h == IntPtr.Zero) h = top;
        for (int i = 0; i < 4; i++) { PostMessage(h, 0x200, IntPtr.Zero, Pos(x1, y1 + (i % 2))); System.Threading.Thread.Sleep(60); }
        PostMessage(h, 0x201, (IntPtr)1, Pos(x1, y1)); System.Threading.Thread.Sleep(120);
        for (int i = 1; i <= 20; i++) {
            PostMessage(h, 0x200, (IntPtr)1, Pos(x1 + (x2 - x1) * i / 20, y1 + (y2 - y1) * i / 20));
            System.Threading.Thread.Sleep(25);
        }
        PostMessage(h, 0x202, IntPtr.Zero, Pos(x2, y2)); System.Threading.Thread.Sleep(200);
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    public static IntPtr Find(string part) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h)) return true;
            var sb = new StringBuilder(512);
            GetWindowText(h, sb, 512);
            if (sb.ToString().Contains(part)) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    public static void Save(IntPtr h, string path) {
        RECT r; GetWindowRect(h, out r);
        using (var bmp = new Bitmap(r.Right - r.Left, r.Bottom - r.Top, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bmp)) {
            IntPtr dc = g.GetHdc();
            PrintWindow(h, dc, 2);   // PW_RENDERFULLCONTENT: needed for Chromium windows
            g.ReleaseHdc(dc);
            bmp.Save(path, ImageFormat.Png);
        }
    }
}
"@

Push-Location $root
npm run compile | Out-Null
Pop-Location
$env:SKYWINDOW_HOLD_MS = "$($SettleSeconds * 1000)"
$env:SKYWINDOW_OPEN = (Join-Path $root $Open)
$env:SKYWINDOW_READY_FILE = "$profile\ready.txt"
$env:SKYWINDOW_WIDER = "$Wider"
$env:SKYWINDOW_TALLER = "$Taller"
$arguments = @(
    "`"$root`"",
    "--extensionDevelopmentPath=`"$root`"",
    "--extensionTestsPath=`"$root\out\test\integration`"",
    "--user-data-dir=`"$profile\data`"",
    "--extensions-dir=`"$profile\extensions`"",
    "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes"
)
$process = Start-Process -FilePath $Code -ArgumentList $arguments -PassThru -RedirectStandardOutput "$profile\out.txt" -RedirectStandardError "$profile\err.txt"
try {
    $window = [IntPtr]::Zero
    for ($i = 0; $i -lt 60 -and $window -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $window = [Grab]::Find("Extension Development Host")
    }
    if ($window -eq [IntPtr]::Zero) { throw "the VS Code test window never appeared" }
    [Grab]::MoveWindow($window, 40, 40, $Width, $Height, $true) | Out-Null
    # wait for the test to say the panel is open, sized and drawn
    for ($i = 0; $i -lt 180 -and -not (Test-Path "$profile\ready.txt"); $i++) { Start-Sleep -Milliseconds 500 }
    if (-not (Test-Path "$profile\ready.txt")) { throw "the test never reported the window ready" }
    foreach ($drag in ($Drags -split ";" | Where-Object { $_ })) {
        $n = $drag -split "," | ForEach-Object { [int]$_ }
        [Grab]::Drag($window, $n[0], $n[1], $n[2], $n[3])
        Start-Sleep -Milliseconds 600
    }
    if ($Hover) {
        $n = $Hover -split "," | ForEach-Object { [int]$_ }
        [Grab]::Hover($window, $n[0], $n[1])
    }
    Start-Sleep -Seconds 2
    $target = Join-Path $root $Out
    [Grab]::Save($window, $target)
    "saved $target"
    $process.WaitForExit(60000) | Out-Null
    Get-Content "$profile\out.txt" -ErrorAction SilentlyContinue | Select-String "SKYWINDOW" | ForEach-Object { $_.Line }
} finally {
    if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue
}
