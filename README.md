# Kayak Analyzer

Static hydrostatics for kayak hulls. Load an STL, set the paddler weight, LCG, KG and water
conditions, and the app solves the hull's floating position: draft, trim, bow and stern freeboard,
displacement, form coefficients, and the GZ stability curve.

The same codebase runs in two forms:

- **Desktop app** (Windows, Tauri v2): a normal window with a native STL file picker and settings
  stored on disk. This is the build you give to someone else.
- **Browser app**: the same interface in a tab.

The solver is plain TypeScript and runs in the browser (or the desktop WebView). There is no
server, no backend and no Python, and files you load never leave your machine.

## Installing the desktop app

The installer is built locally with `npm run installer` and lands at
`src-tauri/target/release/bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe`.

The install is per-user, so it does not need an administrator. WebView2 is included with Windows
11; on Windows 10 the installer checks for it and points you at Microsoft's download if it is
missing.

The build is unsigned, so the first launch shows the SmartScreen prompt ("Windows protected your
PC"). Click **More info**, then **Run anyway**. Any machine that did not build the binary sees this
until the app is code-signed.

Settings are saved to `%APPDATA%\com.kayak.analyzer\settings.json`. Launch **Kayak Analyzer** from
the Start menu when the installer finishes.

## Quick start

Desktop: start the app and click **Browse files** (or drop an STL on the card).
Browser: run `npm run dev` and open the URL Vite prints.

1. Pick a `.stl` hull. The mesh is reoriented so its longest axis runs along X with the deck up
   and the bow at +X, then shown in the 3D view with the waterline.
2. Set the conditions: **Target weight** (paddler plus gear), **LCG from bow** (percent of
   waterline length), and **KG above keel**. Turn on **Fixed heel** to solve at a set heel angle.
3. Press **Calculate**. The solver tries 30 trim candidates in a coarse-then-fine sweep
   (within ±4.5°, refined to 0.1°) and keeps the one where LCB is closest to LCG. A progress bar
   follows the sweep, and the run can be cancelled.
4. Read the results: draft, trim (positive means bow up), freeboard at bow and stern, displacement,
   block, prismatic and midship coefficients, KB/BM/KM/GM, and the GZ curve with its peak, the AVS
   and a warning when a bow or stern tip goes under before the hull reaches its vanishing angle.
5. **Save JSON** or **Save CSV** exports the answer on screen. The _Saving a run_ section below
   explains where the files go.

## What it does

**Hydrostatics** for the solved waterplane:

- Draft, displacement, immersed volume
- Block (Cb), prismatic (Cp) and midship (Cm) coefficients
- Waterplane area, LCB and the LCB–LCG offset
- KB (keel to buoyancy), BM (metacentric radius), KM (keel to metacentre), GM (metacentric height)

**Stability**

- GZ righting-arm curve against heel, sampled from 0° to 45° in 5° steps, with its peak, the
  angle of vanishing stability (AVS) and a warning when a bow or stern tip immerses before the
  hull reaches that angle
- Fixed heel angle, so draft and BM can be watched as the hull heels
- KG as a height above the keel, so GM reflects your own paddler's centre of gravity

**Trim**

- Automatic trim solve: the hull is pitched through a sweep of angles and the one that lines LCB
  up with LCG wins
- Bow and stern freeboard at the solved trim

**Hull handling**

- STL files up to 25 MB, parsed in memory
- Automatic reorientation from whatever axis convention the file used to Z-up, X = length
  (bow at +X), Y = beam
- 3D view with the waterline plane, moving with trim and heel
- Unit sanity check: a file exported in metres gets an explicit "Apply ×1000" offer instead of
  being silently treated as millimetres
- The bow is whatever the oriented mesh puts at +X. The app does not guess it from hull shape,
  because a wrong guess would invert every freeboard and the trim direction

**Saving a run**

**Save JSON** and **Save CSV** in the results panel export the solved answer.

- The JSON file is the full record: solved conditions, every coefficient and the complete GZ
  curve, following `references/kayak_analyzer_solver.json`.
- The CSV is the same data as one flat table with the columns
  `section,heel_deg,key,value,unit`.
- On the desktop both go to `<Models folder>/Kayak Analyzer runs/<file>` (the folder is created on
  the first save). Saving fails if no Models folder is set; choose one under Settings → Files. In a
  browser tab they download instead, except on a plain-HTTP page where the model hash cannot be
  computed and saving is disabled.
- Nothing is saved automatically. The app keeps no run history.

**Compare tab**

Load two hulls side by side:

- Each slot has its own solver worker, so editing one never cancels the other's solve
- Both hulls share one waterline: the deeper hull floats lower
- A Difference block puts the headline metrics next to each other with a plain-language verdict

**Settings**

The gear on the left rail opens the settings window:

- **General**: water type (fresh or salt), units (metric or imperial), and the default conditions
- **Appearance**: theme (dark or black) and reduce motion
- **Files**: the Models folder, used as the start folder for the native STL dialog and as the
  destination for saved runs

Default conditions are pushed live into the Analyze form and both Compare slots as you edit them.
A loaded Compare slot re-solves at the new values after a short debounce; in Analyze the last
result is marked out of date until you press Calculate again. Water applies to the next solve on
a loaded hull (empty Compare slots pick it up at once). Units are display-only: switching them
re-spells the form and results immediately and never changes the solve. Theme and reduce motion
apply immediately.

## Coordinates and units

Internal geometry is Z-up, with X along the length (bow at +X), Y across the beam, and all
distances in millimetres. Trim is positive bow-up. Heel is positive when the −Y side goes down.

Fresh water is the default: 1 kg = 1 L = 1,000,000 mm³. Salt water is 1025 kg/m³.

Some STLs end up mirrored on load, so the sign of Y is not stable between files. Do not read
"starboard" as a fixed side; the −Y phrasing is the one that always holds.

## Development

Prerequisites: Node.js (with npm) for both builds. Building the desktop app also needs the Rust
toolchain (Rust 1.80+), and `npm run installer` needs Inno Setup 6.7 or newer.

```bash
npm install
npm run dev
```

On Windows PowerShell, use `npm.cmd` instead of `npm` (the `.ps1` shim is blocked by the default
execution policy). `npx` is blocked the same way, so run tools through npm, for example
`npm.cmd exec -- tsx tests/verify-analytic.ts`.

### Scripts

| Command                 | What it does                                                                    |
| ----------------------- | ------------------------------------------------------------------------------- |
| `npm run dev`           | Vite dev server                                                                 |
| `npm run build`         | Typecheck (`tsc -b`) then production build                                      |
| `npm run preview`       | Serve the production build                                                      |
| `npm run typecheck`     | Types only, no emit. Covers `src`, `vite.config.ts` and `tests`                 |
| `npm test`              | All 30 assertion suites. See [tests/README.md](tests/README.md)                 |
| `npm run test:suites`   | The same suites, serially                                                       |
| `npm run test:print`    | Diagnostic scripts that only print numbers                                      |
| `npm run ci`            | Full gate: typecheck, Biome, `npm test`, production build                       |
| `npm run tauri dev`     | Desktop app in dev mode (needs Rust)                                            |
| `npm run tauri build`   | App binary only. Tauri's bundler is off; packaging is `npm run installer`       |
| `npm run installer`     | Windows setup `.exe` via Inno Setup, output under `src-tauri/target/release/`   |
| `npm run installer:art` | Re-renders the installer welcome artwork from `src-tauri/installer/wizard.html` |

Formatting and linting use [Biome](https://biomejs.dev) (`biome.json`): single quotes, no
semicolons, space indent, 100-column lines. `npm run ci` checks everything; to fix the files you
touched, run `npm.cmd exec -- biome check --write <files>`. Text files stay LF in the repo and the
worktree (`.gitattributes`).

### Tests

`npm test` runs the 30 `verify-*` assertion suites in parallel and stops at the first failure. It
needs `tests/test-kayak.stl`, which is committed.

With only that mesh, 80 cases run. If `KAYAK_LOCAL_HULL_DIR` points at a folder of extra hulls
(default `~/Downloads`) and some are present, that grows to 240 cases. CI never has those hulls,
so CI runs the 80-case set. `tests/README.md` lists what each suite checks.

`test-*.ts` scripts under `test:print` are different: they only print numbers and always exit 0,
so read their output rather than trusting the exit code.

On PowerShell 5.1, `Get-Content` defaults to the ANSI code page and UTF-8 punctuation looks like
mojibake. Pass `-Encoding UTF8`; the files on disk are fine.

## Known limitations

- **KG defaults to 280 mm** above the keel. Weight, LCG and KG all have controls, but the default
  is an assumption. Set KG to the paddler's actual height before trusting an absolute GM.
- A solve takes a few seconds on a 12,000-triangle mesh.
- Hulls must be watertight with a closed deck. Open or partial sections cannot float and the
  solver rejects them.
- The Windows installer is unsigned; see the SmartScreen note above.
- This is static hydrostatics only: no waves, no dynamics and no structural checks.

## Project layout

```
src/main.tsx                   React entry, mounts <App />
src/App.tsx                    app shell: upload, solve flow, tabs, settings window
src/index.css                  Tailwind entry and theme tokens
src/lib/geometry.ts            mesh utilities, orientation, decimation, section measurement
src/lib/hydrostatics.ts        the solver: clipping, coefficients, stability, trim sweep
src/lib/gz-marks.ts            GZ curve marks: peak, AVS, end-tip warning predicate
src/lib/format.ts              number formatting helpers
src/lib/viewer-conventions.ts  solver to Three.js sign translation (trim, heel)
src/lib/viewer-context.ts      WebGL context-loss recovery seam
src/lib/inputs.ts              input parsing, bounds, validation, launch seed, scale notices
src/lib/units.ts               display units only, never fed back into the solver
src/lib/settings.ts            settings bag: water, units, defaults, theme, reduce motion, models path
src/lib/analysis-currency.ts   out-of-date indicator on the Calculate button
src/lib/host.ts                desktop seam: native STL dialog, settings store, run saving
src/lib/app-version.ts         build version from package.json
src/lib/solver-worker.ts       solve off the main thread
src/lib/solver-fleet.ts        parallel trim sweep and GZ curve, serial fallback
src/lib/fleet-worker.ts        per-job entry for the nested workers
src/lib/solver-client.ts       SolverClient: one worker at a time, progress, cancel
src/lib/solve-params.ts        app sweep constants shared by home solve and Compare slots
src/lib/model-hash.ts          SHA-256 of an STL's raw bytes
src/lib/export-run.ts          JSON/CSV run export and its save gate (pure text, no host)
src/lib/compare.ts             Compare slot rules: conditions, live-answer currency, captions
src/lib/compare-difference.ts  Difference block: metrics, bar scaling, verdict
src/lib/slot-solver.ts         one solve session per Compare slot, each on its own worker
src/lib/settings-overlay.ts    settings window dismissal and focus rules
src/components/                Viewer3D, AnalyzeStage, ConditionsPanel, ResultsPanel, GzChart,
                               CompareView and its parts, Upload, Rail, SettingsPanel,
                               SettingsOverlay, UnitsProvider, Switch, SlotPanel
src-tauri/                     desktop shell: Rust main.rs, settings commands, bundle config
src-tauri/installer/           Windows installer: Inno Setup script, artwork, build scripts
tests/                         30 assertion suites, diagnostic scripts, the committed test mesh
references/                    saved-run JSON schema
```
