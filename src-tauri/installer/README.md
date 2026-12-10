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
| `build.ps1`           | Finds `ISCC.exe`, passes the app version in, compiles the script              |
| `wizard.png`          | The welcome/finish artwork — 404×772, black ground                            |
| `wizard.html`         | Design source for `wizard.png`                                                |
| `render.ps1`          | Re-renders `wizard.png` through Edge or Chrome                                |

`npm run installer` builds the app (`tauri build --no-bundle`) and then this installer, which
lands at `src-tauri/target/release/bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe`.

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

Tauri's NSIS template carried a WebView2 bootstrapper; this one assumes the runtime is already
there, which is true on Windows 11. On a Windows 10 machine without it the app would install and
then fail to start — WebView2's Evergreen bootstrapper would have to be added to `[Files]` and
`[Run]` if that case ever matters.
