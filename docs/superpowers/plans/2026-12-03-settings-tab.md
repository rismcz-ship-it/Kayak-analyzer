# Settings Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the reserved-but-disabled rail gear as a real third destination — a no-Save-button Settings page (water fresh/salt, metric/imperial units, default conditions, models folder) — with density threaded into the solver as one option, units converted only at the readout and input-parse edge, and an out-of-date indicator on the Calculate button that closes today's "edited the weight, the old draft still looks current" gap.

**Architecture:** Three new pure lib modules (`settings.ts` — the third storage bag; `units.ts` — exact conversion factors, React-free; `analysis-currency.ts` — the derived currency flag) plus one new component (`SettingsPanel`) and one small React context provider (`UnitsProvider`). The solver gains one option (`waterDensityKgM3`, default 1000) threaded as a derived `mm3PerKg` on `SolveContext` and both angle frames, so serial, fleet and worker paths stay bit-identical and every existing suite is untouched at the default. Water flows as one new field (`water: 'fresh' | 'salt'`) through the settings bag, both Compare slots' conditions, the worker request, the roster record and the reference schema.

**Tech Stack:** React 19 + TypeScript + Vite, Three.js scene, the existing worker/fleet solver, `crypto.subtle`, `@tauri-apps/api` + `@tauri-apps/plugin-dialog` + the Rust shell. **No new runtime dependencies**, no `@types/node` (extend `tests/node-shims.d.ts` if a suite needs more Node surface).

**Spec:** `docs/superpowers/specs/2026-12-03-settings-tab-design.md` (executors read both; this plan argues from the spec, and where the spec left a call to the builder this plan makes it).

> **Superseded in part, 2026-12-07 (Tasks 1–8 complete and gate-green as written).**
> One follow-on change landed after the plan: the Analyze conditions are no longer
> persisted. `readStoredInputs` / `encodeStoredInputs` / `INPUTS_STORAGE_KEY` are
> replaced by `defaultInputFields` in `src/lib/inputs.ts` — the Settings bag's
> Default conditions are the app's one durable conditions store and every launch
> (and each empty Compare slot) starts from them, so reopening the app can never
> land on the previous session's numbers. Task 3's storage round trip and its
> suites' restore assertions were deleted rather than kept, and Task 6's
> mid-session pin ("changing a default leaves the live fields alone") still holds.

## Global Constraints

- Work on the current branch `feat/tauri-desktop-port` (HEAD `031e054`). Never push to `main`; `main` is protected (required check `ci`). Per-task commits on this branch are covered by Richard's plan approval; **ask before committing anything outside a task step, and never push without being told.**
- **Richard-mandated review gate after EVERY task:** once a task's commit is in, load the `review-delegation` skill and cross-review that task's diff with MiniMax M3.1-Flash (thinking). Fix every delivered finding, re-run the gate, commit the fixes. The next task starts only after the review verdict.
- Gate for every task: `npm.cmd run ci` exits 0 (`npm.ps1` and `npx` are blocked on this machine). Biome writes its summary to stderr, so a successful run can render red under `2>&1` — **check the exit code.** Format touched files with `npm.cmd exec -- biome check --write <files>` as they are touched; the full gate runs once per task at its end, and once more at the very end.
- **The FROZEN SPEC does not move:** Z-up / X = LOA / bow +X, trim `+` = bow up, heel `+` = the −Y side down, KG as a HEIGHT above the keel, the solver in mm / mm² / mm³, the documented coarse-then-fine sweep. The only change inside the solver is the density it converts volume with (Task 1). `verify-orientation.ts` is **not** touched and must stay green without edit — that is the proof the spec held.
- **The published baseline is not re-pinned.** Fresh water stays the default everywhere, so bounds `2714.4 × 613.1 × 325.1` mm, trim `+3.60°`, LCB–LCG `1.68` mm, bow FB `222.2` mm, stern FB `22.3` mm are all still reachable with no argument passed.
- New code is **pure frontend**: no server, no API route, no Python, no new runtime dependency. `src/lib/**` takes no React import (there are none today — keep it that way), so the units context lives in `src/components/`.
- Storage stays in the existing settings store behind `host.ts`; the new key is `kayak-analyzer.settings.v1`. `app > windows > useHttpsScheme: true` in `src-tauri/tauri.conf.json` must stay exactly as it is (`crypto.subtle`, the mesh hash and the roster depend on it).
- All of it must work from `C:\Users\Richard Malán\projects\kayak-analyzer` (non-ASCII path), LF line endings, UTF-8 without BOM.
- New assertion suites follow the house `verify-*` style (print `FAIL` lines, exit non-zero on failure) and are appended to the `npm test` chain in `package.json`, the `tests/README.md` table and the `AGENTS.md` matrix (Task 8 collects the doc rows, but append the `package.json` chain entry in the task that creates the suite so no suite is missing between tasks).
- Rule 2 (a producer ships with its schema check): `references/kayak_analyzer_solver.json` and a roster record are **two different shapes** — the reference document is a target for a future "save a run" producer that does not exist in `src/`, while a roster record is the Compare module's own storage, validated by its own predicates. Task 3 amends the reference document's `required` list as documentation and extends the roster's existing validation with the same field, and because **no producer exists, no separate schema check ships** — the roster's own suite is the only assertion, and it is extended in Task 3 step 5.

## Review Focus

Failure modes the spec implies but no single task's tests naturally cover — each pinned by the named step:

1. **The fresh-water default must be bit-identical, not merely close.** Every existing suite passes no density, so Task 1 must be proven green with **zero** edits to any existing suite. Pinned by Task 1 step 5 (the whole `npm test` chain green before a single salt case is written) and Task 3's salt re-runs of the fleet/worker/trim-search identity checks.
2. **Fleet and serial must stay bit-identical under salt.** The density rides the shared frames; if one path re-derives it the identity quietly loosens to "close enough". Pinned by Task 3's `verify-solver-fleet.ts` salt case and Task 1's frame assertions.
3. **Units never reach the solver.** The parse edge converts on the way in and the readout edge on the way out, and nothing else does. A conversion leaking into `targetKg` would make an imperial solve disagree with a metric one. Pinned by Task 4's round-trip-through-parse check and Task 5's assertion that the worker request carries the SAME `targetKg` for a value typed in either unit system.
4. **A units change never marks the analysis out of date**, and an out-of-date signal never fires on a mesh load alone (the load already blanks the result). Pinned by Task 7's `verify-analysis-currency.ts` case matrix.
5. **The defaults are starting values only.** Changing one must not rewrite the current session's fields or a loaded Compare slot, and a stored default the form rejects must never boot with Calculate disabled. Pinned by Task 2's read gate and Task 6's "changing a default leaves the live fields alone" check.
6. **Hostile storage never breaks a boot:** absent key, malformed JSON, wrong-typed entries, a throwing reader — for all three bags. Pinned by Task 2's suite (new bag; the two existing ones keep their own).

## Review Fold — MiniMax M3.1-Flash (thinking), 2026-12-03

The plan was reviewed before any code exists. The verdict was **FIX** (4 blocker, 8 major, 7 minor, 2 nit). Every finding is folded into the task it names below, rebutted or superseded here; the executor reads the folded version, never the original. All anchors were re-verified against the current tree during the fold, and the verified values appear in the steps.

| # | finding | disposition |
| --- | --- | --- |
| B1 | `isSlotInputs` (`compare.ts` 708–725) requires all four keys, so a **required** `water` would reject every roster record written before this feature | **FOLDED** → Task 3 step 4: `water` is judged only when present, `readRoster` normalises an absent one to `'fresh'` |
| B2 | the pinned-string suites (`verify-compare-display.ts` 503/508 and its `SlotInputs` literals at 846–848) and SlotPanel's three `slotConditions` sites sit outside Task 3's blast radius | **FOLDED** → Task 3 files + steps 4–5, with the exact literals |
| B3 | changing units mid-session re-interprets the typed strings ("75" becomes 34.03 kg) and can fire the stale flag on a change that altered no condition | **FOLDED** → Task 5 gains its own re-spelling step; canonical values never move |
| B4 | task deadlock — Tasks 3/5/7 need `settings.water` before Task 6 builds the page that holds it | **FOLDED** → the AppShell settings state moves from Task 6 step 4 to Task 2 step 5 |
| M1 | `Upload.tsx:335` calls `pickStl()` with no argument — the models folder never reached the dialog | **FOLDED** → Task 6 step 2, plus the prop threading to the two `Upload` sites |
| M2 | `conditionsDiffer` (`compare.ts` 466) had no water label | **FOLDED** → Task 3 steps 4–5, suite case in `verify-compare-roster.ts` §9 |
| M3 | no rule for which water an empty slot uses versus a picked record slot | **FOLDED** → Task 3 step 7 |
| M4 | mapping the density inside `handleSolveRequest` breaks the pass-through property `verify-worker-protocol.ts` asserts | **FOLDED** → the map moves inside `solveInFleet`, computed once |
| M5 | ResultsPanel's readouts and their fresh-water copy were not enumerated | **FOLDED** → Task 5's readout step names every row |
| M6 | `verify-host.ts` was not in Task 6's files | **FOLDED** |
| M7 | `recordConditionLabel` cannot spell imperial | **FOLDED** → Task 5 |
| M8 | the over-capacity warning is fresh-water only | **FOLDED** → Task 3 step 6 |
| m1 | TPC's substitution is ÷ `mm3PerKg` (no `MM3_PER_KG` symbol sits on line 1037), and five comments still say fresh is the only case (6, 53, 121, 268, 881) | **FOLDED** → Task 1 steps 2 and 4 |
| m2 | the plan's doc counts were wrong: **25 suites are on disk** (`AGENTS.md:60`'s "23 assertion suites" is itself stale), **15 read the test mesh and 10 do not** — both `AGENTS.md`'s Test Resources note and `tests/README.md:78` name only FIVE mesh-free suites, so both lists are five names short; `tests/README.md:47` says "seven keys" | **FOLDED** → Task 8 steps 1–2 grep the counts and correct both short lists; the key count is touched in Task 3 |
| m3 | the round-trip assertion had no bound, and the interface offered no plain-number converter to assert exactness with — every `*To` helper returned a rounded string | **FOLDED** → Task 4's interface gains the plain-number converters and the round trip is asserted against a stated ≤ 1e-9 relative bound |
| m4 | the range error strings are kg/mm only — weight and KG both name a unit | **FOLDED** → Task 5 |
| m5 | `settings_path` returns the FILE path, not the folder | **SUPERSEDED** → Richard removed the app-data row entirely (2026-12-03): there is no `settings_path` command, no `settingsFilePath()` in `host.ts` and nothing in Task 6 touches Rust. The finding's reasoning still holds for any future read-only path display — show the FILE, never the folder |
| m6 | `useMemo(…, [store])` re-reads on a store-identity change, and the first write-through is a pointless rewrite | **FOLDED** → Task 2 step 5 |
| m7 | `runCalculation` / `calculateDraft` dependency lists are not named | **FOLDED** → Tasks 3 and 7 |
| n1 | Rule 2's wording implied the roster's validation *is* the reference schema's schema check — two different shapes | **FOLDED** → reworded in Global Constraints |
| n2 | the water line's fresh/salt copy on the results panel | **FOLDED** → Task 3 step 7 (the label reaches the roster) and Task 7 step 3 (the results-panel line, from the same stamp) |

Not re-opened by the review: the task order, the eight per-task review gates, the mockup lane, and the decision that a units change does **not** mark the analysis out of date — the review's own arithmetic (B3) confirms that rule, which is why it is now asserted in a suite rather than argued in a comment.

---

### Task 1: Water density in the solver

**Task 1 COMPLETE** (2026-12-03) — commits `30b1d5c` + fixup `17f179e`, review gate passed
(VERDICT: FIX — M1, M2; M2 and N1 fixed, M1 and N2 rebutted with evidence, M3/N3 carried
forward). Ledger: `.superpowers/sdd/2026-12-03-settings-tab/progress.md`.

**Files:**
- Modify: `src/lib/hydrostatics.ts`
- Modify: `tests/verify-solve-extras.ts` (append the salt cases)
- Modify: `package.json` (no chain change this task — no new suite)

**Interfaces:**
- Consumes: nothing new.
- Produces (later tasks rely on exactly these):
```ts
export type WaterKind = 'fresh' | 'salt'
export const WATER_DENSITY_KG_PER_M3: Record<WaterKind, number>   // { fresh: 1000, salt: 1025 }
export function mm3PerKgFor(waterDensityKgM3?: number): number    // 1e9 / rho; default RHO_KG_PER_M3
// SolveTrimOptions gains:  waterDensityKgM3?: number              // default 1000
// SolveContext gains:      mm3PerKg: number
// TrimAngleFrame gains:    mm3PerKg: number
// GzAngleFrame gains:      mm3PerKg: number
// trailing optional mm3PerKg = MM3_PER_KG on solveDraftLcb, findDraft0Trim,
//   waterplaneExtras and compute_gz_curve_geometric
```

- [x] **Step 1: Baseline.** Run `npm test` and record that the chain is green **with no edits** — the only defence against a silent behaviour change at the default.
- [x] **Step 2: Add the water vocabulary** beside `RHO_KG_PER_M3` (line 333) and `MM3_PER_KG` (line 335): `WaterKind`, `WATER_DENSITY_KG_PER_M3` (fresh = the existing `RHO_KG_PER_M3`, salt = 1025) and `mm3PerKgFor`. Update the **five** comments that still claim fresh is the only case, so each names the density the call actually used rather than asserting one water: the file header (line 6), `Draft0TrimResult.displacementKg` (53, "should equal targetKg for fresh water"), `tpcTonnesPerCm` (121 and again on the other interface at 268), and `findDraft0Trim`'s `@param target_kg` (881).
- [x] **Step 3: Thread the option.** `SolveTrimOptions.waterDensityKgM3?` (line 1639) → `prepareSolveContext` (1718) derives `mm3PerKg = mm3PerKgFor(options?.waterDensityKgM3)` and stores it on the `SolveContext` (1677) and on both frames it already builds (`trimFrame` 1816, `gzFrame` 1824). Guard it exactly like `kgMm` is guarded at 1767: non-finite or ≤ 0 throws `solveTrim: waterDensityKgM3 must be > 0 (got …)` before anything expensive runs.
- [x] **Step 4: Convert at the five sites and no others.** Replace `MM3_PER_KG` with the threaded value at `solveDraftLcb` (945), `findDraft0Trim`'s target volume (1079) and deck-edge displacement (1149), `waterplaneExtras`'s TPC (1037) and the verification displacement (1222). **The TPC line is the one substitution that is not a symbol rename:** it reads `waterplaneAreaMm2 / 1_000_000 / 100` today — the `1_000_000` is `MM3_PER_KG`'s value spelled as a literal, with no symbol on the line — and its generalisation is `waterplaneAreaMm2 / (mm3PerKg * 100)`, i.e. **÷ `mm3PerKg`**, which is exact at the 1e6 default (TPC = Awp[m²] × ρ[t/m³] / 100, and ρ[t/m³] = 1e6 / `mm3PerKg`). Its fresh-water comment is corrected to name the density the call used. `findDraft0Trim`, `solveDraftLcb`, `waterplaneExtras` and `compute_gz_curve_geometric` take the trailing optional parameter defaulting to `MM3_PER_KG`, so **every existing call site stays unchanged and bit-identical**: `finishSolve` (1881, 1906) and `solveTrim` (2100) pass `ctx.mm3PerKg`, `evaluateTrimAngle` passes `frame.mm3PerKg` (1565), `gzPointAt` passes `frame.mm3PerKg` (1352, 1369). `mm3PerKgFor` is the single arithmetic definition — no second copy anywhere.
- [x] **Step 5: Prove the default changed nothing.** `npm test` green with **no edit to any existing suite**. If one fails, the threading is wrong, not the suite.
- [x] **Step 6: Append the salt cases to `tests/verify-solve-extras.ts`** (its box ground truth is the right home — no new suite for one option):
  - The analytic box solved at a fixed weight in salt floats shallower than in fresh by exactly `1000/1025` on draft, with the same displacement reading the target and the same coefficients. Exact comparison, not a tolerance band.
  - `mm3PerKgFor` returns `1_000_000` for 1000, `1e9/1025` for 1025, and `1_000_000` for no argument.
  - The guard: `solveTrim` with `waterDensityKgM3: 0` (and a non-finite one) throws a message naming the field, with no progress posted.
- [x] **Step 7: Run `npm.cmd run ci`** green; commit `feat(hydrostatics): water density as one solve option (fresh 1000 / salt 1025)`.
- [x] **Step 8: Review gate** — `review-delegation` → MiniMax on this task's diff → fix → gate → fixup commit.

### Task 2: The settings bag

**Task 2 COMPLETE** (2026-12-04) - commit `f6a33eb` + fixup `3ec5c43`, review gate passed
(VERDICT: FIX - M1; M1 fixed in `3ec5c43` (the StrictMode double-invoke wrote through a
`useRef(true)` counter in dev; the skip is an identity check now), N1/N4 ledgered as optional
polish for Task 6). Ledger: `.superpowers/sdd/2026-12-03-settings-tab/progress.md`.

**Files:**
- Create: `src/lib/settings.ts`
- Create: `tests/verify-settings.ts`
- Modify: `src/App.tsx` (the settings state and its write-through — step 5, moved here from Task 6 so Tasks 3/5/7 have a live `settings`)
- Modify: `package.json` (append the suite)

**Interfaces:**
- Consumes: `StorageReader` (`src/lib/inputs.ts`), `WaterKind` (Task 1), the shared `weightUsable` / `lcgUsable` / `kgUsable` predicates (`src/lib/inputs.ts` 131–136), `DEFAULT_KG_MM`.
- Produces:
```ts
export type UnitSystem = 'metric' | 'imperial'
export interface DefaultConditions { weightKg: number; lcgPctLwl: number; kgMm: number }
export interface AppSettings {
  water: WaterKind
  units: UnitSystem
  defaults: DefaultConditions
  /** Solely the native STL dialog's defaultPath. Empty until set. */
  modelsPath: string
}
export const SETTINGS_STORAGE_KEY: string          // 'kayak-analyzer.settings.v1'
export const DEFAULT_SETTINGS: AppSettings
export function readAppSettings(read: StorageReader): AppSettings
export function encodeAppSettings(settings: AppSettings): string
```

- [x] **Step 1: Write the failing test** `tests/verify-settings.ts` (house style):
  - Round trip through a recording store: `encodeAppSettings` → `readAppSettings` returns a deep-equal `AppSettings`, including a set `modelsPath`.
  - Each field degrades **per field**, not wholesale: absent key → `DEFAULT_SETTINGS`; malformed JSON → defaults; `water: 'brine'` / `units: 'cubits'` (wrong-typed strings) → `'fresh'` / `'metric'` with the other valid fields kept; `modelsPath: 42` → `''`; `defaults.weightKg: 0` and `defaults.kgMm: 5000` → the defaults (the SHARED predicates, asserted by importing them).
  - A reader that throws → `DEFAULT_SETTINGS`, no throw escaping.
  - `DEFAULT_SETTINGS` is `{ water: 'fresh', units: 'metric', defaults: { 75, 52, DEFAULT_KG_MM }, modelsPath: '' }` — asserted literally, because it is what keeps the frozen spec reachable.
- [x] **Step 2: Run it to verify it fails** (`npm.cmd exec -- tsx tests/verify-settings.ts` → module not found).
- [x] **Step 3: Implement `src/lib/settings.ts`**, mirroring `inputs.ts`'s read shape (try/catch around the parse, a `numIn`-style per-field judge, no global `localStorage`). Water and units are validated by an explicit allowed-string check, not by truthiness. The defaults go through the shared predicates so **this module cannot reject a value the form accepts** — the same one-gate rule `inputs.ts`'s header states.
- [x] **Step 4: Run it to verify it passes;** append to the `package.json` chain; `npm.cmd run ci` green; commit `feat: the settings bag (water, units, defaults, models path)`.
- [x] **Step 5: The settings state, live from here on.** This task's review gate covers it, and Tasks 3, 5 and 7 all read a real `settings` because of it. `AppShell` reads the bag **once**, in a `useState` initialiser — `useState(() => readAppSettings(store.read))` — that runs BEFORE the `readStoredInputs` initialiser (which from Task 5 consumes its `defaults` and its `units`), so the two initialisers see one value and the boot does not flash defaults then swap them. **Not** a `useMemo` keyed on `store`: a memo re-evaluates whenever its dependency's identity changes, and the store's identity is not guaranteed for the shell's lifetime — a re-read would silently reset a user's edited settings back to disk. One effect writes `encodeAppSettings(settings)` through the same `store.write` the other two bags use, **skipping its first run** with a `useRef(true)` guard: the first write-through can only rewrite the bytes just read, and after a degraded read it would persist the recovered defaults over a file that still holds the user's JSON. **No Save button, no form state** — every dropdown writes through on change. A refused write already reaches the existing "Settings were not written to disk" banner (`App.tsx:552` reports every key except the roster's, and this is a third key, not an exception). Task 6 mounts the page that drives this state.
- [x] **Step 6: Review gate** — MiniMax → fix → gate → fixup commit.

### Task 3: Water as a condition everywhere

**Task 3 COMPLETE** (2026-12-04) — commit **`661b188`** + review fixup. MiniMax verdict **PASS**
(M1 salt-capacity sentence fixed, N1 unicode churn restored, N2 label hardened + pinned; N3/N4
ledgered, N5 carried to Task 7).
Ledger: `.superpowers/sdd/2026-12-03-settings-tab/progress.md`. Report: `task-3-report.md`.

**Files:**
- Modify: `src/lib/compare.ts`, `src/lib/solver-worker.ts`, `src/lib/solver-fleet.ts`, `src/lib/fleet-worker.ts`, `src/lib/slot-solver.ts`
- Modify: `src/App.tsx`, `src/components/CompareView.tsx`, `src/components/SlotPanel.tsx` (the three `slotConditions` sites and its `fieldStrings` seed)
- Modify: `tests/verify-worker-protocol.ts`, `tests/verify-solver-fleet.ts`, `tests/verify-slot-solver.ts`, `tests/verify-compare-roster.ts`, `tests/verify-compare-conditions.ts`, `tests/verify-compare-display.ts` (its `SlotInputs` literals and its pinned label strings)
- Modify: `references/kayak_analyzer_solver.json`, `tests/README.md` (the `verify-slot-solver` row's key count)

**Interfaces:**
- Consumes: `WaterKind`, `WATER_DENSITY_KG_PER_M3`, `mm3PerKg` on the frames (Task 1), `AppSettings` (Task 2).
- Produces: `SlotInputs.water: WaterKind`; `SolveRequest.water: WaterKind`; `recordFromSolve`'s `inputs` carries it; `sameSlotInputs` and `recordFingerprint` compare it.

- [x] **Step 1: The worker request carries the string; the density is mapped in exactly ONE place — inside `solveInFleet`.** `SolveRequest` (solver-worker.ts 18–26) gains `water: WaterKind` — the request is now **eight** keys and `tests/verify-worker-protocol.ts`'s key-set assertion is updated to say eight, with `water` asserted present and the request still forwarded bit-unmutated. `handleSolveRequest` **stays a pass-through** (that property is what its suite pins): it hands `water` to `solveInFleet`, which computes `const waterDensityKgM3 = WATER_DENSITY_KG_PER_M3[water]` **once** and both `SolveTrimOptions` builds (98 and 129) read that one local. Mapping inside the handler would put solver vocabulary into the seam the protocol suite drives, and would let the two option builds drift apart.
- [x] **Step 2: The fleet forwards it verbatim.** The frames the coordinator posts (338–341) carry `mm3PerKg` because Task 1 put it on `TrimAngleFrame`/`GzAngleFrame`, and `runFleetJob` in `fleet-worker.ts` forwards it. The spawn site stays the literal `new Worker(new URL('./fleet-worker.ts', import.meta.url), { type: 'module' })` form.
- [x] **Step 3: Salt identity.** Extend `tests/verify-solver-fleet.ts` with a salt case on the committed hull: the whole fleet result deep-equals a direct `solveTrim` with `waterDensityKgM3: 1025` **exactly** — not within a tolerance. Extend `tests/verify-worker-protocol.ts` with a solve at `water: 'salt'` whose result deep-equals the same direct solve, and `tests/verify-trim-search.ts` unchanged (it stays at the fresh default, which is the point of the default).
- [x] **Step 4: `SlotInputs` gains `water`** (`compare.ts` 40–47) with a doc comment saying it is a CONDITION, like heel: a record solved in salt is a different answer, so `sameSlotInputs` (86) compares it, `recordFingerprint` (640) includes it (two runs of one hull in two waters are two records), and `recordConditionLabel` (454) appends ` · in salt water`. **Fresh stays unmarked, exactly like heel 0** — so the two pinned strings at `verify-compare-display.ts` 503/508 (`'75 kg · LCG 52% · KG 280 mm'` and `'85 kg · LCG 52% · KG 280 mm · heel +10°'`) stay byte-identical, and only a NEW salt assertion is added. `conditionsDiffer` (466–473) gains a fifth arm, pushed last like the others: `if (a.water !== b.water) labels.push('water')`. `slotConditions` (69–75) takes `water` as a **4th trailing parameter** and puts it on the object it returns, so its three call sites in `SlotPanel.tsx` (187, 220, 240) pass `slot.inputs.water`; `fieldStrings` (63–69) is untouched because water is not a text field.
- **The validator is the B1 exception, and its reason goes on the record, not in a comment:** `isSlotInputs` (708–725) requires all four existing keys, so a REQUIRED fifth would reject every roster record written before this feature — a user's whole Compare roster would read as corrupt on first launch. It judges `water` **only when the key is present**: the `water` test is guarded by `'water' in v`, so a four-key record validates and a five-key record with a bogus water does not. `readRoster` (373–388) then normalises the survivors in the READ path — its `.map(freezeRecord)` maps `{ ...r, inputs: { ...r.inputs, water: r.inputs.water ?? 'fresh' } }` — so an older record reads as the water it was actually solved in (fresh) and no writer has to backfill anything. Both halves are asserted in the suite: a four-key record restores and reports fresh; a record with `water: 'brine'` is dropped while its siblings are kept.
- [x] **Step 5: Move the existing suites that pin those functions** — the ones the review found OUTSIDE this task's blast radius, because they build `SlotInputs` literals by hand:
  - `verify-compare-roster.ts`: records carry and validate `water`; the §9 `conditionsDiffer` block (661–696) gains the water arm — its `same` literal (665) gains `water: 'fresh'`, plus `conditionsDiffer(same, { ...same, water: 'salt' })` naming `['water']`, and `'water'` added to the "every field" list (681–690); and a wrong-typed `water` filters that record while its siblings are kept.
  - `verify-compare-conditions.ts`: the Live gate and the stale marker both change when ONLY water changes — the slot answered in fresh, the condition now says salt.
  - `verify-slot-solver.ts`: its request-key assertion gains `water`, asserted forwarded 1:1 from the slot's inputs.
  - `verify-compare-display.ts`: its three hand-built literals (846–848) gain `water: 'fresh'`; its §3 `recordConditionLabel` pins (503/508) stay byte-identical for fresh, and ONE new assertion pins the salt spelling.
  - `tests/README.md`'s `verify-slot-solver.ts` row (line 47): "exactly its seven keys" → eight, naming `water`.
- [x] **Step 6: Thread it through the app.** `App.tsx` reads `settings.water` and passes it into the home request (the build at 288–307) and into `recordFromSolve`'s inputs (328–337). `runCalculation` (260) and `calculateDraft` (378) read it from the shell's own state rather than taking another parameter, so the request and Task 7's stamp see one value; their dependency arrays — `runCalculation`'s at 375 (`[addRecord]` today) and `calculateDraft`'s at 392–401 — gain the water term, which is the whole of the m7 fold (an unnamed dependency is a stale-closure bug waiting for a settings change). `CompareView` gains a `water` prop; step 7 says which slots take it.
- **The capacity warning is fresh-water only, so it gains the factor** (`App.tsx` 422–432): `maxKg = s ? s.volumeLiters : null` becomes `s.volumeLiters * WATER_DENSITY_KG_PER_M3[settings.water] / 1000` — a litre of displaced salt carries 1.025 kg, so the same hull's ceiling rises 2.5% — and the copy names the water it was computed for: fresh keeps today's sentence, salt reads `Heavier than the hull's ${fmt(maxKg)} L volume in salt water (ρ 1025 kg/m³) - it would sink.` The KG-above-deck warning (435–438) is a pure length and does not move, and neither does the solver's own displacement check.
- [x] **Step 7: One seed, and a rule for which water a slot floats in** (M3 — the review found no rule at all):
  - The hard-coded `{ weightKg: 75, lcgPctLwl: 52, kgMm: DEFAULT_KG_MM, heelDeg: 0 }` literal at `CompareView.tsx:134` becomes `emptySlot(water: WaterKind, defaults: DefaultConditions)` — one constructor, so a settings change and a fresh slot cannot disagree, and a cold boot with no bag reads Task 2's `DEFAULT_SETTINGS` rather than literals.
  - **A slot showing a record keeps the water its answer came from.** `pickRecord` (367–384) already copies `record.inputs` (374); that copy now carries the record's own `water`, and nothing re-writes it.
  - **An empty slot follows the global.** ONE effect in `CompareView` keys on the `water` prop and updates a slot whose `recordId === null`, so a settings change made while a slot waits for an STL is the water that slot solves at, and a showing slot is never dragged off the water its answer came from. Empty slots hold no answer, which is why there is no stale flag on it — that flag is Task 7's and is not built on this.
  - `useSlotSolve` (227–256) destructures `water` with the other four (237) and puts it in the conditions object (240), so the existing debounce-and-re-solve keeps every slot honest: a live edit re-solves at the slot's own water, with no new mechanism.
  - **The water is visible next to the number on both Compare surfaces** (n2): `recordConditionLabel` is read by the roster list and by every roster button's label and title in `CompareView` (641, 649–650, 660–661), so this task's salt spelling and Task 5's units spelling both reach them by construction — no new display seam — and `sameSlotInputs` already makes the "(re-solving)" marker fire when only it changes.
- [x] **Step 8: Amend the reference schema** (`references/kayak_analyzer_solver.json`): add `"water"` to `targets.required` (line 20) with an `enum: ["fresh", "salt"]` and a description in the existing voice (a run's density decides its draft, so a run without it cannot be reproduced). No producer exists in `src/`, so no separate schema check ships — say so in the commit message.
- [x] **Step 9: `npm.cmd run ci` green;** commit `feat: water fresh/salt as a condition (solver, slots, record, schema)`.
- [x] **Step 10: Review gate** — MiniMax → fix → gate → fixup commit.

### Task 4: The units module

**Files:**
- Create: `src/lib/units.ts`
- Create: `tests/verify-units.ts`
- Modify: `package.json` (append the suite)

**Interfaces:**
- Consumes: `fmt` / `signed` from `src/lib/format.ts` (kept exactly as they are), `UnitSystem` (Task 2).
- Produces (React-free — the repo has no React import in `src/lib/**`):
```ts
export const MM_PER_INCH = 25.4                  // exact, by international definition
export const KG_PER_POUND = 0.45359237           // exact, by international definition
export const LITERS_PER_US_GALLON = 3.785411784  // exact, by international definition
// PLAIN NUMBERS — the only arithmetic in the module, and none of it rounds.
// The readout strings, the parse edge and every assertion go through these.
export function lengthMmTo(v: number, units: UnitSystem): number
export function massKgTo(v: number, units: UnitSystem): number
export function volumeLitersTo(v: number, units: UnitSystem): number
export function areaMm2To(v: number, units: UnitSystem): number      // the SQUARE of the length factor
export function lengthMmFrom(v: number, units: UnitSystem): number   // display -> mm (the parse edge)
export function massKgFrom(v: number, units: UnitSystem): number     // display -> kg (the parse edge)
// STRINGS for the readouts — fmt(plain number) plus the unit's own suffix, so a
// panel calls ONE function and never formats and labels separately.
export function lengthMm(v: number, units: UnitSystem, digits?: number): string  // "271.4 mm" / "10.7 in"
export function massKg(v: number, units: UnitSystem, digits?: number): string
export function volumeLiters(v: number, units: UnitSystem, digits?: number): string
export function areaMm2(v: number, units: UnitSystem, digits?: number): string
// NO moment4 helper and NO TPC helper exist — mm4 moments and tonnes-per-cm keep
// their metric label, which Task 5 step 6 pins as the module's rule, not a habit.
```

- [x] **Step 1: Write the failing test** `tests/verify-units.ts`:
  - Each constant equals its exact value; each factor's square is used, not re-declared, for area and volume (assert known pairs: 1000 mm² = 1.55 in² to the formatter's digits, 100 L = 26.417 US gal).
  - The mm⁴ carve-out is a **rule of the module**, not a habit at eight call sites: the module exposes no `moment4` function, and the test asserts that a `mm⁴` second moment is passed through unchanged (the readouts label it themselves).
  - Round trips, with a stated bound rather than a claim (the m3 fold): the PLAIN-NUMBER mass pair `massKgFrom(massKgTo(x, 'imperial'))` returns `x` within `1e-9 * Math.max(1, Math.abs(x))` — one rounding each way over factors that are exact by definition, which is why the earlier "exact in double arithmetic" wording was unprovable and this one is not. The STRING pair is asserted to within the formatter's last printed digit, and the length pair both ways.
  - Metric is the identity: every `*To(v, 'metric')` spells `fmt(v)` with its unit suffix.
- [x] **Step 2: Run it to verify it fails.**
- [x] **Step 3: Implement `src/lib/units.ts`** on the exact factors, with one documented note that these are the international definitions (1 in = 25.4 mm exactly; 1 lb = 0.45359237 kg exactly; 1 US gal = 3.785411784 L exactly) and the squares derived from them — the area and volume converters MULTIPLY by the square, they never re-declare a second constant. Each string helper is one line over its plain-number twin (`fmt` of the number, then the suffix), so `digits` is the only rounding that happens in the module and there is exactly one arithmetic path to test.
- [x] **Step 4: Run it to verify it passes;** append to the chain; `npm.cmd run ci` green; commit `feat: the units module (exact factors, display-only)`.
- [x] **Step 5: Review gate** — MiniMax → fix → gate → fixup commit. **Verdict PASS** (MiniMax M3.1-Flash thinking/medium, range `07facd4..0e11112`): 14/14 acceptance terms met, all four controller rulings verified sound, no MINOR and no BLOCKER, so no fixup commit was needed. Two NITs carried forward: `tests/README.md`'s "twenty-five" count (Task 8 docs pass) and the absent volume/area inverse converters (Task 5's parse-edge decision; the exact-surface gate makes adding one a deliberate act rather than a slip). Review filed at .superpowers/sdd/2026-12-03-settings-tab/task-4-review.md.

### Task 5: Units at the readouts and the parse edge

**Files:**
- Create: `src/components/UnitsProvider.tsx`
- Modify: `src/lib/inputs.ts` (`respellInputFields`, `parseInputs`, `readStoredInputs`, `scaleNotice`)
- Modify: `src/lib/compare.ts` (`recordConditionLabel` — the M7 fold; its five call sites are all in `CompareView.tsx` 641/649–650/660–661)
- Modify: `src/App.tsx`, `src/components/ConditionsPanel.tsx`, `src/components/ResultsPanel.tsx`, `src/components/GzChart.tsx`, `src/components/AnalyzeStage.tsx`, `src/components/SlotPanel.tsx`, `src/components/CompareView.tsx` (the five `recordConditionLabel` calls and the two slot `key`s), `src/components/CompareTable.tsx`, `src/components/CompareGzChart.tsx`, `src/components/CompareDifference.tsx`
- Modify: `tests/verify-inputs.ts`

**Interfaces:**
- Consumes: `units.ts` (Task 4), `AppSettings` (Task 2).
- Produces:
```ts
// src/components/UnitsProvider.tsx — the only React in the units path
export function UnitsProvider({ units, children }: { units: UnitSystem; children: ReactNode })
export function useUnits(): {
  units: UnitSystem
  lengthMm: (v: number, digits?: number) => string
  massKg: (v: number, digits?: number) => string
  volumeLiters: (v: number, digits?: number) => string
  areaMm2: (v: number, digits?: number) => string
}
```

- [x] **Step 1: The canonical value never moves; the STRING does (B3).** The three text fields are strings and the solver sees numbers, so a units change mid-session must re-spell the strings, not re-read the numbers: "75" typed in metric must become the pound value of the same 75 kg (165.35 lb) in an imperial session, and 165.35 lb parses back to 74.997 kg — within the formatter's last digit of the 75 it came from, never a relabelled 165. `inputs.ts` gains one pure helper, `respellInputFields(fields: NumericInputs, from: UnitSystem, to: UnitSystem): NumericInputs`, which converts each COMPLETE, VALID field string through `lengthMmFrom`/`massKgFrom` + `lengthMmTo`/`massKgTo` and passes a partial or unparseable one through untouched — a half-typed "7" is not a number yet, and re-spelling it would eat the keystroke. It is the ONLY place a typed value changes unit, and it gets its own assertions. In `CompareView.tsx`, `units` joins the two slot `key`s (575 and 585), so a units change remounts a slot panel and its fields re-spell through `fieldStrings` (SlotPanel 63–69); an effect that rewrote the strings in place would fight the panel's own local state. **This is also why a units change cannot fire the out-of-date flag: nothing in `SlotInputs` moved** — which Task 7's suite asserts rather than assumes.
- [x] **Step 2: `parseInputs` gains one trailing optional argument.** `parseInputs(fields: NumericInputs, units: UnitSystem = 'metric')` converts the WEIGHT and KG fields from the display unit to kg/mm BEFORE the shared predicate judges them, so the bounds stay kg (one gate, unchanged) and only the parse moves. The two error strings name the selected unit (`Target weight must be 44–441 lb.` — the range text is converted from `WEIGHT_MIN`/`WEIGHT_MAX`, never re-typed), and `lcgPctLwl` is a percentage in both systems so it is untouched. Default `'metric'` keeps every current assertion in `verify-inputs.ts` green with no edit.
- [x] **Step 3: `readStoredInputs` gains two optional trailing arguments** — the defaults (Task 2) and the units. Storage stays kg/mm exactly as today: the stored numbers are read through the shared predicates as now, then the three field STRINGS are re-spelled in the selected unit, so a session saved in metric and opened in imperial shows `165` in a lb field, never `75`. The per-field fallbacks (75 / 52 / `DEFAULT_KG_MM` at 215–217) become the passed-in defaults. `scaleNotice` gains the units too — its "largest axis" line is a length, and a cm/inch STL advice in an imperial session must read inches.
- [x] **Step 4: `verify-inputs.ts` gains the imperial cases** — 165 lb parses to 74.84 kg (0.45359237 × 165 = 74.8427…), 11 in parses to 279.4 mm, an out-of-imperial-range value (40 lb) still fails its SHARED kg bound, the restore re-spells into the display unit, and every metric-only call stays valid because the units argument defaults. Plus the `respellInputFields` cases: '75' in metric re-spells to the pound value `fmt` prints (165.35) and back to within one formatting digit; a partial field ('7') and an unparseable one ('abc') pass through byte-identical; and the three fields re-spell independently, so one bad field never blocks the other two.
  - **And the rule Task 7 relies on, asserted here where it is testable:** `slotConditions` and `sameSlotInputs` are called on the same inputs before and after a re-spell — the `SlotInputs` are byte-identical, so `sameSlotInputs` returns `true` and `conditionsDiffer` is `[]`. A units change is a re-spelling, never a condition change, and that is now a pinned assertion rather than a comment.
- [x] **Step 5: The context.** `src/components/UnitsProvider.tsx` (React lives here, not in `src/lib`) exposes `useUnits()` with the four bound formatters. Mount it once in `AppShell` **inside the banner row and around all three panes**, with `value` stable per `units` (memoized), so a hidden pane's chart does not re-render on an unrelated state change. A units change re-renders the readouts and marks nothing out of date — it is a re-spelling.
- [x] **Step 6: Opt every readout in, one call site each** — the step that ENUMERATES them (M5), because "every readout" was the unpriced part of the spec:
  - **`ResultsPanel`** — the three top `Key`s and the three beneath them: Draft (mm), Initial stability/GM (mm), Waterline length (mm), Bow freeboard (mm), Stern freeboard (mm) (186–216); **Trim stays degrees** (192). The receipt: Length/Beam/Depth (mm, 275–277), Volume (L, 278), Displacement (kg, 295), Target (kg, 296), Waterplane area (m², 297), LWL/BWL/Waterline Z (mm, 298–300), LCG X/LCB X/LCB−LCG offset/LCF X (mm, 301–304), Wetted surface area (m², 326), KB/BM/KM/KG/GM (mm, 331–335), and the GM warning copy names a length (227).
  - **The carve-outs, each with its reason written on the line:** the mm⁴ waterplane moment (336–339) keeps `sci` and its `mm4` label — the spec's own rule ("a better readout than its inch4 equivalent"), and `areaMm2` is never applied to it. **TPC (305) keeps its metric spelling** — tonnes per centimetre is mass ÷ length, a compound the four-family list does not name, and the row is already labelled so a bare number cannot be misread; the same convention keeps a naval figure in the unit every reference quotes it in. The coefficient rows (320–323) are dimensionless; the end-tip and AVS figures (232–233, 253–254, 340–347) are degrees; the footnotes (349–356) convert the numbers they name and leave the words alone; `orientNote` (288–290) is mesh-owned prose and is left exactly as it is.
  - `GzChart` tooltip and axis (mm), the Analyze foot bar's hull line (`AnalyzeStage`), `ConditionsPanel`'s warnings and its heel readout — **degrees are never converted**, in either system.
  - The Compare side: `SlotPanel`, `CompareTable`, `CompareGzChart`, `CompareDifference`.
  - **`recordConditionLabel`** (`compare.ts` 454–457) is the M7 fold: it spells a mass, a percentage and a length in kg/mm, so in an imperial session it must read `165 lb · LCG 52% · KG 11.02 in`. It gains a trailing optional `units` parameter (so every current caller stays valid) and its five `CompareView` call sites pass the context's units; LCG stays a percentage in both systems, so the `fmt(inputs.lcgPctLwl)%` term is untouched. One new assertion in `verify-compare-display.ts` §3 pins the imperial spelling beside the two metric ones.
- [x] **Step 7: `npm.cmd run ci` green;** commit `feat: units at the readouts and the parse edge (metric / imperial)`.
- [x] **Step 8: Review gate** — MiniMax → fix → gate → fixup commit.
  - **Verdict FIX (no blocker), delivered 2026-12-05; all eight findings dispositioned.** F1/F2/F7/F8 were reachable in the shipped code and are fixed in `943bf18`; F3–F6 were latent because nothing could change `settings` yet and are carried into Task 6 below. The full disposition is in `.superpowers/sdd/2026-12-03-settings-tab/task-5-report.md` § the review gate, and the deviations ledger in `progress.md`.

### Task 6: The settings page

**Files:**
- Create: `src/components/SettingsPanel.tsx`
- Modify: `src/components/Rail.tsx`, `src/App.tsx`, `src/lib/host.ts`
- Modify: `src/components/AnalyzeStage.tsx`, `src/components/Upload.tsx`, `src/components/SlotPanel.tsx`, `src/components/CompareView.tsx` (the `modelsPath` prop threaded to the two `Upload` render trees — two sites in `AnalyzeStage` **48/100**, three in `SlotPanel` **558/572/576** — the plan's 47/98 and 533/547/551 were re-verified stale 2026-12-05)
- Modify: `tests/verify-host.ts` (the `pickStl` options assertion — the M6 fold)

**Interfaces:**
- Consumes: everything above — `AppSettings`, `readAppSettings` / `encodeAppSettings`, `WaterKind` and `WATER_DENSITY_KG_PER_M3`, `UnitSystem`, the shared predicates, `pickModelsFolder`. No Rust command and no desktop permission change is involved: the storage location is not a preference and is not exposed (see Step 3).
- Produces: the page and a real third rail destination. It DRIVES the settings state Task 2 step 5 created — the state and its write-through are not built here, which is the B4 fold.

- [x] **Step 1: The rail.** `Rail.tsx`: `TabKey` (line 3) gains `'settings'`, and the reserved slot (106–141, the disabled button at :107) becomes a real `NavButton` with the same labels/geometry as the other two — the comment above it (44–48) already promised exactly this and is trimmed to say it is now true. The tooltip drops "not available yet".
- [x] **Step 2: `host.ts` gains the folder picker.** `pickModelsFolder(): Promise<string | null>` — a native DIRECTORY dialog (`open({ directory: true })`, cancelled → null, same dismissal rule as `pickStl`), and `pickStl(modelsPath?: string)` passes it as `openDialog`'s `defaultPath` **only when non-empty**, so `host.ts:52`'s no-argument behaviour (and every existing `pickStl()` caller) is unchanged. Update `verify-host.ts`'s options assertion to expect `defaultPath` only for the call that supplied one.
  - **The M1 fold — the folder must actually REACH the dialog:** `AppShell` passes `settings.modelsPath` down to both `Upload` trees (`AnalyzeStage` for the home tab, `SlotPanel` for a Compare slot — three render trees there, at 558/572/576 — via `CompareView`), `Upload` gains a `modelsPath?: string` prop, and `Upload.tsx:335`'s bare `await pickStl()` becomes `await pickStl(modelsPath)`. Without this threading the setting would be stored, displayed and silently do nothing, which this feature forbids.
- [x] **Step 3: The page itself.** `src/components/SettingsPanel.tsx`, four groups, mostly dropdowns:
  - **Water** — the dropdown plus one line stating the density each choice solves at ("Fresh water, ρ 1000 kg/m³" / "Salt water, ρ 1025 kg/m³") and that the next solve uses it. Nothing on this page re-solves anything by itself.
  - **Units** — the dropdown plus one line saying it changes the readouts and what you may type, and that it does not change a solved result.
  - **Default conditions** — three fields (weight/LCG/KG) with the units' own labels, each judged by the shared predicate; an out-of-range value shows that predicate's range text and does not enter state. A one-line note: "Starting values for a new session and each empty Compare slot — they do not change the conditions now on screen."
  - **Models folder** — the path (editable text field) + Browse; "Desktop app only — the browser cannot see folders" when `isDesktop()` is false. Its consumer is the STL dialog's start folder, and the page says so.
  - **There is NO app-data row** — Richard's call, 2026-12-03: it is a path nobody should change, so it is not a preference and does not belong on a preferences page. The storage location stays where it is (shell-owned, derived by the existing Rust `settings_file()`), no command exposes it, and the "what the app stores" list moves out of the page — see the Goal line and the Interfaces block, which no longer claim it.
  - The three fields hold their raw strings in the panel's own local state and lift only a value the shared predicate accepts, so `AppSettings.defaults` is a validated object by construction (that is what outlaws a stored default the form would reject).
- [x] **Step 3b: The four findings Task 5's review gate made latent, which this task makes live** — verdict FIX, 2026-12-05. F1/F2/F7/F8 were fixed in `943bf18`; these four were unreachable while `settings` had no setter, and they all become reachable the moment it does:
  - **F6 — `respellInputFields` has no production caller.** App.tsx seeds its three input fields once, and with `settings.units` mutable the strings it wrote under the OLD unit would still sit in the boxes, so a metric session's `75` would read as a seventy-five-pound weight after the switch. Wire the re-spell where the units change is committed — `respellInputFields` is already the one place a typed value changes unit, and `verify-inputs.ts` pins the partial and unparseable fields passing through byte-identical, so the fold is safe at the call site it was written for.
  - **F5 — a Compare slot's remount re-seeds from the RECORD, not the slot.** The slot field strings read the record's stored kg/mm, which in an imperial session spells the record's own numbers rather than the conditions the slot was last solved at. Re-seed from the slot's typed triple, so a re-mounted column shows what it is actually solving — the record is the provenance, not the current input.
  - **F4 — `units` must not become a dep of the compare-solve effect.** A spelling change is not a condition change: re-solving on a units change would burn a worker run to produce a byte-identical answer. `verify-compare-conditions.ts` already pins that a toggle-off solves at 0° with the slider kept as leftover, which is the same rule from the other direction.
  - **F3 — the live badge must tolerate a display-digit drift.** An imperial respell of 75 kg is 165.3 lb, which parses to 74.979 kg, so an equality check on the raw doubles goes false on a round trip the UI itself performed and the "Live" badge suppresses. Compare the conditions the way `respellInputFields` documents — to within the display digit the spelling rounds to — and carry the same tolerance into Task 7's out-of-date indicator, which must NOT fire on a units change for the same reason.
  - Neither a units change nor a re-spell may reach the roster: `conditionLabel` keeps fresh water unmarked exactly like heel 0, so the metric strings stay byte-identical, and no record gains a row because a session changed spelling.
- [x] **Step 4: Mount the third pane like the other two** (`App.tsx` around the Analyse and Compare pane mounts — the plan's 478/507 refs are stale after Task 2): `{tab === 'settings' ? '' : 'hidden'}` with the same comment — a conditionally rendered pane would reset its dropdowns on every switch, which would look like the settings reverted.
- [x] **Step 5: `npm.cmd run ci` green;** commit `feat: the Settings tab (water, units, defaults, models folder)`.
- [x] **Step 6: Review gate** — MiniMax → fix → gate → fixup commit.
  - **Verdict FIX (no blocker), delivered 2026-12-05; all five findings dispositioned.** F1 (MAJOR - a slot panel’s heel seeds read the RECORD, which CompareView’s units-keyed remount made reachable), F2 (the `sameSlotInputs` tolerance doc overclaimed a significance match it cannot make) and F3 (an unlabelled models-path field) are fixed in `9eaa97d` and pinned by §4 and a new §6 of `tests/verify-settings-panel.tsx` (69 checks; reverting the F1 seeds fails exactly the 7 new checks). F4 (a per-keystroke whole-bag write-through) and F5 (no path-existence check is possible without a new host/Rust capability) are DEFERRED with reasons in `task-6-report.md` - the review gate. The brief’s "six `<Upload>` sites" was the reviewer’s count correction (five), not a defect. Review filed at .superpowers/sdd/2026-12-03-settings-tab/task-6-review.md.

### Task 7: The out-of-date indicator

**Files:**
- Create: `src/lib/analysis-currency.ts`
- Create: `tests/verify-analysis-currency.ts`
- Modify: `src/App.tsx`, `src/components/ConditionsPanel.tsx`
- Modify: `package.json` (append the suite)

**Interfaces:**
- Consumes: `SlotInputs` (Task 3 — it now carries `water`), the shared `sameSlotInputs` from `compare.ts`.
- Produces:
```ts
export type CalculateLook = 'stale' | 'current' | 'off'
export function calculateLook(
  current: SlotInputs | null,     // the conditions now on screen; null when the form is incomplete
  solved: SlotInputs | null,      // the conditions the result on screen was solved at
): CalculateLook
```

- [ ] **Step 1: Write the failing test** `tests/verify-analysis-currency.ts`:
  - No result on screen → `'off'`; a result at these conditions → `'current'`; each of weight, LCG, KG, the **applied** heel (a leftover slider with the toggle off does not fire it) and water, edited alone, → `'stale'`; an edit that returns to the solved value → `'current'` again.
  - An incomplete form (a cleared field) is `'off'`, not `'stale'` — there is nothing to be current against.
- [ ] **Step 2: Implement `src/lib/analysis-currency.ts`** — a thin, pure derivation: `solved !== null && current !== null && !sameSlotInputs(solved, current)` → stale; both present and equal → current; otherwise off. It stores NOTHING and compares no timestamps: the app keeps the conditions the last solve consumed, in existing state, and that is the whole mechanism. Units are absent from `SlotInputs`, which is why a units change cannot fire it. That rule is asserted **where it is testable**, in Task 5's suite — a units change leaves the `SlotInputs` byte-identical, so `sameSlotInputs` reports no difference — and a comment here records it so a future field added to `SlotInputs` keeps the rule true.
- [ ] **Step 3: Carry the stamp.** `App.tsx` gains `solvedInputs: SlotInputs | null`, set where the result is set (the `.then` at 312–317), cleared where the result is blanked and cleared on error, and built from the values that run actually consumed (`weightKg, lcgPercent, kgMm, appliedHeel, settings.water`) — not from the fields, which may have moved on. The water line on the results panel ("Solved in fresh water" / "in salt water, ρ 1025") is printed from this same stamp, per the design: no new field on `TrimSolveResult`.
- [ ] **Step 4: Three button states in `ConditionsPanel`**, all on styles that already exist (the button is 161–168):
  - `'off'` (nothing on screen, or a result just cleared) → the **bright** look, same as `'stale'`.
  - **Amended after Task 7's review gate (F1).** This bullet first read `'off'` → today's disabled look, and the code keeps the bright primary look instead. The looks do not carry a disabled axis: the QUIET look means ONLY "the answer on screen is current", and the BRIGHT look means "press Calculate". Greying the primary call to action before the first solve — and again after every mesh load — reads as a broken app, which is the same argument the next bullet makes for keeping `'current'` clickable. `disabled` is unchanged throughout (no mesh, open edges, a bad number, a solve in flight): it is a statement about the app's ability to run, never about the answer's currency. The design spec's three states never named this fourth look; its amendment is in `2026-12-03-settings-tab-design.md` with it.
  - `'current'` → the **dark quiet** look (the classes today reserved for `disabled:`), still `enabled` and clickable — re-solving the same thing is idempotent, and a button that cannot be pressed reads as broken.
  - `'stale'` → today's bright `bg-accent-500` look, clickable: the button is both the signal and the fix.
  The numbers on screen do not change: no dimming, no blanking, nothing else moves. A mesh load already blanks the result, so a stale answer can never survive one — the flag has no mesh term, and the comment says why.
- [x] **Step 5: `npm.cmd run ci` green;** commit `feat: the out-of-date indicator on the Calculate button`.
  - **Done** - `30256ad`, `npm.cmd run ci` exit 0 (29 suites). The implementer’s six deviations, all disclosed in `task-7-report.md`: `waterStampLine` in the lib so a plain-`.ts` suite can assert the exact strings; ‘off’/’stale’ share one class string (byte-identical to the pre-task className, so the stale and the not-yet-solved looks are pixel-for-pixel today's, and 'current' is the only look that changes — the deviation list's earlier "so every rendered outcome is unchanged" wording was amended away when F1 recorded the 'off' decision above); one assertion epsilon is one ulp of its OWN field (`ULP_KG` = 75ε, `ULP_MM` = 280ε — the review's F7 found both branches sharing 280ε under a comment naming kg); the units rule asserted HERE rather than deferred to Task 5’s suite; `ResultsPanel.tsx` modified although the plan’s Files list omits it (its step 3 prose names the water line, and the brief’s N5 reconciliation decided it); and **no aria affordance for the stale state** - reported, not fixed, because the brief forbids a text/label change. That last one needs Richard's eyes at hand-back.
- **Review gate — MiniMax M3.1-Flash (thinking), VERDICT: FIX (F1–F4)**, F5–F8 NOTEs; findings and dispositions in `.superpowers/sdd/2026-12-03-settings-tab/task-7-review.md`. F2, F3, F4 and F7 fixed in code — the quiet look's accent hover (≈1.3:1 on `text-ink-3`, and it mimicked the stale hue under the pointer) is now `hover:bg-line-2 hover:text-ink-2` on existing tokens; §5's delta sweep was written with absolute values instead of offsets, so every entry sat 75 kg / 280 mm from the stamp and the sweep could not have caught a locally typed tolerance — it is now offsets from the base, and the simulation recorded in the ledger shows it diverging 0 times before and 3/0/7/7 times after (0 against the shared bounds it must agree with); and both look comments' premises are corrected. F1 (MAJOR) kept the code and amended the plan here and the design spec: `'off'` wears the bright look, because the looks carry a two-value grammar, not a disabled axis. **Fixup commit `e01e830`**, `npm.cmd run ci` exit 0 (29 suites, `verify-analysis-currency.ts` still 44 checks).
- [x] **Step 6: Review gate** — MiniMax → fix → gate → fixup commit. **Done** — verdict FIX (F1–F4) on 2026-12-05; findings and dispositions in `.superpowers/sdd/2026-12-03-settings-tab/task-7-review.md`; fixup `e01e830`, gate re-run exit 0.

### Task 8: Docs, the final gate, and the whole-branch review

**Files:**
- Modify: `AGENTS.md`, `tests/README.md`, `package.json` (only if a chain entry is missing)

**Interfaces:** none — this task changes no behaviour.

- [x] **Step 1: Update `AGENTS.md`:** the suite table gains `verify-settings.ts`, `verify-units.ts`, `verify-settings-panel.tsx` and `verify-analysis-currency.ts` rows (what each validates, in the same voice as the rest of the table); the suite counts in the Test Resources notes (25 → **29** — the chain grew past the 28 this line was written for when Task 7's suite landed); the repository layout gains `src/lib/units.ts`, `src/lib/settings.ts`, `src/lib/analysis-currency.ts`, `src/components/SettingsPanel.tsx` and `src/components/UnitsProvider.tsx`; and the conventions block gains the water-density option and the display-only units rule, so a future session cannot mistake either for a solver change. Do **not** touch the FROZEN SPEC bullets or the published baseline.
  - **Done** - four rows in the suite table in the house voice (and the house geometry, verified byte-for-byte: pipes at 0,33,42,66,2165, every row 2166 chars, the closing pipe included), three lines in the repository layout (`src/lib/units.ts`, `src/lib/settings.ts`, `src/lib/analysis-currency.ts`) and `SettingsPanel`/`UnitsProvider` on the components line. The counts: the Test Resources prose 25 -> 29, the `test-kayak.stl` row "the five that need no mesh" -> "the fifteen", and the mesh-free note now names all fifteen (the empirical split measured on disk: 14 suites read the committed mesh, 15 do not). The conventions block: the Units bullet amended ("The solver never sees a converted figure" replaces the now-false "All UI output is mm and kg") plus TWO new bullets - **Display units are display-only** (no conversion factor at a call site, mm⁴ second moments and tonnes-per-cm keep their metric spelling, the two display steps exported because a tolerance is derived from them) and **Water density is a solver fact with one mapping** (`mm3PerKgFor` in `hydrostatics.ts` is the only `WaterKind` -> `WATER_DENSITY_KG_PER_M3` mapping; trailing-optional `mm3PerKg` means fresh water). No FROZEN SPEC bullet and no baseline number touched.
- [x] **Step 2: Update `tests/README.md`** with the same four rows and counts (its "Runs all twenty-five" line at :22 included).
  - **Done** - "Runs all twenty-five" -> twenty-nine at :22; the same four rows in the two-column table after `verify-compare-scene.ts` (house geometry: pipes 0,33,589, length 590); the mesh-free exception list five names -> fifteen, alphabetical. The lone `verify-host.ts` row keeps its own narrow geometry. **Two additions beyond the step's text, both from the "same rows and counts" intent:** (a) an audit of the README's table against the chain found a PRE-EXISTING gap — `verify-solver-fleet.ts` is on disk, in the chain and in AGENTS.md's table but was never listed here (HEAD listed 24 of 29), so its row was added after `verify-worker-protocol.ts`, at AGENTS.md's position, in the README's condensed voice; (b) the fifteen names cannot fit the 296-char `test-kayak.stl` cell (HEAD listed five there), so the enumeration moved into a wrapped ~110-col prose paragraph above the assertion table (the shape AGENTS.md uses) and that row now points at it with "(listed above)" — Biome, the formatter's authority, normalized the small "Test data" table afterwards (a data cell that fills its column carries no trailing pad).
- [x] **Step 3: Confirm the chain in `package.json` lists every new suite** (appended in its own task; this step only verifies).
  - **Done** - verified programmatically: 29 chain entries, 29 on-disk `verify-*` suites, no duplicates, nothing stale, and the four new suites each present (the last four appended, in creation order).
- [x] **Step 4: `npm.cmd run ci` — one run, exit 0.** Record the wall time; the suite count is now 29 and the gate is the definition of done.
  - **Done** - `npm.cmd run ci` **exit 0 in 411.2 s** (typecheck → biome check → 29 assertion suites → vite build), log `%TEMP%\opencode\ci-task8b.log`. A first attempt at the gate failed in 2.8 s because Biome rejected the README table (the fifteen-name row had broken its 296-char width); that was fixed and this run is the one-of-one gate for the task. No suite, source or baseline file was touched by this task — only `AGENTS.md` and `tests/README.md`.
- [x] **Step 5: Whole-branch review** - `review-delegation` → MiniMax on the branch's full diff against `031e054` → fix findings → re-run the gate → fixup commits.
  - **Done** - MiniMax M3.1-Flash (thinking, medium) delivered **VERDICT: FIX - F1-F9 (F10-F15 NOTEs), no blocker**, with the FROZEN SPEC, the published baseline and the density threading verified SOUND end to end. Every finding was re-verified against the code before an edit, and all fifteen were applied in one pass and committed as ONE fixup, `5053461` `fixup! feat: Task 8 docs pass` (18 files, +316/-108), targeting `009fd61` so the branch still reads as one linear feature. The nine: F1 both GZ charts' Y-axis tickFormatters (JSX-only, read-through); F2 the water bullet and the `serialFallback` / `solver-worker` comments name the TRUE mapping sites; F3 `recordConditionLabel` default digits restored and its two imperial strings re-read from the code's own output; F4 the slot's red band derived per render (`inputsProblem` + `inputsUsable` into `compare.ts`, a `band` prop on SlotPanel, `slot.error` left for a solve that threw) pinned by a new section 9 of `verify-compare-conditions`; F5 the field respell folded into `patchSettings`, its effect and `lastUnits` ref deleted; F6 the 100 mm GM note metric-native; F7 a non-converting `Water` row in `CompareTable.buildSections` reading `column.inputs`; F8 `displacement_l` water-agnostic plus `targets.water` in AGENTS.md's enumeration; F9 the cadence re-measured on `009fd61`. Full gate on the finished tree: `npm.cmd run ci` **exit 0 in 525 s** (29 assertion suites + build) - this fixup's own one-of-one gate. Every disposition, in the reviewer's own terms and with the evidence: `.superpowers/sdd/2026-12-03-settings-tab/branch-review.md`.
- [x] **Step 6: Hand back to Richard** with the browser-side items only he can check: the page itself, both button looks, both dropdowns, and the desktop folder picker (not reachable from `npm run ci`).
  - **Done** - the digest is delivered in-session as done / assumptions made without him / needs his attention / blocked. It names the JSX-only items (the F1 tickFormatters and the F7 Water row, both pinned by typecheck, `biome check` and a read-through) and the desktop-only ones (the Tauri shell, the native STL dialog, the models-folder picker), plus the five carried-forward review items (Task 6 F4/F5, Task 7 F5/F6/F8). Branch `feat/tauri-desktop-port` ends at `5053461` - 15 commits, 8 features + 7 fixups, 43 files, +5274/-385 against `031e054`; nothing pushed, `main` untouched.
