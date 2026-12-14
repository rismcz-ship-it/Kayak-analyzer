# The installer

The Windows installer is built by **Inno Setup**, not by Tauri's NSIS bundler. Tauri still
builds the app; this folder turns that app into the setup `.exe`.

The reason is the look. Tauri's NSIS installer can be branded but not recoloured: MUI2's page
surface, button strip and title bar are native dialog chrome, and its one colour knob
(`MUI_BGCOLOR`) is consumed by the MUI2 include before `installerHooks` is reached. Inno has
had a first-party dark style since 6.6, and since 6.7 a page background colour
(`WizardBackColor`) and a styled title bar (`includetitlebar`) — which is what makes the whole
window black, not just the artwork.

| File                  | What it is                                                                    |
| --------------------- | ----------------------------------------------------------------------------- |
| `kayak-analyzer.iss`  | The installer script: layout, copy, shortcuts, uninstaller                     |
| `build.ps1`           | Finds `ISCC.exe`, passes the app version in, checks the app carries its frontend, compiles the script |
| `wizard.png`          | The welcome/finish artwork — 404×772, black ground                            |
| `wizard.html`         | Design source for `wizard.png`                                                |
| `render.ps1`          | Re-renders `wizard.png` through Edge or Chrome                                |

`npm run installer` builds the app (`tauri build --no-bundle`) and then this installer, which
lands at `src-tauri/target/release/bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe`.

## The version comes from one place

`build.ps1` reads `src-tauri/tauri.conf.json` and passes two values to the compiler: the app
version (`AppVersion`) and the four-part file version (`FileVersion`) that Inno's
`VersionInfoVersion` wants. Nothing in the script carries a literal version, so the installer
cannot drift away from the app it packages — including the version shown in Explorer's
*Properties* dialog.

## The exe must carry its frontend

Tauri compiles `../dist` **into** `kayak-analyzer.exe`, not beside it. An exe built
while `dist` was absent or empty installs and runs without a word of complaint, then
shows `asset not found: index.html` — nothing in the build says the frontend never
made it in. `build.ps1` refuses to compile a setup from such a binary: vite's hashed
entry name (`index-<hash>.js`) is only present in an exe that embeds
`dist/index.html`, so the check cannot pass by accident.

## The file is UTF-8 **with a BOM**, and that is required

Inno Setup reads a script without a BOM as ANSI, and the script is not ASCII: the publisher name
(`Richard Malán`) and the copyright sign (`©`) are non-ASCII. Drop the BOM and the compiler
fails with `Invalid prototype` or writes mojibake into the version info. Leave the BOM alone.

## The two checks the wizard makes before installing

Both live in the `[Code]` section and both run before the first page appears:

- **An older (NSIS) copy on this computer.** The previous build was Tauri NSIS, which wrote its
  uninstall key under the product name rather than under a GUID — so this installer cannot see
  or replace it, and installing would leave two copies behind. The wizard finds that key, asks
  whether to remove the old copy, and runs its uninstaller silently (`/S`). A silent install
  (`/VERYSILENT`) has nobody to ask, so it removes the old copy outright.
- **The Edge WebView2 runtime.** The app is a WebView2 host: without the runtime it installs
  fine and then fails to start. Windows 11 ships the runtime; Windows 10 usually has it through
  Edge, but not always. When it is missing, the wizard says so and points at Microsoft's
  download page instead of letting the app fail later with no explanation.

## The dark surface

Three directives do the work, all in `kayak-analyzer.iss`:

```ini
WizardStyle=modern dark includetitlebar hidebevels
WizardBackColor=#000000
WizardImageBackColor=#000000
```

`WizardStyle` selects Inno's built-in dark style and styles the title bar; `WizardBackColor`
paints the page area and the button strip (Inno makes its panels transparent when this is set,
so the colour reaches the whole form); `WizardImageBackColor` matches the artwork's ground so
the panel has no visible edge. The artwork is pure black for the same reason — anything else
would show up as a rectangle next to the body text.

Inno scales one large image down, so a single 404×772 file covers every DPI. The panel's
display area is 202×386 at 100% DPI (Inno 6.6+ default sizing), which is why the design is
authored at that size and rendered at 2×.

## Re-rendering the artwork

    npm run installer:art

`render.ps1` asserts the exact 404×772 pixel output before writing, so a wrong window size
fails loudly instead of shipping a stretched panel.

## Compiler

Inno Setup 6.7 or newer is required, and it is not a project dependency — install it once:

    winget install JRSoftware.InnoSetup

`build.ps1` looks for `ISCC.exe` in the per-user and the machine-wide install locations, so it
does not matter which install mode was used. The version comes from `tauri.conf.json`, so the
installer cannot drift from the app it packages.

## What this script does not do

Tauri's NSIS template carried a WebView2 bootstrapper that downloads and installs the runtime
during setup. This script does not: it only *detects* the runtime and warns when it is missing
(see above). On a Windows 10 machine without WebView2 the app installs and then fails to start —
the Evergreen bootstrapper would have to be added to `[Files]` and `[Run]` if that case ever
matters. The most likely machine to hit it is a teacher's, so that is where to look first.

The installer is also unsigned, so its first launch shows the SmartScreen warning. Only a
code-signing certificate fixes that.
