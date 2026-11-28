# Renders every demo scene to docs/scenes/*.png with headless Edge, through the
# same renderer the extension uses. Start the preview server first:
#   node tools/serve.js        (in another terminal)
#   .\tools\scenes.ps1
param(
    [string] $Server = "http://localhost:5178",
    [int] $Width = 640
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..").Path
$out = Join-Path $root "docs\scenes"
New-Item -ItemType Directory -Force $out | Out-Null
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw "Microsoft Edge not found" }

$shots = [ordered]@{
    "01_clear_day" = "scene=clear_day"
    "02_today"     = "scene=clear_day&panel=today"
    "03_tomorrow"  = "scene=clear_day&panel=tomorrow"
    "04_sunset"    = "scene=sunset"
    "05_night"     = "scene=night&shoot=3550"
    "06_rain"      = "scene=rain"
    "07_snow"      = "scene=snow"
    "08_storm"     = "scene=storm&strike=3900"
    "09_fog"       = "scene=fog"
    "10_overcast"  = "scene=overcast"
    "11_loading"   = "scene=loading"
}
$height = [int]($Width * 3 / 4)
foreach ($name in $shots.Keys) {
    $url = "$Server/tools/preview.html?$($shots[$name])&width=$Width&bare=1&only=1"
    $file = Join-Path $out "$name.png"
    & $edge --headless=new --disable-gpu --hide-scrollbars --window-size=$Width,$height --virtual-time-budget=4000 --screenshot="$file" $url 2>$null | Out-Null
    "wrote $file"
}
# headless Edge pads the page; keep just the canvas, which sits centred at the top
$crop = @"
import sys
from pathlib import Path
from PIL import Image
w = int(sys.argv[2])
h = w * 3 // 4
for f in sorted(Path(sys.argv[1]).glob('*.png')):
    im = Image.open(f).convert('RGB')
    if im.size != (w, h):
        left = (im.width - w) // 2
        im.crop((left, 0, left + w, h)).save(f, optimize=True)
"@
$script = Join-Path $env:TEMP "skywindow_crop.py"
Set-Content $script $crop
uv run --quiet --with pillow python $script $out $Width
"cropped to ${Width}x$height"
