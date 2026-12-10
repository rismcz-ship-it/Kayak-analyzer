# Renders the installer's wizard panel from its HTML source.
#
# The output is 404x772: Inno Setup (6.6+) gives the panel a 202x386 area at
# 100% DPI, and the run is done at 2x so the text stays sharp at 125%-200%.
# Inno scales one larger image down cleanly, so a single file covers every DPI.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File src-tauri/installer/render.ps1
#
# Needs Edge or Chrome (both render Segoe UI on Windows). No new dependencies.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$browser = @(
    "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Edge or Chrome not found; install one to re-render the installer art.' }

# CSS pixel size of the panel, and the factor the screenshot is taken at.
$cssWidth = 202
$cssHeight = 386
$scale = 2
$outWidth = $cssWidth * $scale
$outHeight = $cssHeight * $scale

$profile = Join-Path $env:TEMP 'kayak-installer-render'
$png = Join-Path $here 'wizard.png'
$uri = [Uri]::new((Join-Path $here 'wizard.html')).AbsoluteUri

& $browser --headless=new --disable-gpu --hide-scrollbars --no-first-run `
    --no-default-browser-check --force-device-scale-factor=$scale --virtual-time-budget=2000 `
    "--user-data-dir=$profile" "--window-size=$cssWidth,$cssHeight" "--screenshot=$png" $uri | Out-Null
if (-not (Test-Path $png)) { throw 'No screenshot was written for wizard.html' }

$img = [System.Drawing.Bitmap]::FromFile($png)
try {
    if ($img.Width -ne $outWidth -or $img.Height -ne $outHeight) {
        throw "Expected ${outWidth}x${outHeight} for wizard.html, got $($img.Width)x$($img.Height)"
    }
    "wrote wizard.png ($($img.Width)x$($img.Height))"
} finally {
    $img.Dispose()
}
