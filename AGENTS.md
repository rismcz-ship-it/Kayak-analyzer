# AGENTS.md — Instructions for AI Agents in kayak-analyzer

## Project Overview

Local web app for static kayak hydrostatics analysis: upload STL -> auto-orient -> set
weight/LCG/KG/heel -> read draft, trim, LCB/LCG, form coefficients, and stability
(KB/BM/KM/GM + GZ curve).

- **Frontend**: Vite + TypeScript + React 19 / Three.js (STL rendering, waterline plane, GZ chart via Recharts).
- **Solver**: client-side TypeScript only. There is **no Python, no FastAPI, no backend, no server** in this repo. All math runs in the browser.
- **Desktop**: Tauri v2 (`src-tauri/`), same TypeScript solver; the browser app is the other form.

## Invariants & Math Conventions (FROZEN SPEC)

`tests/verify-orientation.ts` **asserts** the axis frame, the trim and heel signs, the viewer sign
translation, the KG threading (bullet "KG is a HEIGHT") and the published baseline. If you change one
of those, that suite fails until you change the suite and these docs together. The Y-mirror rule
is asserted in the 48-frame permutation matrix there; the trim-sweep shape is documented behavior
without a dedicated suite yet - verify by hand when touching it.

- **Coordinate System**: **Z-up, X = LOA (bow = +X, stern = -X), Y = beam.** This is the opposite of the "Bow = +Z, Up = +Y" convention some Fusion 360 exports use. `autoOrientToZUp()` normalizes any input into it; `src/lib/geometry.ts` and `src/lib/hydrostatics.ts` assume it everywhere.
- **Which end is the bow is the mesh's own answer, not a guess**: `autoOrientToZUp()` puts the hull's longest axis on X and its deck up, but it does **not** infer bow from shape. The old volume-centroid heuristic ("the fuller end is the stern") was removed: it mislabels a fuller-forward hull and silently inverts every freeboard and the trim. After normalisation, +X is the bow by definition. A manual bow/stern swap must be an explicit user control, never a centroid rule.
- **Lateral sign is not fixed**: `autoOrientToZUp()` mirrors Y whenever the axis permutation is odd. Port/starboard is not stable across uploads. Do not depend on the sign of Y.
- **Trim sign**: `+ = bow UP` (marine convention). `applyPitchY(+rad)` pitches bow up; `solveTrim` returns `trimDeg` in the same convention. The viewer negates it, because Three.js rotates the other way round about +Y — the translation lives in `src/lib/viewer-conventions.ts` (`viewerTrimDeg`), and the scene seam `applyResultToScene` in `src/components/Viewer3D.tsx` calls that rather than negating inline.
- **Heel sign**: `+ = the −Y side goes down`. `applyRollX(+rad)` is the plain right-hand rotation about +X, so it lifts the +Y side and drops the −Y side; the solver applies it before trim. With bow = +X and up = +Z the paddler's right hand points along −Y, so −Y is starboard only _for an un-mirrored STL_ — because `autoOrientToZUp` may mirror Y, prefer the "−Y side down" phrasing. The viewer needs no negation here (`viewerHeelDeg`).
- **Mesh Requirements**: STL in **mm**, closed deck required. Report non-watertight meshes; do not silently modify geometry.
- **Units**: The solver works in **mm, mm², mm³** — not meters. Fresh water `rho = 1000 kg/m³`, so `MM3_PER_KG = 1_000_000` and 1 kg = 1 L. The solver never sees a converted figure.
- **Display units are display-only**: `src/lib/units.ts` spells the app's numbers in the user's unit system (mass, length, volume, area) and is never fed back into the solver — no conversion factor may be typed at a call site, and `mm⁴` second moments and tonnes-per-cm immersion keep their metric spelling in every session. The two display steps (`MASS_DISPLAY_STEP_KG`, `LENGTH_DISPLAY_STEP_MM`) are exported from there because a tolerance is derived from them (`compare.ts`'s `sameSlotInputs`), and a tolerance is exactly the kind of number that cannot be checked where it is used.
- **Water density is a solver fact with one mapping**: a `WaterKind` becomes a density NUMBER in exactly two places, both reading `WATER_DENSITY_KG_PER_M3` (1000 / 1025) — `src/App.tsx`'s capacity warning (`maxKg`) and `src/lib/solver-fleet.ts`'s `solveInFleet`, which threads it into `SolveTrimOptions` and `serialFallback` — and it becomes `mm3PerKg` only inside `src/lib/hydrostatics.ts` through `mm3PerKgFor(waterDensityKgM3)`. No other module may re-declare a density. `mm3PerKg` is trailing-optional (`mm3PerKg = MM3_PER_KG`), so omitting it silently means fresh water: the parameter is threaded from the settings, not defaulted at call sites.
- **Defaults**: Target weight 75 kg, LCG 52% of LWL from bow, KG 280 mm above the keel (`DEFAULT_KG_MM`), trim sweep ±4.5°, heel 0°. The three conditions come from the Settings bag's Default conditions group and are seeded into the form by `seedInputFields`/`defaultInputFields` in `src/lib/inputs.ts` (the fields and the JSX stay in `src/App.tsx`) — 75/52/280 are only that seed's per-field FALLBACKS for a partial bag, not a second durable source. Weight/LCG/KG are parsed and validated there too, and the solver's own fallbacks are LCG 52%, `maxTrimDeg` ±3.5°, `trimStepDeg` 0.1° and KG 280 mm (`src/lib/hydrostatics.ts`). The app always passes 4.5° explicitly.
- **Trim sweep shape**: the solver sweeps **coarse** at 5× the fine step (0.5° by default) across ±`maxTrimDeg`, then **fine** at `trimStepDeg` (0.1°) over ±0.5° around the winner. It is not a uniform 0.1° sweep — do not model its cost as one.
- **KG is a HEIGHT above the keel**, not an absolute Z. Passing an absolute Z to a KG argument was a real unit bug here (`src/lib/hydrostatics.ts`).
- **Reported heights are hull-frame**: `solveTrim`'s `waterlineZ`, `draftMm`, `bowFreeboardMm` and `sternFreeboardMm` are in the **hull's own frame** — the mesh as uploaded, not the tilted copy the solver clipped. The solver pitches that copy about a pivot above the keel, so the tilted hull's lowest point rises with the trim (11.5 mm at +3.60° on the test hull) and a draft measured from that datum moves with the answer — a hull that trims further under load can even report a waterline that rises while it floats deeper. So `waterlineZ` is the plane's height **at midship**, `draftMm = waterlineZ − keel` (the keel = the hull's lowest, un-rotated Z), and each freeboard is the stem tip minus the waterline at that end's own station — a bow-down trim therefore **lowers** the bow freeboard and raises the stern's. LCB, LCF and the GZ curve are rotated back the same way; `findDraft0Trim`'s own `waterlineZ`/`draftMm` stay in whatever frame its caller hands it.
- **Upload cap**: 25 MB, enforced in `Upload.tsx`. Parsed in memory; nothing is uploaded anywhere.

## Workflow Rules & Seams

1. **Git Control**: Do not commit blindly. Follow the user's workflow. There is no in-app event log yet — `HistoryManager` appears in older plans but does not exist in `src/`.
2. **References & Schemas**: `references/` holds five target formats for saved runs. Only `kayak_analyzer_solver.json` has a producer: `src/lib/export-run.ts` writes it from the results panel's **Save JSON**, checked by `tests/verify-export.ts`. It records the run on screen as the SOLVED conditions, never live form edits: `lwl_mm`/`bwl_mm` from the solver's `LWL`/`BWL`; required `kg_mm` (the UI exposes KG) and `targets.water` (denser water floats the hull higher); `model_hash` (refuses an unhashable page); `format_version`; the `full_coefficients` phase gate; the `coefficients` block; carried `converged`/`planes_evaluated`. `stations_csv_path` and `solver_time_ms` were never implemented; `waterline_polygon` is not required (the clipper discards the contour). The other four schemas — `kayak_analyzer_model.json`, `kayak_analyzer_config.json`, `kayak_analyzer_comparison.json`, `kayak_analyzer_repo_sync.json` — have no producer; the Compare run-record export/import was removed (2026-11-26) because nothing in the UI surfaced it. Do not invent ad-hoc JSON formats; a new producer ships with its matching schema check.
3. **No External CAD Dependencies**: The core web viewer must run standalone without Fusion 360 or FreeCAD open.
4. **Pure frontend**: Do not introduce a server, API route, or Python dependency. If a feature seems to need one, solve it in the browser first.
5. **No new runtime dependencies** without asking. The repo deliberately has no `@types/node`; tests use `tests/node-shims.d.ts`.
6. **Project memory lives outside this repo**: ongoing session state and durable decisions are kept in the manager project's `STATE.md` or the hand-off brief you were given. Read it when work continues prior sessions or a hand-off; update it at the end of a work session when asked.

## Verification / Definition of Done

The single gate is **`npm run ci`** — `typecheck` → `biome check` (format + lint) → `npm test` → `npm run build` — and it must exit 0. Formatting is enforced by Biome (`biome.json`: single quotes, no semicolons, space indent, 100-col lines; LF via `.gitattributes`) — run `npm exec -- biome check --write` on touched files instead of hand-formatting (`npx` is blocked by PowerShell execution policy).

`ci` calls the tools directly — `tsc -b --noEmit && biome check . && node
tests/run-suites.mjs && vite build` — rather than nesting `npm run` for each step: three
wrappers cost ~0.7 s apiece on Windows, and the build's `tsc -b` was a second type-check of
the same three `noEmit` programs the gate had just checked. `npm run build` keeps its
`tsc -b && vite build` form because Tauri's `beforeBuildCommand` calls it.

**Cadence**: the gate is the _definition of done_, not a per-edit smoke test. While working, run the scoped check after each file you touch — `npm.cmd run typecheck` plus `npm exec -- biome check --write` on the touched files — and run the full `npm.cmd run ci` **once, at the end**. `npm test` runs suites in parallel (up to 12 workers; the three heaviest suites self-shard; bounded by the slowest suite).

- `npm run build` runs `tsc -b` and must be clean (`strict`, `noUnusedLocals`, `verbatimModuleSyntax`). It covers three programs: `src` (`tsconfig.app.json`), `vite.config.ts` (`tsconfig.node.json`) and `tests` (`tsconfig.test.json`) — a type error in a suite fails the gate.
- For solver tasks, `npm test` must exit 0. `verify-*` suites assert against analytic ground truth; `test-*` scripts only print, so read their numbers.
- For geometry/orientation tasks, confirm the notes string and sign conventions still hold — several bugs came from a sign flip, not wrong math. `tests/verify-orientation.ts` is the gate.
- Ensure no unhandled runtime errors in the browser console.

### Desktop build and installer

- `npm run tauri build` builds the **app only** — `bundle.active: false` in `src-tauri/tauri.conf.json`, so no setup `.exe`.
- `npm run installer` is the packaging step: `tauri build --no-bundle`, then the Inno Setup script in `src-tauri/installer/`. Output: `src-tauri/target/release/bundle/inno/Kayak Analyzer_<version>_x64-setup.exe`.
- **Inno Setup 6.7+ is a machine prerequisite, not a repo dependency**: `winget install JRSoftware.InnoSetup`; `build.ps1` finds `ISCC.exe`. The installer is Inno rather than Tauri's NSIS on purpose (NSIS cannot recolour its MUI2 pages; this wizard is black end to end). Read `src-tauri/installer/README.md` before touching `kayak-analyzer.iss` — it has the rationale, version threading, UTF-8-BOM requirement and two pre-install checks.
- Rebuilding the setup `.exe` is a **release** action, not a per-edit one: only when packaging changed or a build is going out to the teacher.

## Environment Notes (Windows / PowerShell)

- `npm.ps1` and `npx` are blocked by the machine's execution policy. Use **`npm.cmd`** and run tools through npm: `npm.cmd exec -- tsx tests/verify-analytic.ts`.
- PowerShell 5.1's `Get-Content` defaults to ANSI, so UTF-8 text (em dashes, `°`) looks like mojibake. Files are correct UTF-8 without BOM — **read with `Get-Content -Encoding UTF8`** and do not "fix" what you see.
- Biome writes its summary to stderr, so `npm.cmd … 2>&1` renders a _successful_ run as a red `NativeCommandError` block. Check the exit code, not the colour.
- `npm test` runs 80 cases with only the committed mesh, 240 when optional local hulls are present. Point `KAYAK_LOCAL_HULL_DIR` at their folder (default `~/Downloads`); CI never has them and runs the 80-case set.

## Test Resources

**Two groups, and the difference matters.** `test-*.ts` are `console.log` harnesses that **always exit 0** — read the output. `verify-*.ts` are assertion suites that print `FAIL` lines and **exit non-zero when a check fails**.

- `npm test` runs all thirty assertion suites in parallel and stops on the first failure. `npm run test:suites` is the same thirty serially and is the ONE registration list: `tests/run-suites.mjs` parses its chain for the suite list and preflights it (every `verify-*` file on disk listed once, every listed file present). A few suites end with only explicit `exit 1` branches and return 0 normally on success — expected, not a gap. The three heaviest suites self-shard into idle cores; `KAYAK_SHARD_COUNT=1` forces the serial path and is the identity check — every check label, verdict and the PASS line are identical either way.
- **Suite inventory** (what each file validates and its trigger): `tests/README.md`. Read it before changing a module's tests; add a row there when adding a suite.
- `tests/test-kayak.stl` (2.0 MB, tracked): 14 verify suites read it at import and fail without it; 16 need no mesh (listed in `tests/README.md`). `verify-clipper-perf.ts` also needs `tests/fixtures/clip-golden.json` (its `note` records the pre-change blob; the generator is deliberately not kept). `test-lcb.mjs` reads a local hull and skips itself when absent.
- **Worker spawn site**: `src/lib/solver-fleet.ts` MUST keep the literal `new Worker(new URL('./fleet-worker.ts', import.meta.url), {type:'module'})` form. After touching it, confirm `dist/assets/fleet-worker-*.js` exists as a self-contained `.js` served as `text/javascript`. `verify-solver-fleet.ts` fakes the `Worker` global, so it does NOT cover a real nested module worker or what Vite emits.
- **Run**: `npm test` (all thirty, parallel) · `npm run test:suites` (serial) · `npm run test:print` (print harnesses) · single file: `npm exec -- tsx tests/<file>.ts` or `node tests/test-lcb.mjs`.
- **Published baseline** for the test hull after correct auto-orientation (asserted by `verify-orientation.ts`): bounds `2714.4 x 613.1 x 325.1 mm` (±0.5 mm), trim `+3.60°` (±0.05°), LCB–LCG offset `1.68 mm`, bow freeboard `222.2 mm`, stern freeboard `22.3 mm`. The offset is the residual left by the 0.1° fine sweep, not an error - a _large_ offset means orientation broke. `verify-pose-truth.ts` checks the pose against an independent 2 mm ray-grid ground truth.

## Repository Layout

- `src/App.tsx` — app shell: upload, inputs, calculate, tabs, settings window (open + focus return). `src/components/` — UI. `src/lib/` — solver and seams: `geometry.ts` (mesh, orientation, decimation), `hydrostatics.ts` (solver), `viewer-conventions.ts` / `viewer-context.ts`, `inputs.ts`, `units.ts`, `settings.ts`, `host.ts`, `solver-worker.ts` / `solver-fleet.ts` / `fleet-worker.ts` / `solver-client.ts`, `export-run.ts`, `compare.ts` / `compare-difference.ts`, `slot-solver.ts`, `settings-overlay.ts`; helpers incl. `format.ts`, `gz-marks.ts`, `analysis-currency.ts`, `model-hash.ts`, `solve-params.ts`.
- `tests/` — assertion suites, print harnesses, `run-suites.mjs`, committed mesh; `tests/README.md` is the full inventory. `references/` — five JSON schemas. `src-tauri/` — desktop shell and `installer/`.
- `.opencode/skills/` — vendored third-party agent skill packs (MIT), **not** built, shipped, or covered by Biome/typecheck: `threejs-*` and `computational-geometry` by OpenAEC-Foundation, `naval-architect` by K-Dense. Do not treat them as application code or "fix" their contents to match the repo. Only these project-scoped packs are tracked; the general-purpose packs (`frontend-design`, `unslop`) are ignored **by name** in `.gitignore` — never ignore the directory, or a new project-scoped pack would be silently ignored.

## Keep it simple

- simple but complete is efficient
- don't complicate it
