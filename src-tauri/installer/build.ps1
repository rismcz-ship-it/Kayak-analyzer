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

# Tauri embeds the built frontend into the exe at compile time, so an exe built
# without a valid ../dist installs perfectly and then opens on
# `asset not found: index.html` — a silent failure, because nothing in the build
# reports it. Vite's hashed entry name only appears in a binary that carries
# dist/index.html, so its absence proves the frontend never made it in.
$entry = Get-ChildItem (Join-Path $here '..\..\dist\assets\index-*.js') -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $entry) {
    throw 'dist/assets/index-*.js is missing; run `npm run build` (or `npm run installer`, which builds it) first.'
}
$exeText = [System.IO.File]::ReadAllText($appExe, [System.Text.Encoding]::GetEncoding(28591))
if (-not $exeText.Contains($entry.Name)) {
    throw "kayak-analyzer.exe was compiled without the built frontend (no $($entry.Name) inside it). Rebuild with a valid dist: `npm run installer`."
}

# The version lives in tauri.conf.json; passing it keeps the installer from
# drifting away from the app it packages.
$config = Get-Content (Join-Path $here '..\tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $config.version

# Inno's VersionInfoVersion wants the four-part form `1.2.3.4`, so the app
# version is padded here rather than being written into the script — a literal
# in the script is exactly how the file version drifts.
$parts = @($version -split '\.') + @('0', '0', '0')
$fileVersion = ($parts[0..3]) -join '.'

& $iscc "/DAppVersion=$version" "/DFileVersion=$fileVersion" (Join-Path $here 'kayak-analyzer.iss')
if ($LASTEXITCODE -ne 0) { throw "iscc failed with exit code $LASTEXITCODE" }
"built the installer for {0} (file version {1})" -f $version, $fileVersion
