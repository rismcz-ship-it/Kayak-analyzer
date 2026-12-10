# Kayak-Analyzer

Static hydrostatics analyzer for kayak hulls: load an STL, set the paddler and the water, and read
the draft, trim, freeboard, form coefficients and the stability (GZ) curve.

One codebase, two forms:

- **Desktop app** — Tauri v2 on Windows: a real window, a native STL file dialog, settings saved to
  a file on disk. This is the form you hand to someone else.
- **Browser app** — the same UI in a tab.

There is no server, no backend and no Python — the solver is TypeScript and every number is
computed on your machine. Nothing you load leaves it.

## Install the desktop app

1. Run the installer produced by `npm run installer` —
   `src-tauri/target/release/bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe`.
   It installs for the current user, so it needs no administrator. WebView2 ships with Windows 11.
2. **Expect a SmartScreen warning** ("Windows protected your PC") on first launch — the build is
   unsigned. Click **More info → Run anyway**. That is the only extra step, and it disappears once
   the build is code-signed.
3. Launch **Kayak Analyzer** from the Start menu. Settings persist in
   `%APPDATA%\com.kayak.analyzer\settings.json`.

A first-run walkthrough written for someone who has never seen the app:
[docs/teacher-quick-start.md](docs/teacher-quick-start.md).

## Quick Start

Desktop: launch the app, click **Browse files**, pick a `.stl` hull.
Browser: `npm run dev`, then open the URL Vite prints.

1. The hull auto-orients (longest axis → length, deck up, bow at +X) and renders in the 3D view.
2. Set the conditions: **Target weight** (paddler + gear), **LCG from bow** (% of waterline
   length), **KG above keel**. Turn on **Fixed heel** to heel the hull before the solve.
3. Press **Calculate**. The trim sweep evaluates ~1000 waterplanes and takes a few seconds; the
   progress bar shows the sweep, and it can be cancelled.
4. Read the results: draft, trim (positive = bow up), bow and stern freeboard, displacement,
   block/prismatic/midship coefficients, KB/KM/GM, and the GZ curve with its peak, the AVS and any
   end-immersion warning.
5. **Save JSON** or **Save CSV** under the results panel writes that answer to the
   `Kayak Analyzer runs` folder inside your Models folder (Settings). The file records the
   conditions the answer was solved at, so it stays reproducible.

## Features

**Hydrostatics** — for the solved waterplane:

- Draft, displacement, immersed volume
- Block (Cb), prismatic (Cp) and midship (Cm) coefficients
- Waterplane area, LCB (centre of buoyancy) and the LCB–LCG offset
- KB (keel → buoyancy), BM (metacentric radius), KM (keel → metacentre), GM (metacentric height)

**Stability**

- GZ righting-arm curve, plotted against heel, with its peak, the AVS and an "an end immerses
  first" warning
- Fixed heel-angle input, so draft and BM can be watched as the hull heels over
- KG input (height above the keel), so GM reflects your own paddler's height

**Trim**

- Automatic trim solve: the solver sweeps pitch angles and picks the one that brings LCB into
  line with LCG
- Bow and stern freeboard at that trim

**Hull handling**

- STL load (25 MB cap, parsed in memory) via the native dialog on the desktop, drag-and-drop in
  the browser
- Automatic reorientation to the app's axes: Z-up, X = length, Y = beam, whatever the file used
- 3D view with the waterline plane, rotating with trim and heel
- Unit sanity check: a file exported in metres gets an explicit "Apply ×1000" offer instead of a
  silently mislabelled hull
- The bow is whichever end the oriented mesh puts at +X — the app does not guess it from the
  hull's shape, because a wrong guess silently inverts every freeboard and the trim

**Saving a run** — the results panel's **Save JSON** / **Save CSV** write the answer that is on
screen to a file in `Kayak Analyzer runs`, a subfolder of the Models folder (created on the first
save). The JSON is the full record — the solved conditions, every coefficient and the whole GZ
curve — and follows `references/kayak_analyzer_solver.json`; the CSV is the same numbers as one
flat table (`section,heel_deg,key,value,unit`). On the desktop both are written to that folder; in
the browser they are downloads. Nothing is saved on its own — the app keeps no run history.

**Settings window** (the gear on the rail): water (fresh/salt), units (metric/imperial), the
default conditions every session and every empty Compare slot starts from, and the desktop STL
dialog's start folder. Nothing there re-solves by itself — a change is taken up by the next solve.

**Compare** — two hulls side by side in one tab

- Two slots, each with its own solver worker, so editing one never cancels the other
- One shared waterline: whichever hull is deeper floats lower
- A difference block: the headline metrics of both hulls side by side, with the verdict spelled out

## Coordinates and units

Internal geometry is **Z-up, X = length (bow = +X), Y = beam**, in **millimetres**. Trim is
positive bow-up; heel is positive when the **−Y side goes down**. Fresh water: 1 kg = 1 L =
1,000,000 mm³.

Some STLs are mirrored on load, so the sign of Y is not stable between files. Don't depend on it —
in particular, don't read "starboard" as a fixed label; the −Y-side framing is the one that always
holds.

## Scripts

| Command                 | What it does                                                                      |
| ----------------------- | --------------------------------------------------------------------------------- |
| `npm run dev`           | Vite dev server                                                                   |
| `npm run build`         | Typecheck (`tsc -b`) then production build                                        |
| `npm run preview`       | Serve the production build                                                        |
| `npm run typecheck`     | Types only, no emit — covers `src`, `vite.config.ts` and `tests`                  |
| `npm test`              | The thirty assertion suites - see [tests/README.md](tests/README.md)              |
| `npm run test:print`    | Diagnostic scripts that only print numbers                                        |
| `npm run ci`            | The full gate: typecheck → Biome (format + lint) → `npm test` → production build  |
| `npm run tauri dev`     | The desktop app in dev mode (needs the Rust toolchain)                            |
| `npm run tauri build`   | The app binary only — Tauri's bundler is off, see `npm run installer`             |
| `npm run installer`     | The Windows setup `.exe` (Inno Setup), in `src-tauri/target/release/bundle/inno/` |
| `npm run installer:art` | Re-renders the installer's welcome artwork from `src-tauri/installer/wizard.html` |

`npm test` needs `tests/test-kayak.stl`, which is committed to the repo.

Formatting and linting are enforced by [Biome](https://biomejs.dev) (`biome.json`): single
quotes, no semicolons, space indent, 100-col lines. `npm run ci` checks that everything conforms;
`npm exec -- biome check --write .` applies fixes to touched files. Text files are LF in the repo
and worktree (`.gitattributes`), which keeps the Biome line-ending check quiet.

### On Windows

- `npm.ps1` is blocked by the machine's execution policy — invoke npm as **`npm.cmd`**
  (`npm.cmd run ci`). `npx` is blocked too: run tools through npm, e.g.
  `npm.cmd exec -- tsx tests/verify-analytic.ts`.
- PowerShell 5.1's `Get-Content` defaults to the ANSI code page, so UTF-8 punctuation comes out as
  mojibake. Read files with `Get-Content -Encoding UTF8`; the files on disk are correct.
- `npm test` runs 80 cases with only the committed mesh, and 240 when the optional local hulls are
  present. Point `KAYAK_LOCAL_HULL_DIR` at the folder holding them (default: `~/Downloads`). CI
  never has them, so CI always runs the 80-case set.

## Known limitations

- **KG defaults to 280 mm** above the keel. Weight, LCG and KG all have UI controls, but the
  default is an assumption — set KG to the paddler's actual height before trusting an absolute GM.
- A solve takes a few seconds on a 12,000-triangle mesh — the trim sweep evaluates ~1000
  waterplane planes. It is correct, not fast.
- Hulls must be watertight with a closed deck. Open or partial sections cannot float and the
  solver rejects them.
- The Windows installer is **unsigned**, so its first launch shows a SmartScreen warning. Only
  matters for machines other than the build machine's.
- The numbers are static hydrostatics: no waves, no dynamics, no structural check.
- `references/*.json` describes target event formats. One of them, `kayak_analyzer_solver.json`,
  has a producer now: the results panel's save. The other four have none.

## Layout

```
src/main.tsx                  React entry: mounts <App />
src/App.tsx                   the app shell: upload, solve flow, tabs, settings window
src/lib/geometry.ts           mesh utilities, orientation, decimation, section measurement
src/lib/hydrostatics.ts       the solver: clipping, coefficients, stability, trim sweep
src/lib/gz-marks.ts           GZ curve marks: peak, AVS, end-tip warning predicate
src/lib/format.ts             number formatting helpers
src/lib/viewer-conventions.ts solver -> Three.js sign translation (trim, heel)
src/lib/viewer-context.ts     WebGL context-loss recovery seam
src/lib/inputs.ts             input parsing, bounds, validation, the launch seed, scale notices
src/lib/units.ts              the unit system — display only, never fed back to the solver
src/lib/settings.ts           the settings bag: water, units, default conditions, models path
src/lib/analysis-currency.ts  the out-of-date indicator on the Calculate button
src/lib/host.ts               the desktop seam: native STL dialog, settings store on disk
src/lib/solver-worker.ts      the solve off the main thread
src/lib/solver-fleet.ts       the parallel trim sweep + GZ curve (nested workers, serial fallback)
src/lib/fleet-worker.ts       the per-job entry the nested workers run
src/lib/solver-client.ts      SolverClient: one worker at a time, progress, cancel
src/lib/solve-params.ts       the app's sweep constants, shared by the home solve and Compare slots
src/lib/model-hash.ts         SHA-256 of an STL's raw bytes — the mesh's identity across rescales
src/lib/export-run.ts         the run export: the solved answer as a schema-conforming JSON record and a flat CSV, plus the save gate — pure text, no host
src/lib/compare.ts            the Compare slot rules: conditions, live-answer currency, captions
src/lib/compare-difference.ts the Difference block: metrics, bar scaling, verdict
src/lib/slot-solver.ts        one solve session per Compare slot, each on its own worker
src/lib/settings-overlay.ts   the settings window's dismissal and focus rules
src/components/               Viewer3D, AnalyzeStage, ConditionsPanel, ResultsPanel, GzChart,
                              CompareView + its slot/table/chart/difference/stage, Upload, Rail,
                              SettingsPanel, SettingsOverlay, UnitsProvider, Switch
src-tauri/                    the desktop shell: Rust main.rs, the settings commands, bundle config
src-tauri/installer/          the Windows installer: Inno Setup script, artwork, render + build scripts
tests/                        thirty assertion suites + diagnostic scripts + the test mesh
references/                   five target schemas for saved runs; one has a producer (the results panel's save)
docs/notes/tauri-port.md      the desktop port decision brief and its verification table
docs/teacher-quick-start.md   the one-page first-run walkthrough
.opencode/skills/             vendored third-party agent skill packs (MIT) — not part of the app
```

`.opencode/skills/` is **not** built, **not** shipped and **not** covered by Biome or the
typecheck. The skill packs are upstream content: the `threejs-*` ones are by OpenAEC-Foundation,
`naval-architect` by K-Dense. Do not treat them as application code.
