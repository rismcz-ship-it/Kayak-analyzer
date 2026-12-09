// Gate for the parallel fleet: bit-identical results, one ladder, real worker
// boundaries, and a serial fallback that is indetectable to the caller.
//
// A real nested Worker needs a browser, like verify-worker-protocol.ts says. So
// the fleet is driven here with a fake `Worker` global that runs the SAME
// per-job function (`runFleetJob`) on a `structuredClone` of what it was posted
// and delivers the outcomes on deliberately out-of-order timers. That covers
// every piece of the coordinator that carries logic — the reorder buffer, the
// fold, the shared tail, and the fallback — without needing a browser.
//
// What this proves:
//   1. ladder parity — the angles the solver posts are the ladder the helpers
//      generate, as doubles, not a re-derived approximation;
//   2. per-job parity — one trim/GZ job equals the serial function for the same
//      angle, across a structured-clone frame;
//   3. result parity — a fleet run is the direct solveTrim result exactly;
//   4. reorder — completing out of order still posts progress 1..total in
//      ladder order;
//   5. failure — a runtime worker error falls back to the serial result and a
//      contiguous progress stream; no Worker global does the same.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import type { FleetFrames, FleetHostMessage, FleetJobOutcome } from '../src/lib/fleet-worker.js'
import { runFleetJob } from '../src/lib/fleet-worker.js'
import { autoOrientToZUp, centerToOrigin, checkWatertight } from '../src/lib/geometry.js'
import type {
  GZPoint,
  SolveTrimOptions,
  TrimCandidate,
  TrimSolveResult,
  WaterKind,
} from '../src/lib/hydrostatics.js'
import {
  coarseTrimAngles,
  evaluateTrimAngle,
  fineTrimAngles,
  gzPointAt,
  pickBestTrimAngle,
  prepareSolveContext,
  solveTrim,
  WATER_DENSITY_KG_PER_M3,
} from '../src/lib/hydrostatics.js'
import { solveInFleet } from '../src/lib/solver-fleet.js'
import type { SolveRequest, WorkerMessage } from '../src/lib/solver-worker.js'

let fails = 0
let checks = 0
const check = (label: string, ok: boolean, detail: string): void => {
  checks++
  if (!ok) fails++
  console.log(`  ${label.padEnd(46)} ${detail}  ${ok ? 'ok' : '<<< FAIL'}`)
}

const asJson = (value: unknown): string => JSON.stringify(value)

/**
 * The first few fields where two results disagree. `solveTrim`'s result is the
 * contract, so a fleet difference has to say WHICH number moved — a bare
 * "not identical" tells the reader nothing they can act on.
 */
const resultDiff = (a: TrimSolveResult, b: TrimSolveResult): string => {
  const keys = Object.keys(b) as (keyof TrimSolveResult)[]
  const differing: string[] = []
  for (const k of keys) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      differing.push(`${k}=${asJson(a[k])} vs ${asJson(b[k])}`)
    }
  }
  return differing.length === 0 ? 'identical' : differing.slice(0, 4).join(' | ')
}

// A subdivided closed box: > MIN_FLEET_TRIANGLES so the fleet path is taken,
// and small enough that a full solve is cheap. The face order is the same
// outward winding verify-box-identity.ts uses, scaled onto a grid.
const L = 2000
const B = 600
const T = 300
const SEGMENTS = 13 // 13^2 * 2 * 6 = 2028 triangles

const corner = (i: number): number[] => [
  i & 4 ? L / 2 : -L / 2,
  i & 2 ? B / 2 : -B / 2,
  i & 1 ? T / 2 : -T / 2,
]
const faces: [number, number, number, number][] = [
  [0, 2, 3, 1],
  [4, 5, 7, 6],
  [0, 1, 5, 4],
  [2, 6, 7, 3],
  [0, 4, 6, 2],
  [1, 3, 7, 5],
]

const boxVerts: number[] = []
for (const face of faces) {
  const [ca, cb, cc, cd] = face.map(corner)
  for (let row = 0; row < SEGMENTS; row++) {
    for (let col = 0; col < SEGMENTS; col++) {
      const quad: number[][] = []
      for (const [u, v] of [
        [col / SEGMENTS, row / SEGMENTS],
        [(col + 1) / SEGMENTS, row / SEGMENTS],
        [(col + 1) / SEGMENTS, (row + 1) / SEGMENTS],
        [col / SEGMENTS, (row + 1) / SEGMENTS],
      ]) {
        const p: number[] = []
        for (let k = 0; k < 3; k++) {
          p.push(
            (1 - u) * (1 - v) * ca[k] + u * (1 - v) * cb[k] + u * v * cc[k] + (1 - u) * v * cd[k],
          )
        }
        quad.push(p)
      }
      boxVerts.push(...quad[0], ...quad[1], ...quad[2])
      boxVerts.push(...quad[0], ...quad[2], ...quad[3])
    }
  }
}
const box = new Float32Array(boxVerts)

console.log(
  `fleet test mesh: ${(box.length / 9) | 0} triangles, watertight=${checkWatertight(box).watertight}`,
)

const REQUEST: SolveRequest = {
  positions: box,
  targetKg: 75,
  targetLcgPercentFromBow: 50,
  kgMm: 300,
  fixedHeelDeg: 4,
  maxTrimDeg: 4.5,
  trimStepDeg: 0.1,
  water: 'fresh',
}
const options: SolveTrimOptions = {
  targetLcgPercentFromBow: REQUEST.targetLcgPercentFromBow,
  kgMm: REQUEST.kgMm,
  fixedHeelDeg: REQUEST.fixedHeelDeg,
  maxTrimDeg: REQUEST.maxTrimDeg,
  trimStepDeg: REQUEST.trimStepDeg,
}

// --- 1. ladder parity -------------------------------------------------------
//
// The fleet's reorder buffer holds exactly these doubles. Deriving them by
// index multiplication instead of repeated addition would move the winner, so
// the recorded angles are compared as numbers, not as rounded strings.
console.log('=== 1. onAngle posts the helper ladder, as doubles ===')
const ctx = prepareSolveContext(box, REQUEST.targetKg, options)
const expectedCoarse = coarseTrimAngles(ctx.maxTrimDeg, ctx.coarseStepDeg)
const coarseCandidates = expectedCoarse.map((deg) =>
  evaluateTrimAngle(ctx.trimFrame, deg, 'coarse'),
)
const coarseWinner = pickBestTrimAngle(coarseCandidates)
const coarseCentre = coarseWinner ? coarseWinner.angleDeg : 0
const expectedFine = fineTrimAngles(coarseCentre, ctx.coarseStepDeg, ctx.fineStepDeg)
const expectedAngles = [...expectedCoarse, ...expectedFine]

const recorded: { phase: string; angleDeg: number; index: number; total: number }[] = []
solveTrim(box, REQUEST.targetKg, {
  ...options,
  onAngle: (info) => recorded.push(info),
})
let ladderMatches = recorded.length === expectedAngles.length
let ladderDetail = `${recorded.length} vs ${expectedAngles.length} angles`
for (let i = 0; i < Math.min(recorded.length, expectedAngles.length); i++) {
  if (recorded[i].angleDeg !== expectedAngles[i]) {
    ladderMatches = false
    ladderDetail = `angle ${i + 1}: ${recorded[i].angleDeg} vs ${expectedAngles[i]}`
    break
  }
}
check('every posted angle equals the helper angle', ladderMatches, ladderDetail)
check(
  'the ladder is 19 coarse + 11 fine',
  recorded.filter((r) => r.phase === 'coarse').length === expectedCoarse.length &&
    recorded.filter((r) => r.phase === 'fine').length === expectedFine.length,
  `${expectedCoarse.length} coarse + ${expectedFine.length} fine`,
)

// --- 2. per-job numerics through a structured clone -------------------------
//
// `frames` is cloned exactly as a Worker boundary would clone it before the job
// runs, so a frame that cannot survive the boundary fails here.
console.log('=== 2. one job equals the serial per-angle function ===')
const frames: FleetFrames = structuredClone({
  trimFrame: ctx.trimFrame,
  gzFrame: ctx.gzFrame,
})
const trimAngle = 3.5
const trimJob = { kind: 'trim', index: 1, angleDeg: trimAngle, phase: 'coarse' } as const
const trimOutcome = runFleetJob(frames, trimJob)
const expectedTrim: TrimCandidate = evaluateTrimAngle(ctx.trimFrame, trimAngle, 'coarse')
check(
  'a trim job is evaluateTrimAngle exactly',
  trimOutcome.kind === 'trim' &&
    trimOutcome.ok === true &&
    asJson(trimOutcome.candidate) === asJson(expectedTrim),
  asJson(trimOutcome.kind === 'trim' && trimOutcome.ok ? trimOutcome.candidate : trimOutcome),
)
const gzAngle = 20
const gzOutcome = runFleetJob(frames, { kind: 'gz', index: 7, angleDeg: gzAngle })
const expectedGz: GZPoint = gzPointAt(ctx.gzFrame, gzAngle)
check(
  'a GZ job is gzPointAt exactly',
  gzOutcome.kind === 'gz' &&
    gzOutcome.ok === true &&
    asJson(gzOutcome.point) === asJson(expectedGz),
  asJson(gzOutcome.kind === 'gz' && gzOutcome.ok ? gzOutcome.point : gzOutcome),
)
check(
  'the cloned frame still carries real mesh data',
  frames.trimFrame.solveMesh instanceof Float32Array && frames.trimFrame.solveMesh.length > 0,
  `${frames.trimFrame.solveMesh.length} floats`,
)

// --- 3. the fake worker global ---------------------------------------------
//
// It runs the same per-job function on a structuredClone of what the
// coordinator posts, and completes on reversed timers so a worker can finish
// after a job that was posted later.
class FakeWorker {
  static instances: FakeWorker[] = []
  static deliveryCounter = 0
  static normalCompletions = 0
  static runtimeErrors = 0
  static failAfter = Number.POSITIVE_INFINITY
  static completionOrder: string[] = []
  /** Every job the coordinator dispatched, in dispatch order. */
  static postedJobs: { kind: string; index: number; angleDeg: number; phase: string }[] = []

  private frames: FleetFrames | null = null
  /** True once the coordinator released this worker. */
  terminated = false
  onmessage: ((event: MessageEvent<FleetJobOutcome>) => void) | null = null
  onerror: (() => void) | null = null

  constructor(
    readonly url: URL,
    readonly options?: { type?: string },
  ) {
    FakeWorker.instances.push(this)
  }

  postMessage(message: unknown): void {
    const posted = message as FleetHostMessage
    if ('type' in posted) {
      this.frames = structuredClone(posted.frames)
      return
    }
    if (!('kind' in posted) || this.frames === null) return
    if (posted.kind === 'trim') {
      FakeWorker.postedJobs.push({
        kind: 'trim',
        index: posted.index,
        angleDeg: posted.angleDeg,
        phase: posted.phase,
      })
    } else {
      FakeWorker.postedJobs.push({
        kind: 'gz',
        index: posted.index,
        angleDeg: posted.angleDeg,
        phase: '',
      })
    }

    const order = FakeWorker.deliveryCounter++
    const job = structuredClone(posted)
    const delay = 24 - (order % 24)
    setTimeout(() => {
      if (this.terminated) return
      if (FakeWorker.normalCompletions >= FakeWorker.failAfter) {
        FakeWorker.normalCompletions++
        FakeWorker.runtimeErrors++
        this.onerror?.()
        return
      }
      FakeWorker.normalCompletions++
      const outcome = runFleetJob(this.frames as FleetFrames, job)
      FakeWorker.completionOrder.push(`${outcome.kind}:${outcome.index}`)
      this.onmessage?.({
        data: structuredClone(outcome),
      } as unknown as MessageEvent<FleetJobOutcome>)
    }, delay)
  }

  terminate(): void {
    this.terminated = true
  }
}

const globalWithWorker = globalThis as { Worker?: unknown }
const realWorker = globalWithWorker.Worker
const resetFakeWorkers = (): void => {
  FakeWorker.instances = []
  FakeWorker.deliveryCounter = 0
  FakeWorker.normalCompletions = 0
  FakeWorker.runtimeErrors = 0
  FakeWorker.failAfter = Number.POSITIVE_INFINITY
  FakeWorker.completionOrder = []
  FakeWorker.postedJobs = []
}

const collect = (): { messages: WorkerMessage[]; post: (msg: WorkerMessage) => void } => {
  const messages: WorkerMessage[] = []
  return { messages, post: (msg) => messages.push(msg) }
}

const angleMessagesOf = (
  messages: readonly WorkerMessage[],
): Extract<WorkerMessage, { type: 'angle' }>[] =>
  messages.filter((m): m is Extract<WorkerMessage, { type: 'angle' }> => m.type === 'angle')

const progressIsContiguous = (messages: readonly WorkerMessage[]): boolean => {
  const angles = angleMessagesOf(messages)
  if (angles.length === 0) return false
  const total = angles[0].total
  for (let i = 0; i < angles.length; i++) {
    if (angles[i].index !== i + 1 || angles[i].total !== total || angles[i].index > total) {
      return false
    }
  }
  return angles[angles.length - 1].index === total
}

globalWithWorker.Worker = FakeWorker

// --- 4. the fleet result is the serial result --------------------------------
console.log('=== 3. a fleet run equals solveTrim ===')
resetFakeWorkers()
const fleetRun = collect()
const fleetResult = await solveInFleet(REQUEST, fleetRun.post)
const directResult = solveTrim(box, REQUEST.targetKg, options)

check(
  'the whole result object is identical',
  fleetResult !== null && asJson(fleetResult) === asJson(directResult),
  `trim ${directResult.trimDeg} deg, ${resultDiff(fleetResult, directResult)}`,
)
check(
  'planesEvaluated is identical',
  fleetResult.planesEvaluated === directResult.planesEvaluated,
  `${directResult.planesEvaluated} planes`,
)
check(
  'progress is contiguous 1..total in ladder order',
  progressIsContiguous(fleetRun.messages),
  `${angleMessagesOf(fleetRun.messages).length} messages`,
)
check(
  'out-of-order completion did not reorder progress',
  FakeWorker.completionOrder.length > 0 &&
    FakeWorker.completionOrder.some((slot, i) => i > 0 && slot < FakeWorker.completionOrder[i - 1]),
  `first completions ${FakeWorker.completionOrder.slice(0, 6).join(', ')}`,
)
check(
  'the fleet spawned nested module workers',
  FakeWorker.instances.length > 1 &&
    FakeWorker.instances.every((w) => w.options?.type === 'module' && w.terminated),
  `${FakeWorker.instances.length} workers, all module + terminated`,
)
const resultMessages = fleetRun.messages.filter((m) => m.type === 'result')
check(
  'the coordinator returns the result, no message of its own',
  fleetResult !== null && resultMessages.length === 0,
  'coordinator returns',
)

// --- 3b. the same request in salt water --------------------------------------
//
// Water is a CONDITION, and the density it implies is mapped in exactly one
// place: inside `solveInFleet`, from the request's KIND. The proof that there
// is only one mapping is that the fleet's salt run is bit-identical to a direct
// `solveTrim` handed the mapped density - the serial path, the parallel frames
// and the GZ sweep all had to agree for that to hold, so a second mapping
// anywhere would show up here as a moved double.
console.log('=== 3b. a salt request equals a direct solve at salt density ===')
resetFakeWorkers()
const saltRun = collect()
const saltFleet = await solveInFleet({ ...REQUEST, water: 'salt' }, saltRun.post)
const saltDirect = solveTrim(box, REQUEST.targetKg, {
  ...options,
  waterDensityKgM3: WATER_DENSITY_KG_PER_M3.salt,
})
check(
  'the salt fleet result is identical to the direct salt solve',
  saltFleet !== null && asJson(saltFleet) === asJson(saltDirect),
  `trim ${saltDirect.trimDeg} deg, ${resultDiff(saltFleet, saltDirect)}`,
)
check(
  'the salt fleet result is NOT the fresh one (water moved the answer)',
  asJson(saltFleet) !== asJson(directResult),
  `salt displaced volume ${saltFleet?.displacedVolumeMm3} vs fresh ${directResult.displacedVolumeMm3} mm3`,
)
check(
  'salt progress is contiguous 1..total in ladder order',
  progressIsContiguous(saltRun.messages),
  `${angleMessagesOf(saltRun.messages).length} messages`,
)

// --- 5. no Worker global is the serial path ---------------------------------
console.log('=== 4. no Worker global falls back to the serial path ===')
resetFakeWorkers()
globalWithWorker.Worker = undefined
const noWorkerRun = collect()
const noWorkerResult = await solveInFleet(REQUEST, noWorkerRun.post)
check(
  'the no-Worker result is identical',
  asJson(noWorkerResult) === asJson(directResult),
  `trim ${noWorkerResult.trimDeg} deg, ${resultDiff(noWorkerResult, directResult)}`,
)
check(
  'the no-Worker progress is contiguous',
  progressIsContiguous(noWorkerRun.messages),
  `${angleMessagesOf(noWorkerRun.messages).length} messages`,
)
check('no fake worker was created', FakeWorker.instances.length === 0, 'Worker unset')

// --- 6. a runtime worker error falls back after partial progress ------------
console.log('=== 5. a worker error falls back, progress continues ===')
resetFakeWorkers()
FakeWorker.failAfter = 2
globalWithWorker.Worker = FakeWorker
const abortRun = collect()
const abortResult = await solveInFleet(REQUEST, abortRun.post)
check(
  'the fallback result is still identical',
  asJson(abortResult) === asJson(directResult),
  `trim ${abortResult.trimDeg} deg, ${resultDiff(abortResult, directResult)}`,
)
check(
  'the aborted run still posts contiguous progress',
  progressIsContiguous(abortRun.messages),
  `${angleMessagesOf(abortRun.messages).length} messages`,
)
check(
  'the abort really came from a worker',
  FakeWorker.runtimeErrors > 0,
  `${FakeWorker.runtimeErrors} runtime error(s)`,
)
check(
  'the fallback did not double-post progress',
  angleMessagesOf(abortRun.messages).every((m, i) => m.index === i + 1),
  'one index per message',
)

// --- 7. a real hull, whose winner is off centre -----------------------------
//
// The box is symmetric and settles at 0 deg, so its fine ladder is a mirror
// around zero and its winner fold is barely exercised. The committed kayak
// settles at +3.6 deg, which makes the fine ladder asymmetric and the winner
// real. Those two cases run the full solve twice each — once through the
// fleet, once serially — and compare every double.
console.log('=== 6. a real hull, off-centre winner ===')
const hullBuf = readFileSync(fileURLToPath(new URL('./test-kayak.stl', import.meta.url)))
const hullRaw = new STLLoader().parse(hullBuf.buffer.slice(0, hullBuf.byteLength) as ArrayBuffer)
const hullPositions = new Float32Array(hullRaw.getAttribute('position').array as Float32Array)
autoOrientToZUp(hullPositions)
centerToOrigin(hullPositions)
console.log(
  `  loaded ${hullPositions.length / 9} triangles, watertight=${checkWatertight(hullPositions).watertight}`,
)

const realCases: { kg: number; heel: number; water?: WaterKind }[] = [
  { kg: 75, heel: 0 }, // the published baseline pose
  { kg: 90, heel: 10 },
  { kg: 90, heel: 0, water: 'salt' }, // the same sitting, in denser water
]
for (const { kg, heel, water = 'fresh' } of realCases) {
  const caseOptions: SolveTrimOptions = {
    targetLcgPercentFromBow: 52,
    kgMm: 280,
    fixedHeelDeg: heel,
    maxTrimDeg: 4.5,
    trimStepDeg: 0.1,
    // The density the direct solve must run at, mapped once here from the kind
    // exactly as `solveInFleet` maps it - through the same shared table, so
    // this comparison cannot quietly pin a stale literal.
    waterDensityKgM3: WATER_DENSITY_KG_PER_M3[water],
  }
  const caseRequest: SolveRequest = {
    positions: hullPositions,
    targetKg: kg,
    targetLcgPercentFromBow: caseOptions.targetLcgPercentFromBow ?? 52,
    kgMm: caseOptions.kgMm ?? 280,
    fixedHeelDeg: caseOptions.fixedHeelDeg ?? 0,
    maxTrimDeg: caseOptions.maxTrimDeg ?? 4.5,
    trimStepDeg: caseOptions.trimStepDeg ?? 0.1,
    water,
  }
  resetFakeWorkers()
  const run = collect()
  const fleet = await solveInFleet(caseRequest, run.post)
  const direct = solveTrim(hullPositions, kg, caseOptions)
  const label = `${kg} kg at ${heel} deg heel${water === 'salt' ? ' in salt water' : ''}`
  check(
    `fleet == solveTrim — ${label}`,
    asJson(fleet) === asJson(direct),
    `trim ${direct.trimDeg} deg, ${direct.planesEvaluated} planes, ${resultDiff(fleet, direct)}`,
  )
  check(
    `progress contiguous — ${label}`,
    progressIsContiguous(run.messages),
    `${angleMessagesOf(run.messages).length} messages`,
  )
  if (kg === 75 && heel === 0) {
    // The dispatch ladder, not just the result. The box hull cannot check this:
    // its own coarse winner IS 0 deg, so a fleet that centred the fine ladder on
    // zero — the bug a sparse reorder buffer produced — looked right there. On a
    // hull that trims, the fine block must be centred on the COARSE winner, with
    // its slots running on from the coarse block's.
    const hullCtx = prepareSolveContext(hullPositions, kg, caseOptions)
    const hullCoarse = coarseTrimAngles(hullCtx.maxTrimDeg, hullCtx.coarseStepDeg).map((deg) =>
      evaluateTrimAngle(hullCtx.trimFrame, deg, 'coarse'),
    )
    const hullCoarseWinner = pickBestTrimAngle(hullCoarse)
    const hullFine = fineTrimAngles(
      hullCoarseWinner ? hullCoarseWinner.angleDeg : 0,
      hullCtx.coarseStepDeg,
      hullCtx.fineStepDeg,
    )
    const trimJobs = FakeWorker.postedJobs.filter((j) => j.kind === 'trim')
    const coarseJobs = trimJobs.filter((j) => j.phase === 'coarse')
    const fineJobs = trimJobs.filter((j) => j.phase === 'fine')
    let ladderMatches =
      coarseJobs.length === hullCoarse.length && fineJobs.length === hullFine.length
    let ladderDetail = `${coarseJobs.length} coarse + ${fineJobs.length} fine`
    for (let i = 0; ladderMatches && i < coarseJobs.length; i++) {
      if (coarseJobs[i].angleDeg !== hullCoarse[i].angleDeg) {
        ladderMatches = false
        ladderDetail = `coarse ${i}: ${coarseJobs[i].angleDeg} vs ${hullCoarse[i].angleDeg}`
      }
    }
    for (let i = 0; ladderMatches && i < fineJobs.length; i++) {
      if (fineJobs[i].angleDeg !== hullFine[i]) {
        ladderMatches = false
        ladderDetail = `fine ${i}: ${fineJobs[i].angleDeg} vs ${hullFine[i]}`
      }
    }
    let slotsInOrder = true
    for (let i = 0; i < trimJobs.length; i++) {
      if (trimJobs[i].index !== i + 1) slotsInOrder = false
    }
    check(
      'dispatched angles are the helper ladder, coarse then fine',
      ladderMatches && slotsInOrder,
      ladderDetail,
    )
    // The centre is compared as a midpoint with a tolerance, not by identity:
    // both ladders are accumulated by repeated addition, so no fine slot is
    // necessarily bit-equal to the coarse winner's double. What matters is that
    // the midpoint sits ON the coarse winner — with the sparse-buffer bug the
    // fold saw no candidates, the winner came back null, and this ladder was
    // centred on 0 instead.
    const fineMid = (hullFine[0] + hullFine[hullFine.length - 1]) / 2
    const centredOnWinner =
      hullCoarseWinner !== null &&
      hullFine.length === hullCtx.fineCount &&
      Math.abs(fineMid - hullCoarseWinner.angleDeg) < 1e-9
    check(
      'the fine ladder is centred on the coarse winner',
      centredOnWinner,
      `coarse winner ${(hullCoarseWinner?.angleDeg ?? NaN).toFixed(4)} deg, fine midpoint ${fineMid.toFixed(4)}, ${hullFine.length} fine slots`,
    )
  }
  if (kg === 75 && heel === 0) {
    // The machinery is only being exercised if this hull actually trims. A
    // fleet that quietly degenerated to a zero-trim answer would still pass
    // every equality above, so the case asserts its own relevance.
    check(
      'the baseline case really trims (this case is not vacuous)',
      direct.trimDeg > 3 && direct.trimDeg < 4 && direct.bowFreeboardMm > 200,
      `trim ${direct.trimDeg} deg, bow freeboard ${direct.bowFreeboardMm} mm`,
    )
  }
}

globalWithWorker.Worker = realWorker

console.log(
  fails === 0
    ? `\nALL FLEET CHECKS PASS (${checks} checks)`
    : `\n${fails} FLEET CHECK(S) FAILED (of ${checks})`,
)
process.exit(fails === 0 ? 0 : 1)
