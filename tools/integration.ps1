# Runs the integration test in the VS Code installed on this machine, with a
# throwaway profile, so it never touches your own settings or extensions.
#   .\tools\integration.ps1 [-HoldMs 8000]
param(
    [string] $Code = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe",
    [int] $HoldMs = 0
)
$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\.."
$profile = Join-Path $env:TEMP ("skywindow-test-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force "$profile\data", "$profile\extensions" | Out-Null

Push-Location $root
npm run compile | Out-Null
Pop-Location

$env:SKYWINDOW_HOLD_MS = "$HoldMs"
$arguments = @(
    "--extensionDevelopmentPath=$root",
    "--extensionTestsPath=$root\out\test\integration",
    "--user-data-dir=$profile\data",
    "--extensions-dir=$profile\extensions",
    "--disable-extensions",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes"
)
$process = Start-Process -FilePath $Code -ArgumentList $arguments -PassThru -Wait -NoNewWindow -RedirectStandardOutput "$profile\out.txt" -RedirectStandardError "$profile\err.txt"
Get-Content "$profile\out.txt", "$profile\err.txt" -ErrorAction SilentlyContinue | Select-String -Pattern "SKYWINDOW|Error|error|failed" | ForEach-Object { $_.Line }
"exit code $($process.ExitCode)"
Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue
exit $process.ExitCode
