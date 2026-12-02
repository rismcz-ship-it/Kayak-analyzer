# Solver fleet (parallel trim sweep + GZ curve) — design note

Status: **implemented, 2026-12-01.** `npm run ci` green; bit-identity asserted by
`tests/verify-solver-fleet.ts` (25 checks) and the frozen suites untouched. Measured on the
committed test hull, real code path, Node 22, i5-12500H (16 logical cores).

## Where the 9 s goes

| stage | time | share | parallelisable |
| --- | --- | --- | --- |
| `decimateMesh` (40k -> 12k tri) | 1451 ms | ~14% | no |
| trim sweep, 30 angles | 6390 ms | ~64% (991 planes: 611 coarse + 380 fine) | **yes — 30 independent solves** |
| final `findDraft0Trim` on the winner | 604 ms | ~6% | no — one solve |
| GZ curve, 10 heel angles | 3627 ms | ~36% | **yes — 10 independent solves** |
| full `solveTrim` (serial) | 9984 ms | | trim 3.60°, draft 127.9 mm, 991 planes |

(The 9984 ms is one load round; a later round of the same code measured 6,150.9 ms. The
machine's load moved both that and this table's split — treat the SHAPE as the fact and
the absolutes as dated. Verified again on `807cb4c`, below.)

The sweep and the curve are 94% of the wait and are two independent batches of heavy solves.
There is no module-level mutable state in `hydrostatics.ts` / `geometry.ts`, and `solveTrim` is
called only from `solver-worker.ts`, so the change is containable.

## Proven facts (measured or built, not assumed)

1. **Vite 8 (rolldown) bundles a worker spawned INSIDE a worker** — but only when the spawn site
   is a **literal** `new Worker(new URL('...', import.meta.url))`. A throwaway project in
   TEMP (plain JS, the repo's own `node_modules/vite/bin/vite.js build`) emitted both
   `outer-*.js` and `inner-*.js`; the outer chunk contains
   `new Worker(new URL(/* @vite-ignore */ '/assets/inner-*.js', ''+self.location.href), {type:'module'})`.
   So the nested-worker path survives bundling. Two things follow: the base is
   `self.location.href` rather than `import.meta.url`, and the URL is **document-root
   absolute** — a non-root `base` is the thing that would break it (relevant to the later
   Tauri port). What is still unproven is WebView2/Chromium actually *running* a nested
   module worker; only a browser run on Richard's machine can show that, which is why the
   design needs a serial fallback. (This was measured before the indirection bug below was
   found — see "The bug that shipping almost caught".)
2. **A decimation cache keyed on array identity will never hit in the app.**
   `SolverClient.run` does `new Float32Array(req.positions)` (solver-client.ts:38) before
   transferring, so every run — including a re-solve after dragging a weight slider — hands
   the worker a *fresh* array. A `WeakMap<Float32Array, Float32Array>` keyed on the instance
   only helps tests. The cache must be keyed on **content**. Measured: an element-wise
   equality loop over 1,400,000 floats costs **5.3 ms** against decimation's 1451 ms
   (`TypedArray.every` costs 35 ms — closure overhead; use a manual loop).
3. The existing build already emits a single separate worker chunk
   (`dist/assets/solver-worker-*.js`, 21.5 kB) and `npm run build` is green on unmodified HEAD
   (10.0 s), so the end-of-work gate has a warm baseline.

## What was built

`hydrostatics.ts` was refactored so both paths run the *same* numbers:
`prepareSolveMesh`, `coarseTrimAngles`, `fineTrimAngles`, `evaluateTrimAngle`,
`pickBestTrimAngle`, `gzPointAt`, `prepareSolveContext`, `finishSolve`.
`solveTrim` is now the composition of those pieces (context -> serial walk -> fold -> tail),
which is what makes the fleet's result the serial result **exactly** rather than approximately:
one context, one ladder, one winner fold, one tail; only WHO evaluates the angles and in WHAT
ORDER differ. `gzPointAt` keeps its own one draft solve at 0 deg, because that point anchors
the deck-edge interpolation in `finishSolve`.

- `src/lib/fleet-worker.ts` — the per-job entry: `runFleetJob(frames, job)` never throws, so a
  failing angle returns `{ok:false}` instead of killing the pool. The browser `onmessage`
  wiring is guarded on `importScripts`, keeping the module importable in Node (which is how
  the tests drive it).
- `src/lib/solver-fleet.ts` — the coordinator, running INSIDE the existing solve worker as
  nested module workers (`App.tsx`, `CompareView.tsx`, `slot-solver.ts`,
  `solver-client.ts` untouched): one pool of `min(4, navigator.hardwareConcurrency)` workers
  (the cap was 8 until § "Measured speedup" put the knee at 4), the 19 coarse + 10 GZ jobs
  dispatched together, the 11 fine jobs added once the coarse winner folds, a reorder buffer
  that posts progress strictly 1..30 in ladder order, the fold, then the shared `finishSolve`.
- `src/lib/solver-worker.ts` — `handleSolveRequest` is now `async` and delegates to
  `solveInFleet`, falling back to today's body verbatim.

Guards before anything expensive: `prepareSolveContext` runs first (so an invalid
`target_kg`/`kgMm` raises the same single error with no workers spawned), and the fleet
declines when there is no `Worker` global, one core, or fewer than 2000 triangles. A
worker/dispatch error at any point aborts to the serial path from the first progress index
not already posted, so progress stays contiguous and the caller cannot tell the difference.

Acceptance, as met: bit-identical results (the three frozen suites stay green untouched),
first solve and every re-solve both run the fleet, `npm run ci` green. The "~3.1 s" first
written here was the design's wave arithmetic, not a measurement — the measured figure is
in § "Measured speedup" below and is ~3.7-4.0 s on this machine.

## Decisions taken after the review

- **F2 (Richard, 2026-12-01): drop the decimation cache.** A correct content-keyed cache would
  save ~1.45 s on a re-solve, but it is state carried across solves for a benefit only the
  Compare panel's second-and-later runs see, and it has to be invalidated by anything that
  touches the mesh. The fleet without it is ~3.1 s for the first AND every later solve. Both
  acceptance terms are ~3.1 s; no cache.
- Pool size `min(8, hardwareConcurrency)`, accepting Compare's two-slot oversubscription
  (2 slots x 8 nested workers on 16 logical cores) as graceful degradation. **Superseded:**
  the measured pool knee is 4 (see § "Measured speedup"), and the cap is now 4 — Compare's
  two slots then ask for 8 nested workers between them, still inside the 16 logical cores.

## Corrections already found before the review lands

- **Progress order under parallelism.** `onAngle` must still fire in ladder order
  (coarse 1..19, then fine 20..30), so the fleet buffers completed jobs and advances a
  pointer over the results array as the prefix fills — the message *sequence* is identical
  to the serial one, only the wall-clock timing differs.
- **The heel batch is independent of the coarse batch** (the curve runs on the unpitched
  `solveMesh`), so the 10 heel jobs share the pool with the 19 coarse jobs and only the
  11 fine jobs wait on the coarse winner.

## The bug this design nearly shipped: the sparse reorder buffer

The first real-hull run of the fleet picked trim 3.5 deg where the serial solve picks 3.6 deg.
The cause was `new Array(ctx.angleTotal)` in the coordinator: that array is **sparse**, and
`Array.prototype.filter` skips holes, so `coarseDone()` returned `true` on an *empty* buffer,
`pickBestTrimAngle` saw no candidates and returned `null`, and the fine ladder was centred
on 0 instead of the coarse winner. The synthetic box hull masked it completely, because the
box's own coarse winner IS 0 deg — every fleet check passed until the real hull ran.
`.fill(undefined)` fixes it, and `verify-solver-fleet.ts` now asserts the dispatched ladder
against the helper ladders and that the fine ladder's midpoint sits on the coarse winner, on
a hull that actually trims. Any future sparse buffer in the coordinator must use `.fill()`.

## The bug that shipping almost caught: a nested worker no bundler ever built

The first production build emitted `dist/assets/fleet-worker-Dw0-kRVg.ts` — a **raw copy of the
TypeScript source**, 132 lines, `import type {...} from './hydrostatics'` and every interface
intact. The parent chunk constructed `new Worker(new URL('/assets/fleet-worker-Dw0-kRVg.ts',
`+self.location.href), {type:'module'})`. Two independent failures, either of which alone kills
the worker: `vite preview` serves `.ts` as **`video/mp2t`** (MPEG-TS), which Chromium refuses
for a module script; and even with a correct MIME type the file is un-transformed TypeScript
whose `./hydrostatics` import would resolve to a nonexistent `/assets/hydrostatics`.

The fleet therefore never ran in a production build. It fell back to the serial path on every
solve — correct answers, zero speedup, all the parallel machinery dead weight — and **every
Node test stayed green**, because Node has no bundler and the suite injects its fake through
the `Worker` global.

Cause: the coordinator hid the constructor behind a variable, `new Ctor(new URL('./fleet-worker.ts',
import.meta.url), {type:'module'})`, so the test seam could assign `globalThis.Worker`. But Vite's
`vite:worker-import-meta-url` transform recognises only a **literal** `new Worker` /
`new SharedWorker` call around a `new URL(..., import.meta.url)`
(`workerImportMetaUrlRE`, `node_modules/vite/dist/node/chunks/node.js`). Seeing no literal, rolldown
treated the reference as an ordinary asset URL and emitted the file raw. The `solver-client.ts`
worker survived only because that call site is already the literal form.

Fix: construct with the literal `new Worker(new URL('./fleet-worker.ts', import.meta.url),
{type:'module'})`, and keep the `Worker` global as the test seam (the suites assign
`globalThis.Worker = FakeWorker`; the literal reads that same global, so the indirection was
never needed). The build now emits `dist/assets/fleet-worker-<hash>.js` — a 13 kB self-contained
bundle, no imports, served as `text/javascript` — and the parent chunk references it with a
`.js` document-root-absolute URL. `src/lib/solver-fleet.ts` carries a comment at the
construction site so the indirection is not reintroduced.

The general lesson: **a green Node suite proves nothing about what a bundler emits.** CI never
loads the worker, so it cannot catch an asset-pipeline fault of this shape. Any future worker
or nested worker needs its emitted `dist/assets/*.js` checked by name, MIME type and
self-containment — which is why this probe was worth keeping in the note.

## Measured speedup (2026-12-01, after the fleet shipped)

**How.** The coordinator takes its constructor off `globalThis.Worker`, so Node can drive the
REAL `solveInFleet` path — real nested `worker_threads` behind a `Worker` shim, real
structured-clone frames, real `postMessage` boundaries, real `terminate` — against the
committed hull at the app's default pose (75 kg, LCG 52%, KG 280 mm, heel 0, ±4.5° at
0.1°). Only the worker runtime differs from a browser's. Two scratch probes (deleted after
the run) timed `solveTrim` and `solveInFleet` back to back in one process and compared every
result byte-for-byte; ~25 fleet runs, all identical to the serial result.

**What.** On the dev laptop (i5-12500H, 16 logical cores), same process, same hull:

| | serial `solveTrim` | fleet, pool of 8 | fleet, pool of 4 (the cap now) |
| --- | --- | --- | --- |
| warm solve | 6.2-6.5 s | 4.1-4.9 s | **3.7-4.2 s** |
| end-to-end | 1.00x | 1.4-1.9x | **1.6-2.2x** |

**Why it is not more.** Three measured ceilings, none of them the worker round trip
(thread boot <= 60 ms, negligible):

1. ~1.7 s of every solve is structurally serial — `prepareSolveContext` (decimate) ~1.1 s
   and the final `findDraft0Trim` ~0.6 s, both on the calling thread in each path.
2. This machine does not give 8-way parallelism to THIS code. Synthetic probes (tight ALU,
   allocation-heavy loop, 2 MB streaming set) all scale to ~5x at 8 threads, but the real
   `gzPointAt`/`evaluateTrimAngle` job scales to ~3.5x at 8 threads, ~2.6x at 4, with the
   per-job cost inflating ~2.2x at 8 threads. The clipper's own resource profile is the
   ceiling — GC is not (alloc-heavy scales fine), nor memory bandwidth (the 2 MB probe
   scales fine).
3. The pool knee is at **4**, so `MAX_FLEET_WORKERS` is now 4: alternating runs of pools
   8/6/4 put 4 first in 5 of 6 pairwise comparisons (4.15 s vs 5.20 s average at 8 in one
   round), with half the worker memory.

**Caveats.** The browser was not directly measured (no automation here): Richard's app runs
the same coordinator, the same job bodies and the same hardware contention, so the ratio
should carry over, but the Node figure is the one this note stands behind. Machine load
moved the serial baseline between 6.2 s and 9.3 s across rounds — every ratio above is
within-process, which is the only honest comparison.

**Re-measured 2026-12-02 on `feat/tauri-desktop-port` @ `807cb4c`** (the Tauri port adds
nothing to the solver, so this also states the fleet's cost on the tree as it stands). Same
method — one process, three alternating runs of each path after a discarded warm-up, min
reported, the real coordinator with real nested `worker_threads` behind a `Worker` shim:

| | serial `solveTrim` | fleet (pool of 4) | speedup |
| --- | --- | --- | --- |
| warm solve, min of 3 | 6,150.9 ms | 3,539.9 ms | **1.74×** |
| `prepareSolveContext` (decimate) | 865 ms | 865 ms (same, on the calling thread) | |

Every fleet result field-for-field identical to the serial one, and the baseline
reproduced: trim 3.60°, draft 127.9 mm, 991 planes, GM 106.9 mm, 10 GZ points, 30 progress
messages in ladder order. The whole file-load path (read, hash, parse, orient, centre,
normals, analyze) is 267 ms, so a load is ~3.8 s against the brief's pre-fleet ~9.5 s.

**If more speed is ever wanted**, the levers in order of measured leverage: (a) the decimate
is 1.1 s of structurally serial work — the only remaining large serial block; (b) per-angle
cost in the clipper (it scales the parallel phase AND the serial path alike); (c) nothing in
the fleet itself — dispatch is not the bottleneck at 40 jobs over 4 threads.

## Open

- Nested module workers at runtime in WebView2 — browser check required. The bundling half is
  now proven (see above); the unproven part is WebView2/Chromium actually *running* a nested
  module worker, and only a browser run on Richard's machine can show that. Until then the
  serial fallback is the path CI and Node exercise.