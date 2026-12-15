/**
 * Gate for the cheap trim search.
 *
 * `solveTrim` now searches the trim angle with a waterline+LCB-only solve
 * (`solveDraftLcb`) and runs the full coefficient solve once on the winner.
 * The point of that split is speed, not accuracy — the draft and LCB that rank
 * the candidate angles must be the same numbers the full solve would produce,
 * or trim gets chosen against a waterline that is never reported.
 *
 * This test asserts EXACT equality on those fields, across hulls, masses and
 * heel angles. A tolerance would defeat the purpose: the split is a refactor,
 * so any difference at all means the two paths do not agree.
 *
 * There are two comparisons, and both matter:
 *
 *  1. the search half against the full solve — "the cheap solve agrees with
 *     the expensive one", and
 *  2. the frozen mirror of the search half against the PRODUCTION
 *     `solveDraftLcb` — "the production search half has not drifted".
 *
 * The second one is why the mirror exists at all. Without it, a change to
 * `solveDraftLcb` would go unnoticed here, because the test would only be
 * exercising its own copy of the code.
 *
 * Run: npm exec -- tsx tests/verify-trim-search.ts
 *
 * The case matrix is sharded across worker processes. Each case is an
 * independent CPU-bound solve (three solves, in fact: the full one, this
 * file's mirror, and the production half) on its own copy of the decimated
 * hull, so splitting the loop across children changes nothing about what is
 * asserted - only the wall time. The parent spawns `KAYAK_SHARD_COUNT`
 * children (default: up to 3, but only from the cores the 12-worker suite
 * runner leaves idle, so 1 - the serial path - on a 4-core CI box; set it
 * explicitly to force a count), streams their output, and merges the tallies into the
 * same summary and the same exit code. Every assertion, every check label
 * and the PASS/FAIL wording are identical to the serial version; a child
 * that dies without reporting its tally fails the suite, as does a case
 * that no shard ran or that two shards both ran.
 */

import { spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import {
  applyPitchY,
  autoOrientToZUp,
  centerToOrigin,
  computeBounds,
  computeVolumeAndCentroid,
  DEFAULT_SOLVER_TRIANGLES,
  decimateMesh,
  type Vec3,
} from '../src/lib/geometry.js'
import {
  clipBelowPlane,
  findDraft0Trim,
  solveDraftLcb,
  volumeBelowPlane,
} from '../src/lib/hydrostatics.js'

const MM3_PER_KG = 1_000_000

let checks = 0
let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  checks++
  if (ok) return
  failures++
  console.log(`  FAIL  ${label} ${detail}`)
}

/**
 * The search-half solve, mirrored from src/lib/hydrostatics.ts `solveDraftLcb`.
 *
 * It exists here as an independent copy on purpose: if the implementation is
 * ever changed to compute the waterline differently, this file must not change
 * with it, or the test would compare the new code against itself.
 *
 * Note the buffer: `new Float32Array(positions)` is a COPY. Using
 * `new Float32Array(positions.length)` allocates zeros, and applyRollX rotates
 * in place without reading the source, so a zero-filled buffer yields a flat
 * sliver at the origin — draft 0 for every case, with no error raised.
 */
function searchHalf(
  mesh: Float32Array,
  targetKg: number,
  heelRad: number,
): { draftMm: number; lcb: Vec3 } {
  let working = mesh
  if (heelRad && Math.abs(heelRad) > 1e-10) {
    const pivot = computeBounds(mesh)
    working = new Float32Array(mesh)
    applyRollXHelper(working, heelRad, pivot.center.y, pivot.center.z)
  }

  const bounds = computeBounds(working)
  const minZ = bounds.min.z
  const maxZ = bounds.max.z
  const target = targetKg * MM3_PER_KG

  if (volumeBelowPlane(working, maxZ) <= target) {
    const { clipped } = clipBelowPlane(working, maxZ)
    const { centroid } = computeVolumeAndCentroid(clipped)
    return { draftMm: maxZ - minZ, lcb: { ...centroid } }
  }

  let lo = minZ
  let hi = maxZ
  let waterlineZ = maxZ
  for (let h = maxZ - 10; h >= minZ; h -= 10) {
    if (volumeBelowPlane(working, h) <= target) {
      hi = h + 10
      lo = h
      break
    }
  }
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2
    if (volumeBelowPlane(working, mid) < target) lo = mid
    else hi = mid
    waterlineZ = mid
    if (hi - lo < 0.05) break
  }

  const { clipped } = clipBelowPlane(working, waterlineZ)
  const { centroid } = computeVolumeAndCentroid(clipped)
  return { draftMm: waterlineZ - minZ, lcb: { ...centroid } }
}

function applyRollXHelper(out: Float32Array, phiRad: number, pivotY: number, pivotZ: number): void {
  const c = Math.cos(phiRad)
  const s = Math.sin(phiRad)
  for (let i = 0; i < out.length; i += 3) {
    const y = out[i + 1] - pivotY
    const z = out[i + 2] - pivotZ
    out[i + 1] = y * c - z * s + pivotY
    out[i + 2] = y * s + z * c + pivotZ
  }
}

/**
 * Result of trying to load one STL path. The distinction matters for the
 * guard at the bottom of this file: "missing" (the file is not there) can be
 * tolerated for optional hulls, but "invalid" (present on disk, unreadable,
 * too large, or not an STL) must always fail — a corrupted mesh cannot be
 * waved off as merely absent.
 */
function loadHull(
  path: string,
): { missing: true } | { invalid: true } | { positions: Float32Array } {
  try {
    if (statSync(path).size > 40e6) return { invalid: true }
    // Node's readFileSync can return a buffer that is a view into a larger
    // pooled ArrayBuffer, so slice out exactly the file's own bytes before
    // handing them to the parser. Passing the whole pool made the STL parse
    // fail on header offsets.
    const buf = readFileSync(path)
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    const raw = new STLLoader().parse(ab).getAttribute('position').array as Float32Array
    const p = new Float32Array(raw)
    autoOrientToZUp(p)
    centerToOrigin(p)
    return { positions: p }
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return { missing: true }
    return { invalid: true }
  }
}

interface HullSpec {
  label: string
  paths: string[]
  masses: number[]
  /**
   * Optional local extras (~/Downloads STLs on Richard's machine). When the
   * file is absent — e.g. on CI — the hull is skipped without failing: only
   * test-kayak.stl is required by the repo's test contract (AGENTS.md).
   * Hulls present on disk still must produce cases, so a corrupted or
   * unreadable optional mesh cannot be waved off as "not found".
   */
  optional?: boolean
  /**
   * Open / partial STL sections that enclose no volume. They are loaded to
   * prove the test does not silently pass on an empty case set, but they
   * cannot float, so they contribute no comparisons.
   */
  openSection?: boolean
}

/**
 * Where the optional local hulls live.
 *
 * Override with the `KAYAK_LOCAL_HULL_DIR` environment variable. The default
 * is the current user's Downloads folder, which is where these hulls were
 * originally kept; they are optional extras, so a missing directory is not an
 * error — the suites simply skip them.
 */
const LOCAL_HULL_DIR = process.env.KAYAK_LOCAL_HULL_DIR ?? `${homedir()}/Downloads`
const localHull = (fileName: string): string => `${LOCAL_HULL_DIR}/${fileName}`

const HULLS: HullSpec[] = [
  {
    label: 'test-kayak.stl',
    // Resolved relative to this file so it works from any working directory.
    // fileURLToPath decodes the %20 in "Richard Malán" and keeps the drive
    // letter; hand-rolling that with a regex dropped the drive and left an
    // unreadable path.
    paths: [fileURLToPath(new URL('./test-kayak.stl', import.meta.url))],
    masses: [55, 65, 75, 90],
  },
  {
    label: 'Body56.stl',
    paths: [localHull('Body56.stl')],
    masses: [55, 65, 75, 90],
    optional: true,
  },
  {
    label: 'Kayak v2.stl',
    paths: [localHull('Kayak v2.stl')],
    masses: [55, 65, 75, 90],
    optional: true,
  },
  {
    label: 'kayak model bow.stl',
    paths: [localHull('kayak model bow.stl')],
    masses: [12, 18, 25, 32],
    optional: true,
    openSection: true,
  },
  {
    label: 'kayak model stern.stl',
    paths: [localHull('kayak model stern.stl')],
    masses: [12, 18, 25, 32],
    optional: true,
    openSection: true,
  },
]

const HEELS_DEG = [0, 10, 20, 30]
const TRIMS_DEG = [-3, -1.5, 0, 1.5, 3]

let totalCases = 0
const skipped: string[] = []

/**
 * Resolve a hull spec to its positions, or the reason it could not be
 * loaded. "missing" (the file is not there) is tolerated for optional
 * hulls; "invalid" (present on disk, unreadable, too large, or not an STL)
 * always fails - a corrupted mesh cannot be waved off as merely absent.
 */
function resolveHull(
  spec: HullSpec,
): { missing: true } | { invalid: true } | { positions: Float32Array } {
  for (const p of spec.paths) {
    const load = loadHull(p)
    if ('positions' in load) return load
    if ('invalid' in load) return { invalid: true }
  }
  return { missing: true }
}

/** What one run over one hull reports back - per process, then merged. */
interface HullRun {
  status: 'ok' | 'missing' | 'invalid'
  tris: number
  cases: number
  /**
   * The case indices this process was responsible for, whether or not each
   * one produced checks: a case the solve skipped (no waterline, no
   * convergence) still ran. The parent unions these across shards to prove
   * every allocated case landed in exactly one child.
   */
  allocated: number[]
  worstDraft: number
  worstLcb: number
  worstProdDraft: number
  worstProdLcb: number
}

const emptyHullRun = (status: HullRun['status']): HullRun => ({
  status,
  tris: 0,
  cases: 0,
  allocated: [],
  worstDraft: 0,
  worstLcb: 0,
  worstProdDraft: 0,
  worstProdLcb: 0,
})

/**
 * Run one hull's case matrix - or, when `shard` is not null, only the slice
 * of it that shard owns. The slice is case index modulo the shard count over
 * the SAME iteration order every process walks, so the children need no
 * coordination to agree on who owns which case. Every other line of the body
 * is the serial version's, unchanged.
 */
function runHullCases(spec: HullSpec, shard: number | null, shardCount: number): HullRun {
  const resolved = resolveHull(spec)
  if (!('positions' in resolved)) {
    return emptyHullRun('missing' in resolved ? 'missing' : 'invalid')
  }

  const dm = decimateMesh(resolved.positions, DEFAULT_SOLVER_TRIANGLES)
  const bounds = computeBounds(dm)
  const targetLcgX = bounds.max.x - 0.52 * bounds.size.x
  const totalL = volumeBelowPlane(dm, bounds.max.z) / MM3_PER_KG

  const label = spec.label
  const run = emptyHullRun('ok')
  run.tris = (dm.length / 9) | 0

  let caseIndex = 0
  const allocated: number[] = []
  for (const mass of spec.masses) {
    if (mass > totalL * 0.9) continue
    for (const heelDeg of HEELS_DEG) {
      const heelRad = (heelDeg * Math.PI) / 180
      for (const trimDeg of TRIMS_DEG) {
        const index = caseIndex++
        if (shard !== null && index % shardCount !== shard) continue
        allocated.push(index)
        const w = new Float32Array(dm)
        applyPitchY(w, (trimDeg * Math.PI) / 180, targetLcgX, bounds.center.z)

        let full: ReturnType<typeof findDraft0Trim>
        try {
          full = findDraft0Trim(w, mass, undefined, heelRad)
        } catch {
          continue
        }
        if (!full.converged) continue

        const half = searchHalf(w, mass, heelRad)
        const dd = Math.abs(full.draftMm - half.draftMm)
        const dl = Math.abs(full.lcb.x - half.lcb.x)
        if (dd > run.worstDraft) run.worstDraft = dd
        if (dl > run.worstLcb) run.worstLcb = dl

        check(
          `${label} mass=${mass} heel=${heelDeg} trim=${trimDeg} draft`,
          dd === 0,
          `full ${full.draftMm} vs search ${half.draftMm} (diff ${dd})`,
        )
        check(
          `${label} mass=${mass} heel=${heelDeg} trim=${trimDeg} lcb.x`,
          dl === 0,
          `full ${full.lcb.x} vs search ${half.lcb.x} (diff ${dl})`,
        )

        // The frozen mirror against the PRODUCTION search half. Without this,
        // a change to `solveDraftLcb` would go unnoticed: the test above only
        // exercises this file's own copy of the code.
        const prod = solveDraftLcb(w, mass, heelRad)
        const pd = Math.abs(prod.draftMm - half.draftMm)
        const pl = Math.abs(prod.lcb.x - half.lcb.x)
        if (pd > run.worstProdDraft) run.worstProdDraft = pd
        if (pl > run.worstProdLcb) run.worstProdLcb = pl
        check(
          `${label} mass=${mass} heel=${heelDeg} trim=${trimDeg} production search`,
          pd === 0 && pl === 0,
          `production ${prod.draftMm}/${prod.lcb.x} vs mirror ${half.draftMm}/${half.lcb.x}`,
        )
        run.cases++
        totalCases++
      }
    }
  }
  run.allocated = allocated
  return run
}

/** The per-hull line, printed once every shard has reported. */
function reportHull(spec: HullSpec, run: HullRun): void {
  if (run.cases === 0) {
    if (spec.openSection) {
      console.log(
        `${spec.label.padEnd(20)} open section (0 L enclosed) — loads OK, cannot float, no cases`,
      )
    } else {
      console.log(`${spec.label.padEnd(20)} SKIPPED (no valid mass/case)`)
      check(`${spec.label} produced cases`, false, 'no case ran')
    }
    return
  }
  console.log(
    `${spec.label.padEnd(20)} ${String(run.tris).padStart(6)} tris  ${String(run.cases).padStart(4)} cases  ` +
      `worst draft ${run.worstDraft.toExponential(1).padStart(9)}  worst lcb ${run.worstLcb.toExponential(1).padStart(9)}  ` +
      `prod-vs-mirror ${run.worstProdDraft.toExponential(1)} / ${run.worstProdLcb.toExponential(1)}`,
  )
}

/** The machine-readable line every child writes last, before exiting. */
const TALLY_PREFIX = '__TALLY__ '

interface Tally {
  checks: number
  failures: number
  cases: number
  hulls: HullRun[]
}

// --- child mode: one shard of the case matrix ------------------------------
//
// The parent below spawns this same file with KAYAK_TRIM_SHARD="<i>/<n>".
// A child runs its slice, prints its own FAIL lines, and reports the tally
// on stdout as one line the parent parses back.

const shardEnv = process.env.KAYAK_TRIM_SHARD
if (shardEnv) {
  const [shardRaw, countRaw] = shardEnv.split('/')
  const shard = Number(shardRaw)
  const shardCount = Number(countRaw)
  const hulls = HULLS.map((spec) => runHullCases(spec, shard, shardCount))
  const tally: Tally = {
    checks,
    failures,
    cases: hulls.reduce((sum, h) => sum + h.cases, 0),
    hulls,
  }
  // Exit only once the tally has been flushed: exiting immediately after
  // write() can truncate the line, and the parent reads a truncated tally
  // as a dead shard. A non-zero exit here is only a hint for whoever reads
  // the log; the parent re-derives the verdict from the tally.
  const code = failures > 0 ? 1 : 0
  process.stdout.write(`${TALLY_PREFIX}${JSON.stringify(tally)}\n`, () => process.exit(code))
}

// --- parent mode: shard the case matrix across worker processes ------------

// Shard only into cores the 12-worker suite runner leaves idle: with 30
// suites the runner keeps 12 (or all of `availableParallelism()`) busy, so
// its spare cores are what a shard child can actually use. On a 16-core box
// that is 4 spare cores -> 3 shards; on CI's 4 cores it is none -> 1 (the
// serial path), where sharding would only split the same cores into more
// processes and re-load the hull per child. Every child re-loads and
// re-decimates the hulls, so past 3 the extra children only add prep.
// KAYAK_SHARD_COUNT overrides.
const RUNNER_WORKER_CAP = 12
const SHARD_COUNT = Number(
  process.env.KAYAK_SHARD_COUNT ??
    Math.max(1, Math.min(3, availableParallelism() - RUNNER_WORKER_CAP)),
)
const selfPath = fileURLToPath(new URL(import.meta.url))

/**
 * Run one shard child and return its tally, or null if it died before
 * reporting. Output is streamed through, so a child's FAIL lines appear in
 * this process's log exactly as the serial version printed them.
 */
function spawnShard(shard: number, shardCount: number): Promise<Tally | null> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', selfPath], {
      cwd: process.cwd(),
      env: { ...process.env, KAYAK_TRIM_SHARD: `${shard}/${shardCount}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let tally: Tally | null = null
    let pending = ''
    const onData = (chunk: Buffer) => {
      pending += chunk.toString()
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith(TALLY_PREFIX)) {
          tally = JSON.parse(line.slice(TALLY_PREFIX.length)) as Tally
        } else {
          console.log(line)
        }
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', () => {
      if (pending.length > 0 && !pending.startsWith(TALLY_PREFIX)) console.log(pending)
      resolve(tally)
    })
  })
}

/** Merge the shards' per-hull runs back into one run per hull. */
function mergeHullRuns(runs: HullRun[]): HullRun {
  const merged: HullRun = { ...runs[0] }
  for (const run of runs.slice(1)) {
    merged.cases += run.cases
    merged.worstDraft = Math.max(merged.worstDraft, run.worstDraft)
    merged.worstLcb = Math.max(merged.worstLcb, run.worstLcb)
    merged.worstProdDraft = Math.max(merged.worstProdDraft, run.worstProdDraft)
    merged.worstProdLcb = Math.max(merged.worstProdLcb, run.worstProdLcb)
  }
  return merged
}

function finish(tallies: Tally[], deadShards: number[]): void {
  let childChecks = 0
  let childFailures = 0
  const perHull: HullRun[][] = HULLS.map(() => [])
  for (const tally of tallies) {
    childChecks += tally.checks
    childFailures += tally.failures
    tally.hulls.forEach((run, i) => {
      perHull[i]?.push(run)
    })
  }
  HULLS.forEach((spec, i) => {
    const runs = perHull[i]
    if (runs === undefined || runs.length === 0) return
    const first = runs[0]
    if (first.status !== 'ok') return
    const merged = mergeHullRuns(runs)
    totalCases += merged.cases
    reportHull(spec, merged)
  })

  if (deadShards.length > 0) {
    check(
      'every shard reported its tally',
      false,
      `shard(s) died without reporting: ${deadShards.join(', ')}`,
    )
  }

  // Every allocated case must have been run by exactly one shard: a hole
  // means the partition dropped a case - and a dropped case prints no FAIL,
  // so without this the suite would pass with fewer cases and fewer checks -
  // while a duplicate means two children ran the same one. The tallies see
  // both directly. The serial path reports no tallies, so it never runs.
  if (tallies.length > 0) {
    const allocatedPerHull: number[][] = HULLS.map(() => [])
    for (const tally of tallies) {
      tally.hulls.forEach((run, i) => {
        allocatedPerHull[i]?.push(...run.allocated)
      })
    }
    const misSharded: string[] = []
    HULLS.forEach((spec, i) => {
      const ran = allocatedPerHull[i].slice().sort((a, b) => a - b)
      if (!ran.every((index, order) => index === order)) misSharded.push(spec.label)
    })
    if (misSharded.length > 0) {
      childFailures++
      console.log(`  case ran twice or never: ${misSharded.join(', ')}`)
    }
  }

  // Every required hull must have actually contributed cases, otherwise the
  // test can pass while verifying nothing. Optional local hulls (see
  // KAYAK_LOCAL_HULL_DIR) are skipped without failing when the file is absent
  // - e.g. on CI - but a hull that IS on disk still must produce cases, so its
  // failure is caught above even when optional. Open sections are excluded
  // deliberately - they enclose no volume and cannot float.
  console.log()
  check(
    'every required hull produced cases',
    skipped.length === 0,
    `skipped: ${skipped.join(', ')}`,
  )

  const totalChecks = checks + childChecks
  const totalFailures = failures + childFailures
  console.log(`\n${totalChecks} checks, ${totalFailures} failed, ${totalCases} cases`)
  if (skipped.length) console.log(`skipped hulls: ${skipped.join(', ')}`)

  if (totalFailures > 0) {
    console.log('\nFAIL: the cheap trim search does not reproduce the full solve.')
    process.exit(1)
  }
  if (totalCases === 0) {
    console.log('\nFAIL: no cases ran — the test verified nothing.')
    process.exit(1)
  }
  console.log(
    '\nPASS: search half is bit-identical to the full solve, and to production, on every case.',
  )
}

/** The serial path: one process, the whole matrix. Also the fallback. */
function runSerial(): void {
  for (const spec of HULLS) {
    const run = runHullCases(spec, null, 1)
    if (run.status === 'ok') {
      reportHull(spec, run)
      continue
    }
    if (run.status === 'missing') {
      console.log(
        `${spec.label.padEnd(20)} SKIPPED (not found${spec.optional ? ', optional local hull — fine on CI' : ''})`,
      )
      if (!spec.optional) skipped.push(spec.label)
    } else {
      // Present on disk but unreadable, too large, or not an STL. Fails even
      // for optional hulls - corruption is not absence.
      console.log(`${spec.label.padEnd(20)} PRESENT BUT UNREADABLE`)
      check(`${spec.label} readable as an STL`, false, 'file exists but could not be loaded')
    }
  }
  finish([], [])
}

async function main(): Promise<void> {
  if (SHARD_COUNT <= 1) {
    runSerial()
    return
  }

  // The parent needs each hull's load status for the skip/unreadable lines
  // and the required-hull guard. Loading is cheap (~100 ms); the decimation
  // and the cases run in the children.
  for (const spec of HULLS) {
    const resolved = resolveHull(spec)
    if ('positions' in resolved) continue
    if ('missing' in resolved) {
      console.log(
        `${spec.label.padEnd(20)} SKIPPED (not found${spec.optional ? ', optional local hull — fine on CI' : ''})`,
      )
      if (!spec.optional) skipped.push(spec.label)
    } else {
      console.log(`${spec.label.padEnd(20)} PRESENT BUT UNREADABLE`)
      check(`${spec.label} readable as an STL`, false, 'file exists but could not be loaded')
    }
  }

  const results = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, i) => spawnShard(i, SHARD_COUNT)),
  )
  const tallies: Tally[] = []
  const deadShards: number[] = []
  results.forEach((tally, i) => {
    if (tally) tallies.push(tally)
    else deadShards.push(i)
  })
  finish(tallies, deadShards)
}

void main()
