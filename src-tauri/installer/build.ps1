# Compiles src-tauri/installer/kayak-analyzer.iss with Inno Setup's compiler.
#
# Inno's installer does not put ISCC.exe on PATH unless it was installed for all
# users, so the compiler is looked up rather than assumed.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File src-tauri/installer/build.ps1
#
# `npm run installer` calls this after `tauri build --no-bundle`.

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$iscc = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
    throw 'Inno Setup 6 not found. Install it (winget install JRSoftware.InnoSetup) and re-run.'
}

$appExe = Join-Path $here '..\target\release\kayak-analyzer.exe'
if (-not (Test-Path $appExe)) {
    throw 'src-tauri/target/release/kayak-analyzer.exe is missing; run `npm run tauri build -- --no-bundle` first.'
}

# The version lives in tauri.conf.json; passing it keeps the installer from
# drifting away from the app it packages.
$config = Get-Content (Join-Path $here '..\tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $config.version

& $iscc "/DAppVersion=$version" (Join-Path $here 'kayak-analyzer.iss')
if ($LASTEXITCODE -ne 0) { throw "iscc failed with exit code $LASTEXITCODE" }
"built the installer for {0}" -f $version
