# Settings Tab — Written Design

Date: 2026-12-03
Status: designed, awaiting Richard's approval — nothing built

> **Superseded in part, 2026-12-07.** Everything below stands except the conditions
> persistence: the inputs bag (`kayak-analyzer.inputs.v1`) no longer exists.
> Richard reported that a KG default of 280 set in Settings still opened Analyze on
> 300 — the stored last-entered value outranked the default — and asked that
> **every launch load the defaults**. So the Settings bag's Default conditions are
> now the app's one durable conditions store, `readStoredInputs` /
> `encodeStoredInputs` / `INPUTS_STORAGE_KEY` are gone, and `defaultInputFields` in
> `src/lib/inputs.ts` is the launch seed (heel included: it is not a default
> condition, so every launch starts upright, toggle off). The mid-session
> invariant below survives unchanged — editing a default does **not** rewrite the
> fields now on screen — and the Settings page's note says both halves.

## Intent

The app has a reserved-but-disabled gear in the rail (`src/components/Rail.tsx:107`,
tooltip "Settings — not available yet"), put there in the redesign intending exactly
this. Behind it there is no settings surface at all: water density, the sweep
constants, the decimation target and the two storage bags (`kayak-analyzer.inputs.v1`,
`kayak-analyzer.compare.v1`) are fixed in code or written silently to disk with no way
to see, edit or clear them from the UI.

Two rules Richard settled the decisions by, and they decide everything below:

- **A setting is something you set once and forget.** Weight, LCG, KG and heel stay
  per-run conditions in Analyze and Compare; they are not settings.
- **Anything that changes a number must be visible next to that number.** A draft
  solved in salt water can never read as a fresh-water draft, and a result the current
  weight no longer answers for can never sit there looking current.

The surprise this design fixes that nobody asked for: today editing the weight does
**not** invalidate anything. `src/App.tsx:239-241` blanks the result only when a *new
mesh* loads; the input `onChange` just sets the field, so after moving 75 kg to 90 kg
the old draft sits on screen looking perfectly current. The out-of-date indicator
closes that gap as a side effect.

## Goals

1. **A third full-page destination** behind the existing rail slot, with **no Save
   button** — every change applies live and writes through the settings store.
2. **Water: fresh / salt** (rho 1000 vs 1025 kg/m³), threaded into the solver, both
   Compare slots' conditions, the saved record and the target run-record schema.
3. **Units: metric / imperial**, a display-layer conversion that never reaches the
   solver. A units change is a re-spelling, never an out-of-date signal.
4. **Default conditions** (weight, LCG, KG): the starting values for a new session and
   for each empty Compare slot, judged by the form's own range gate.
5. **Models folder**: a Browse button plus an editable path, used solely as the native
   STL dialog's `defaultPath`.
6. ~~**App data row**: read-only, showing where the app writes its own settings.~~ **REMOVED (Richard, 2026-12-03)** — a path nobody should change is not a preference. The storage location stays shell-derived and unexposed.
7. **The out-of-date indicator** on the Calculate button: dark and quiet when the
   numbers on screen answer for the conditions now on screen, bright when they do not.

## Non-goals (explicitly out of scope)

- **Simulation-quality presets and the hand-editable Advanced solver numbers**, plus
  the "non-standard solver settings" warning that belongs with them. One later feature,
  deliberately: the numbers (6k/12k/25k triangles, ±3.5°/±4.5°/±6°, 0.1°/0.05° steps,
  GZ sampling) are already fixed as constants with consumers, so nothing here is fake.
  The published baseline is measured on the standard setting, which is exactly why the
  warning is not optional when it ships.
- **Theme / dark mode.**
- **Declined extras**: heel wording labels ("−Y side" vs port/starboard), an
  auto-orient toggle (out entirely — the solver's whole frame assumes the normalised
  orientation, so honouring a raw STL breaks the axis contract, not just the numbers),
  a remember-my-conditions toggle, a worker/parallelism count, GZ range and sampling.
- **Bow/stern swap** — a per-hull action in Analyze, never a global; `AGENTS.md` is
  explicit that the bow is the mesh's own answer.
- **Compare behaviour changes.** Its slots already auto re-solve when their conditions
  change; the only Compare work is carrying the new water field so that stays true.
- **Viewer changes.** No badge, no dimming, no stale-pose treatment.
- **The folder watcher** (`notify`) and a **save-to-disk export**. The models folder is
  where your STLs live, not where the app writes.
- **Re-pinning the published baseline.** Fresh water stays the default so bounds
  `2714.4 × 613.1 × 325.1` mm, trim `+3.60°`, LCB–LCG `1.68` mm and freeboards
  `222.2` / `22.3` mm are all still reachable, and `verify-orientation.ts` stays green
  untouched.

## Constraints (from AGENTS.md, binding)

- Pure frontend, **no new runtime dependencies**. The only approved set stays
  `@tauri-apps/api`, `@tauri-apps/plugin-dialog` (+ dev `@tauri-apps/cli`) and the two
  crates. The app's own data folder is not exposed anywhere in the UI (Richard, 2026-12-03), so no list of dependencies reads it either.
- **The FROZEN SPEC does not move**: Z-up / X = LOA / bow +X, trim `+` = bow up, heel
  `+` = the −Y side down, KG as a HEIGHT above the keel, the solver in mm / mm² / mm³,
  and the documented coarse-then-fine trim sweep. The only change inside the solver is
  the density it converts volume with (see Part 2).
- **`app > windows > useHttpsScheme: true` stays** — `crypto.subtle`, the mesh hash and
  the Compare roster all depend on it.
- **Storage stays in the existing settings store.** A third bag
  (`kayak-analyzer.settings.v1`) behind `host.ts`, which stays a two-operation seam
  (`pickStl` / the store). The path stays shell-derived from the app identifier, so an
  installer changes nothing about where settings live.
- **The web build keeps working unchanged.** The models-folder row reads as
  unavailable in a browser tab (no filesystem), and nothing else differs.
- **Rule 2**: a producer ships with its schema check. The reference schema is amended
  here, but with no run-record export in `src/` there is no schema check to ship — the
  one producer that exists is the Compare roster, and its own validation grows the
  water field.
- The gate is **`npm.cmd run ci` exit 0**, run once at the end; Biome
  (`npm.cmd exec -- biome check --write`) on touched files as they are touched.
- Windows / PowerShell (`npm.cmd`, no `npx`), LF, UTF-8 no BOM.

## Parts

### 1. The settings page

- `Rail.tsx`: `TabKey` (line 3) gains `'settings'`, and the disabled slot becomes a
  real `NavButton`. The comment above it already promises this ("so a third destination
  can join it without a redesign").
- `App.tsx` adds a third pane to the main block, **mounted and hidden like the other
  two** (the `tab === ... ? … : 'hidden'` pattern at lines 478 and 507, with the comment
  at 471-477 explaining why): a conditionally rendered Settings pane would reset its
  dropdowns on every tab switch, which would look like the settings reverted.
- One new component, `src/components/SettingsPanel.tsx`. Four groups, mostly dropdowns
  (Richard's preference): **Water** (dropdown + a one-line note of what the density
  means), **Units** (dropdown), **Default conditions** (three number fields), **Models
  folder** (Browse + path).
- Settings state lives in `AppShell` as one object read at mount from the store and
  written back on every change, mirroring the inputs effect at `App.tsx:91-101`.

### 2. Water: fresh / salt

- One type `WaterKind = 'fresh' | 'salt'` and one density table in
  `src/lib/hydrostatics.ts` beside the existing constants. `RHO_KG_PER_M3 = 1000`
  already exists there (line 333) and has **no reader in `src/`** — it is exactly this
  feature's hook, unused until now.
- **The solver change is one option**: `SolveTrimOptions.waterDensityKgM3` (default
  1000, i.e. today's behaviour for every existing caller and suite). Every volume↔mass
  conversion already funnels through `MM3_PER_KG`, and there are five of them: the two
  target-volume computations (`solveDraftLcb` line 945, `findDraft0Trim` line 1079),
  the two displacement reports (1149, 1222) and TPC (1037, inside `waterplaneExtras`).
  Salt water is the same arithmetic with a smaller mm³-per-kg. Nothing else in the
  solver moves — GZ, BM, KM and GM are geometry-only, so they change only through the
  new waterplane height.
- The GZ path needs the density too: `compute_gz_curve_geometric` (line 1407) reaches
  `findDraft0Trim` through `gzPointAt`, so the value rides the shared frame/context
  rather than being re-derived per angle. The fleet builds the same options object it
  already builds (`solver-fleet.ts:98` and `:129`), which is what keeps fleet and
  serial bit-identical under salt.
- **The name is one word everywhere in the app**: `water: 'fresh' | 'salt'` in the
  settings bag, the slot conditions, the worker request, the record's `inputs` and the
  schema's `targets`. The solver never sees the string — the request maps it to a
  density at one place.
- The result's water is shown **next to the numbers**: one line on the results panel
  ("Solved in fresh water" / "in salt water, ρ 1025"), read from the conditions the last
  solve consumed — the same record the out-of-date flag needs — rather than from a new
  field on `TrimSolveResult`.

### 3. Units: metric / imperial

- One dropdown: `Metric — mm, kg, litres` against `Imperial — inches, pounds, US
  gallons`. Converts length, mass, volume and area. **mm⁴ second moments stay in mm⁴,
  labelled** — `2.79e11 mm⁴` is a better readout than its inch⁴ equivalent.
- Storage and the solver stay mm and kg. The conversion lives in a pure module
  (`src/lib/units.ts`: the exact factors 25.4 mm/in, 0.45359237 kg/lb, 3.785411784
  L/US gal, and the area/volume squares of them) plus one small React context that
  hands components the bound formatters. `fmt`/`signed` in `src/lib/format.ts` keep
  their exact behaviour underneath.
- **This is the expensive part and it is priced here**: every readout opts in —
  ResultsPanel, GzChart (tooltip and axis), the Analyze foot bar's hull line, the
  ConditionsPanel warnings and heel label, the Compare table, its GZ chart, the
  Difference block and the slot panels — and the three condition fields **parse in the
  selected unit** (type 165 lb, the solver sees 74.8 kg), so `parseInputs` in
  `inputs.ts` takes a units argument and the scale notices are built in the selected
  unit too. The bounds themselves stay kg (the gate is shared and unchanged); only the
  parse converts. `verify-inputs.ts` keeps every current assertion via default
  parameters and gains imperial cases.
- **A units change never marks the analysis out of date.** Nothing was solved.

### 4. Default conditions

- `AppSettings.defaults = { weightKg, lcgPctLwl, kgMm }`, judged by the same
  `weightUsable` / `lcgUsable` / `kgUsable` predicates the form and the Compare slots
  use — one gate, so a stored default the form rejects can never boot the app with
  Calculate disabled.
- **They are starting values only.** They feed `defaultInputFields` — the launch seed that
  replaced `readStoredInputs`'s per-field fallbacks on 2026-12-07 (see the note at the top
  of this file) — and the empty-slot seed in `CompareView.tsx:134`. Changing a default does
  **not** rewrite the current session's fields or the two loaded slots, so the page must say
  so out loud or the setting will look broken.

### 5. Models folder

- `AppSettings.modelsPath` (default empty). Browse opens a native **directory** picker —
  `dialog:default` already covers it, no new capability. The path is shown and editable.
- One consumer: `pickStl` passes it to `openDialog` as `defaultPath` (`host.ts:56`
  passes none today, so the dialog opens wherever Windows last left it).
- No listing, no watching, no writing. In a browser tab the row reads "Desktop app
  only — the browser cannot see folders".

### 6. ~~App data row~~ — removed

- **Richard, 2026-12-03: it is out.** A path nobody should change is not a preference,
  and a preferences page is the wrong home for it. Where the app writes its settings
  stays shell-derived and unexposed - no Rust command, no JS seam, nothing on the page.
- What survives of the idea is the failure surface, which did not need the row to work:
  the store's `onFailure` already raises the existing "Settings were not written to
  disk" banner for **every key except the roster's** (`App.tsx:552`), so a refused
  settings write is surfaced the day this bag exists.

### 7. The out-of-date indicator

- **Derived, never stored.** The app remembers the conditions the last solve actually
  consumed and compares them with the ones on screen — the same predicate shape Compare
  already has (`sameSlotInputs` / `liveAnswerIsCurrent`). One new pure module (name is
  the builder's call; `src/lib/analysis-currency.ts` fits the house seam pattern).
- It fires on **weight, LCG, KG, the applied heel, water and a mesh change**, and not
  on units. A mesh load already blanks the result (`App.tsx:239-241`), so a stale answer
  can never survive a mesh change; the flag has no mesh term of its own.
- Three button states, all using styles that already exist
  (`ConditionsPanel.tsx:164-165`): **up to date → the dark quiet look** (today's
  disabled styling, still clickable — re-solving the same thing is idempotent);
  **out of date → the bright accent look**; **unavailable → genuinely disabled** (no
  mesh, open edges, a bad number, a solve in flight), unchanged.
- **A fourth look the three states do not name: 'off'.** The three states map
  'current' to quiet and 'stale' to bright, and leave the case where NOTHING is on
  screen — no solve yet, or a result just cleared by a mesh load, an error or a
  cancel — unmapped. It wears the BRIGHT look, not the disabled one. The looks
  carry a two-value grammar, not a disabled axis: quiet means ONLY "the answer on
  screen is current", bright means "press Calculate". Greying the primary call to
  action before the first solve — and again after every mesh load — reads as a
  broken app, which is the same argument that keeps the up-to-date state
  clickable. (`disabled` stays the orthogonal axis: open edges, a bad number, a
  missing hull and a solve in flight are about the app's ability to run, never
  about the answer's currency.)
- The numbers stay exactly as they are — no dimming, no blanking, nothing else on
  screen changes. The button is both the signal and the fix.

## Verification

- New assertion suites, house style, appended to `package.json`'s `test` chain:
  - `tests/verify-settings.ts` — the settings bag: read/write round trip through a
    recording store, per-field validation against the shared predicates, hostile
    storage degrading to defaults (absent key, malformed JSON, wrong types, a throwing
    reader), the empty models path, and the defaults/units/water spellings.
  - `tests/verify-units.ts` — the conversion module against the exact factors and their
    squares, the mm⁴ carve-out, and round-trip through the input parse.
  - `tests/verify-analysis-currency.ts` — which changes fire the flag and which do not,
    an edit that returns to the solved value clearing it again, and the null-result
    case.
- One analytic salt-water check on the box ground truth: the same box solved in salt
    floats `1000/1025` shallower — exact, not approximate. Alongside the existing
    fresh-water analytic suites, which stay green unchanged.
- Existing suites that must move (and this is the real cost of the feature):
  `verify-inputs.ts` (units parameter, defaults parameter, imperial cases),
  `verify-compare-roster.ts` and `verify-compare-conditions.ts` (`SlotInputs` gains
  `water`; `sameSlotInputs`, record validation and the "Live" gate all compare it),
  `verify-slot-solver.ts` (the request's key set and its bit-identity),
  `verify-worker-protocol.ts` (the request keeps exactly its keys, now one more, and the
  returned result still deep-equals a direct `solveTrim` at a non-default water),
  `verify-solver-fleet.ts` (fleet vs serial identity under salt).
  `verify-orientation.ts` is **not** touched. `verify-host.ts` needs no new transport.
- A water change must reach both Compare slots' conditions so their existing
  debounce-and-re-solve fires and no stale answer is shown there.
- Docs: `AGENTS.md`'s suite table, counts and repository layout; `tests/README.md`.
- Browser check on Richard's machine: the page, the two button looks, both dropdowns,
  and the desktop folder picker. Not reachable from `npm run ci`.

## What's left to the builder

- The component breakdown inside `src/components/`, the page's layout, spacing and
  exact copy for every line; where the units context provider mounts and how it is
  threaded; how the settings defaults reach an empty Compare slot's initial state;
  test naming and structure per house style.
- The exact wording of the water line on the results panel and the units note on the
  settings page.
- Whether the Browse picker and the typed path agree on a "not a folder" state.

## Calls already made (veto while reading)

- Settings is a third full-page rail destination; there is no Save button; every change
  applies live and writes through the store.
- The app's field name for water is `water: 'fresh' | 'salt'` — settings, conditions,
  worker request, record, schema. The solver takes a density, never the string.
- The solver's only change is `waterDensityKgM3` on its options, defaulting to 1000,
  threaded so the serial and fleet paths stay bit-identical. The fresh-water default
  is what keeps the frozen spec and the published baseline intact.
- The up-to-date flag is derived in a pure module and never stored.
- Units convert at the readout and the input-parse edge only; storage and the solver
  stay mm and kg; mm⁴ moments stay; a units change never flags the analysis.
- The result's water is printed from the recorded solve conditions, not from a new
  field on `TrimSolveResult`.
- The models folder is only the STL dialog's `defaultPath`. The app's own storage
  location is not shown anywhere - it is not a preference.
- Defaults seed a new session and each empty Compare slot, and change nothing already
  on screen.