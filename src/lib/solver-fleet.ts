// Parallel trim sweep + GZ curve, nested under the solve worker.
//
// A solve is two independent batches of heavy angle solves (the trim ladder and
// the GZ curve) plus one final solve on the winner. This module runs those
// batches on a small pool of nested module workers, then calls the SAME shared
// tail `finishSolve` the serial path calls, so the result is the serial
// `solveTrim`'s result exactly — not a tolerance, an equality.
//
// The pool is an optimization, never a behaviour change:
//   - no Worker global, one core, or a tiny mesh  -> today's serial path, from
//     angle 1;
//   - a worker/dispatch error at any point       -> today's serial path, from
//     the first progress index that had not already been posted, so a browser
//     without nested module workers still completes (and still reports a
//     contiguous 1..total sweep).
//
// Nothing here re-implements a number: the ladders, the per-angle numerics, the
// fold and the tail all live in hydrostatics.ts and fleet-worker.ts.

import type { FleetJob, FleetJobOutcome } from './fleet-worker'
import type { GZPoint, SolveTrimOptions, TrimCandidate, TrimSolveResult } from './hydrostatics'
import {
  coarseTrimAngles,
  DEFAULT_GZ_HEEL_ANGLES_DEG,
  fineTrimAngles,
  finishSolve,
  pickBestTrimAngle,
  prepareSolveContext,
  RHO_KG_PER_M3,
  solveTrim,
  WATER_DENSITY_KG_PER_M3,
} from './hydrostatics'
import type { SolveRequest, WorkerMessage } from './solver-worker'

/** Below this the worker round trip costs more than the sweep it parallelises. */
const MIN_FLEET_TRIANGLES = 2000

/**
 * More workers than this stops helping on a laptop and only adds memory.
 *
 * Measured on the dev laptop (16 cores, the committed hull at the app's default
 * pose, real nested worker_threads behind a Worker shim, pool size varied
 * through navigator.hardwareConcurrency): the per-job cost of this
 * allocation-heavy geometry code inflates with the thread count, so the pool
 * knee is at 4 — end-to-end 4 workers ~4.0-4.2 s vs ~4.9-5.5 s at 8, with the
 * same bit-identical result. The synthetic ALU/alloc probes on the same machine
 * scale to ~5x at 8 threads, so the loss is the clipper's own resource profile,
 * not the machine: a past-4 pool buys inflation, not parallelism.
 */
const MAX_FLEET_WORKERS = 4

interface FleetWorkerLike {
  postMessage(message: unknown): void
  terminate(): void
  onmessage: ((event: MessageEvent<FleetJobOutcome>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

type WorkerCtorLike = new (url: URL, options?: { type?: 'classic' | 'module' }) => FleetWorkerLike

interface WorkerSlot {
  worker: FleetWorkerLike
  busy: boolean
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const workerCtor = (): WorkerCtorLike | null => {
  const candidate = (globalThis as { Worker?: unknown }).Worker
  return candidate ? (candidate as WorkerCtorLike) : null
}

const hardwareCores = (): number => {
  const nav = (globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator
  const cores = nav?.hardwareConcurrency
  return typeof cores === 'number' && cores > 0 ? Math.floor(cores) : 0
}

const terminateSlots = (slots: readonly WorkerSlot[]): void => {
  for (const slot of slots) {
    try {
      slot.worker.terminate()
    } catch {
      // A worker that cannot be terminated is dead anyway; the fallback below
      // still produces the answer on this thread.
    }
  }
}

/**
 * Run today's code path, posting only progress the fleet has not already
 * posted. `alreadyPosted` is 0 whenever the fleet never started, so the normal
 * browser-without-worker case is exactly `solveTrim`'s own progress.
 *
 * `waterDensityKgM3` arrives ALREADY MAPPED by `solveInFleet`, the only place a
 * solve's water kind becomes its density: the two option builds (this one and
 * the coordinator's) then carry the same number by construction rather than by
 * each remembering to look it up. The app's capacity warning maps the kind once
 * more for its own litre ceiling, from the same constant, so the two mappings
 * cannot drift from each other either. A request without a usable water
 * degrades to fresh water here, exactly as the solver's own default does.
 */
const serialFallback = (
  req: SolveRequest,
  post: (msg: WorkerMessage) => void,
  alreadyPosted: number,
  waterDensityKgM3: number = RHO_KG_PER_M3,
): TrimSolveResult => {
  const options: SolveTrimOptions = {
    targetLcgPercentFromBow: req.targetLcgPercentFromBow,
    kgMm: req.kgMm,
    fixedHeelDeg: req.fixedHeelDeg,
    maxTrimDeg: req.maxTrimDeg,
    trimStepDeg: req.trimStepDeg,
    waterDensityKgM3,
    onAngle: (info) => {
      if (info.index <= alreadyPosted) return
      post({
        type: 'angle',
        index: info.index,
        total: info.total,
        angleDeg: info.angleDeg,
        phase: info.phase,
      })
    },
  }
  return solveTrim(req.positions, req.targetKg, options)
}

/**
 * Solve one request, preferring the nested-worker fleet.
 *
 * The request's water KIND is mapped to a density HERE and nowhere else, then
 * handed to the one `SolveTrimOptions` build below, to `prepareSolveContext`
 * (so both frames the workers receive carry the resulting `mm3PerKg`), and to
 * `serialFallback` on each of its two call sites. One mapping means the
 * parallel and serial paths can never disagree about which water they are in.
 *
 * @throws exactly what `solveTrim` throws for the same request. Every worker
 * or dispatch failure is absorbed into the serial fallback; only a real solve
 * failure reaches the caller.
 */
export async function solveInFleet(
  req: SolveRequest,
  post: (msg: WorkerMessage) => void,
): Promise<TrimSolveResult> {
  const waterDensityKgM3 = WATER_DENSITY_KG_PER_M3[req.water] ?? RHO_KG_PER_M3
  const options: SolveTrimOptions = {
    targetLcgPercentFromBow: req.targetLcgPercentFromBow,
    kgMm: req.kgMm,
    fixedHeelDeg: req.fixedHeelDeg,
    maxTrimDeg: req.maxTrimDeg,
    trimStepDeg: req.trimStepDeg,
    waterDensityKgM3,
  }
  // Decimate once, on this thread, before any worker exists. A bad weight/KG
  // throws here exactly as it always did: one error message, no progress, no
  // workers spawned, and no serial fallback to catch it a second time.
  const ctx = prepareSolveContext(req.positions, req.targetKg, options)

  const cores = hardwareCores()
  const triangleCount = ctx.solveMesh.length / 9
  if (workerCtor() === null || cores < 2 || triangleCount < MIN_FLEET_TRIANGLES) {
    return serialFallback(req, post, 0, waterDensityKgM3)
  }

  const poolSize = Math.min(MAX_FLEET_WORKERS, cores)
  const coarseAngles = coarseTrimAngles(ctx.maxTrimDeg, ctx.coarseStepDeg)
  const gzAngles = DEFAULT_GZ_HEEL_ANGLES_DEG

  // Candidates are indexed 1..`angleTotal` in the message but 0-based here:
  // a reorder buffer that cannot post progress out of ladder order.
  //
  // `new Array(n)` is SPARSE, and `Array.prototype.filter` skips holes: the
  // coarse fold below would then read an empty list, `pickBestTrimAngle` would
  // return null, and the fine ladder would be centred on 0 instead of the
  // coarse winner — silently, on every hull. `.fill(undefined)` makes the slots
  // real `undefined` values so `filter` visits them and `every` sees them.
  const candidates: (TrimCandidate | undefined)[] = new Array(ctx.angleTotal).fill(undefined)
  const gzPoints: (GZPoint | null)[] = new Array(gzAngles.length).fill(null)

  // Jobs grow once, when the coarse ladder is finished and its winner sets the
  // fine ladder's centre.
  const jobs: FleetJob[] = []
  let nextJob = 0
  let outstanding = 0
  let progressPosted = 0
  let fineAdded = false
  let aborting = false
  let done = false

  let resolveDone: () => void = () => {}
  let rejectDone: (error: Error) => void = () => {}
  const fleetDone = new Promise<void>((resolve, reject) => {
    resolveDone = resolve
    rejectDone = reject
  })

  const slots: WorkerSlot[] = []

  const terminateFleet = (): void => terminateSlots(slots)

  const abort = (why: string): void => {
    if (aborting || done) return
    aborting = true
    terminateFleet()
    rejectDone(new Error(why))
  }

  const flushProgress = (): void => {
    while (progressPosted < ctx.angleTotal) {
      const candidate = candidates[progressPosted]
      if (!candidate) return
      post({
        type: 'angle',
        index: progressPosted + 1,
        total: ctx.angleTotal,
        angleDeg: candidate.angleDeg,
        phase: candidate.phase,
      })
      progressPosted++
    }
  }

  const dispatchNext = (slot: WorkerSlot): void => {
    if (aborting || slot.busy) return
    const job = jobs[nextJob]
    if (!job) return
    nextJob++
    slot.busy = true
    outstanding++
    try {
      slot.worker.postMessage(job)
    } catch (err) {
      abort(`fleet job dispatch failed: ${messageOf(err)}`)
    }
  }

  const dispatchAll = (): void => {
    for (const slot of slots) dispatchNext(slot)
  }

  const addFineJobs = (): void => {
    if (fineAdded) return
    fineAdded = true
    // Fold the coarse block on its own first, exactly as the serial walk did
    // before it expanded the fine ladder.
    const coarseCandidates = candidates
      .slice(0, ctx.coarseCount)
      .filter((c): c is TrimCandidate => c !== undefined)
    const coarseWinner = pickBestTrimAngle(coarseCandidates)
    const centre = coarseWinner ? coarseWinner.angleDeg : 0
    const fineAngles = fineTrimAngles(centre, ctx.coarseStepDeg, ctx.fineStepDeg)
    let index = ctx.coarseCount
    for (const angleDeg of fineAngles) {
      jobs.push({ kind: 'trim', index: index + 1, angleDeg, phase: 'fine' })
      index++
    }
  }

  const coarseDone = (): boolean =>
    candidates.slice(0, ctx.coarseCount).every((c) => c !== undefined)

  const trimDone = (): boolean => candidates.every((c) => c !== undefined)

  const gzDone = (): boolean => gzPoints.every((p) => p !== null)

  const handleOutcome = (outcome: FleetJobOutcome): void => {
    if (outcome.kind === 'trim') {
      const slotIndex = outcome.index - 1
      if (slotIndex < 0 || slotIndex >= candidates.length) {
        abort(`fleet posted a candidate slot out of range: ${outcome.index}`)
        return
      }
      if (outcome.ok) {
        candidates[slotIndex] = outcome.candidate
      } else {
        // The serial loop swallows an angle whose bracket failed: it leaves no
        // candidate, advances the progress index, and moves on. This is the
        // same thing in a form the reorder buffer can hold.
        candidates[slotIndex] = {
          phase: outcome.phase,
          angleDeg: outcome.angleDeg,
          rad: (outcome.angleDeg * Math.PI) / 180,
          offset: Infinity,
          planesEvaluated: 0,
          ok: false,
        }
      }
      flushProgress()
      return
    }

    const pointIndex = outcome.index
    if (pointIndex < 0 || pointIndex >= gzPoints.length) {
      abort(`fleet posted a GZ slot out of range: ${outcome.index}`)
      return
    }
    if (!outcome.ok) {
      abort(`fleet GZ angle ${gzAngles[pointIndex]} failed: ${outcome.message}`)
      return
    }
    gzPoints[pointIndex] = outcome.point
  }

  const checkCompletion = (): void => {
    if (aborting || done) return
    if (!coarseDone()) return
    if (!fineAdded) {
      addFineJobs()
      dispatchAll()
      return
    }
    if (outstanding > 0 || nextJob < jobs.length) return
    if (!trimDone() || !gzDone()) return
    done = true
    // The final full solve runs on this thread; free the cores first.
    terminateFleet()
    resolveDone()
  }

  const attachHandlers = (slot: WorkerSlot): void => {
    slot.worker.onmessage = (event) => {
      if (aborting || done) return
      outstanding--
      slot.busy = false
      handleOutcome(event.data)
      if (aborting || done) return
      dispatchNext(slot)
      checkCompletion()
    }
    // The runtime can kill a worker without a job outcome (an unsupported
    // nested module worker, an OOM, a bundling fault). That is the fleet's
    // one unrecoverable shape, and it falls back rather than hanging.
    slot.worker.onerror = () => abort('a fleet worker failed at runtime')
  }

  try {
    for (let i = 0; i < poolSize; i++) {
      // This line MUST stay the literal `new Worker(new URL('./fleet-worker.ts',
      // import.meta.url))` form. Vite's `vite:worker-import-meta-url` transform
      // only recognises a LITERAL `new Worker` / `new SharedWorker` call wrapped
      // around `new URL('...', import.meta.url)`; hide the constructor behind a
      // variable (`new Ctor(...)`) and rolldown sees nothing but a plain asset
      // reference, so the worker's SOURCE is emitted raw as
      // `assets/fleet-worker-<hash>.ts` — un-transformed TypeScript, served as
      // `video/mp2t`, which never loads. The fleet then silently fell back to
      // the serial path in every production build while every Node test stayed
      // green, because Node has no bundler and injects the fake through the
      // `Worker` global this call reads. The tests set `globalThis.Worker`; this
      // site reads that same global, so the indirection was never needed.
      const worker = new Worker(new URL('./fleet-worker.ts', import.meta.url), {
        type: 'module',
      }) as unknown as FleetWorkerLike
      const slot: WorkerSlot = { worker, busy: false }
      slots.push(slot)
      attachHandlers(slot)
      slot.worker.postMessage({
        type: 'init',
        frames: { trimFrame: ctx.trimFrame, gzFrame: ctx.gzFrame },
      })
    }

    // Coarse jobs and the GZ curve start together: the curve does not depend on
    // the sweep winner, so there is no reason to serialize them.
    let coarseIndex = 0
    for (const angleDeg of coarseAngles) {
      jobs.push({ kind: 'trim', index: coarseIndex + 1, angleDeg, phase: 'coarse' })
      coarseIndex++
    }
    for (let i = 0; i < gzAngles.length; i++) {
      jobs.push({ kind: 'gz', index: i, angleDeg: gzAngles[i] })
    }

    dispatchAll()
    checkCompletion()
  } catch (err) {
    abort(`fleet setup failed: ${messageOf(err)}`)
  }

  try {
    await fleetDone
  } catch {
    // Any fleet failure — worker runtime, dispatch, or a GZ solve the serial
    // path would itself reject — falls back to today's code path, continuing
    // progress from the last index already posted.
    return serialFallback(req, post, progressPosted, waterDensityKgM3)
  }

  const orderedGz: GZPoint[] = []
  for (const point of gzPoints) {
    if (!point) throw new Error('solver-fleet: GZ curve incomplete after a successful fleet run')
    orderedGz.push(point)
  }

  const definedCandidates = candidates.filter((c): c is TrimCandidate => c !== undefined)
  const winner = pickBestTrimAngle(definedCandidates)
  return finishSolve(ctx, definedCandidates, winner, orderedGz)
}
