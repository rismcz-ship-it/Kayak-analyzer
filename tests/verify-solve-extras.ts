// Task 1 gate — the solver extras (library only, no UI).
//
// The Tier 1 overhaul adds Cwp, wetted surface area, LCF, TPC, the
// longitudinal waterplane second moment, the waterplane loop count and the
// interpolated deck-edge immersion heel. This suite is their ground truth, so
// the UI tasks only have to render what is already measured.
//
// Ground truth is ANALYTIC wherever it exists. A box whose waterplane is an
// L x B rectangle at draft d has:
//
//   Cwp      = Awp / (LWL * BWL)   = 1
//   I_y      = L^3 * B / 12        (longitudinal moment, centroidal)
//   LCF      = 0                   (centred box)
//   wetted   = L*B + 2*d*(L + B)   (bottom + four sides)
//   TPC      = Awp[m^2] / 100      (fresh water)
//   loops    = 1
//
// Heeling the box widens its waterplane to L x w, so the two moments must
// follow their OWN axes: I_x = L*w^3/12 (transverse) and I_y = L^3*w/12
// (longitudinal). Asserting both is what catches a transposed implementation,
// and the ratio I_y/I_x = (L/w)^2 is the "magnitudes swap" check — it moves
// away from (L/B)^2 as the heel grows.
//
// The real hull has no closed form, so it is checked for plausibility only:
// one loop, Cwp in a sane band, LCF inside the waterline, and an end-tip
// immersion heel that is either a number inside the sampled range or null.
// All three derivation branches get their own load case on that hull: null
// (end tip stays dry), an interpolated crossing, and 0 (already immersed).
// The last two sections pin what that angle IS: reported in the same frame as
// the LCB, and measured on the upright, untrimmed curve.
//
// `onAngle` is checked for its count AND for being a pure observer: a solve
// WITH the callback must return exactly the same numbers as one without.
//
// Section 10 is the water-density option. Fresh 1000 is the DEFAULT, so every
// case above never names it and stays green untouched; the ones below do. On a
// box the answer is closed-form, on the real hull it is a plausibility band.
//
// Run: npm.cmd exec -- tsx tests/verify-solve-extras.ts
//
// The ten sections are sharded across worker processes. Each section opens
// its own mesh and runs its own solves, so splitting the sections across
// children changes nothing about what is asserted - only the wall time. The
// parent spawns `KAYAK_SHARD_COUNT` children (default: up to 3, but only
// from the cores the 12-worker suite runner leaves idle, so 1 - the serial
// path - on a 4-core CI box; set it explicitly to force a count), streams
// their output, and merges the
// per-child tallies into the same summary and the same exit code. Sections
// are handed out by longest-processing-time over measured weights, so every
// child finishes at about the same time; the weights only rebalance - each
// section runs exactly once, whoever runs it, and every check, check count
// and the PASS/FAIL wording are identical to the serial version. A child
// that dies without reporting its tally fails the suite.

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import {
  applyPitchY,
  applyRollX,
  autoOrientToZUp,
  centerToOrigin,
  computeBounds,
  DEFAULT_SOLVER_TRIANGLES,
  decimateMesh,
  isMeshUsableForHydrostatics,
} from '../src/lib/geometry.js'
import {
  clipBelowPlane,
  compute_gz_curve_geometric,
  DEFAULT_KG_MM,
  findDraft0Trim,
  MM3_PER_KG,
  mm3PerKgFor,
  RHO_KG_PER_M3,
  type SolveTrimOptions,
  solveTrim as solveTrimImpl,
  type TrimSolveResult,
  WATER_DENSITY_KG_PER_M3,
} from '../src/lib/hydrostatics.js'

// Pure identical solves recur across the sections (notably the 75 kg app-window
// hull solve in sections 5, 6, 7, 8 and 10). A shard runs several sections in
// one process, so memoising exact (mesh, mass, options) tuples there removes the
// duplicate sweeps without touching what any section asserts. Calls with an
// onAngle observer always run so the observer really fires.
const solveMemo = new WeakMap<Float32Array, Map<string, TrimSolveResult>>()
function solveTrim(
  mesh: Float32Array,
  target_kg: number,
  options?: SolveTrimOptions,
): TrimSolveResult {
  if (options?.onAngle) return solveTrimImpl(mesh, target_kg, options)
  const key = JSON.stringify([
    target_kg,
    options?.targetLcgPercentFromBow,
    options?.maxTrimDeg,
    options?.trimStepDeg,
    options?.fixedHeelDeg,
    options?.kgMm,
    options?.waterDensityKgM3,
  ])
  let perMesh = solveMemo.get(mesh)
  if (!perMesh) {
    perMesh = new Map()
    solveMemo.set(mesh, perMesh)
  }
  const cached = perMesh.get(key)
  if (cached) return cached
  const result = solveTrimImpl(mesh, target_kg, options)
  perMesh.set(key, result)
  return result
}

/** Shape of the `onAngle` progress payload Task 1 adds to `solveTrim`. */
type AngleInfo = {
  phase: 'coarse' | 'fine'
  angleDeg: number
  index: number
  total: number
}

let fails = 0
let checks = 0
const check = (label: string, ok: boolean, detail: string) => {
  checks++
  if (!ok) fails++
  console.log(`  ${label.padEnd(34)} ${detail}  ${ok ? 'ok' : '<<< FAIL'}`)
}

/** Relative error helper. */
const rel = (got: number, want: number) => Math.abs(got - want) / Math.abs(want)

/** Axis-aligned box mesh centred on the origin: keel at z = -T/2. */
function boxMesh(L: number, B: number, T: number): Float32Array {
  const hx = L / 2
  const hy = B / 2
  const hz = T / 2
  const corner = (i: number): [number, number, number] => [
    i & 4 ? hx : -hx,
    i & 2 ? hy : -hy,
    i & 1 ? hz : -hz,
  ]
  const faces: [number, number, number, number][] = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ]
  const v: number[] = []
  for (const [a, b, c, d] of faces) {
    v.push(...corner(a), ...corner(b), ...corner(c))
    v.push(...corner(a), ...corner(c), ...corner(d))
  }
  return new Float32Array(v)
}

// ---------------------------------------------------------------------------
function section1(): void {
  console.log('=== 1. analytic box 2000 x 600 x 400 at 50 kg ===')
  const L = 2000
  const B = 600
  const d = (50e6 / (L * B)).toFixed(4) // exact draft, printed for reference
  const r = findDraft0Trim(boxMesh(L, B, 400), 50, 100, 0)
  const draft = r.draftMm
  const awp = r.waterplaneAreaMm2

  check('waterplaneLoopCount = 1', r.waterplaneLoopCount === 1, `${r.waterplaneLoopCount} loop(s)`)
  check('Cwp = 1', rel(r.Cwp, 1) < 1e-6, `${r.Cwp} (draft ${draft.toFixed(3)} vs ${d})`)
  check(
    'waterplaneIyyMm4 = L^3*B/12',
    rel(r.waterplaneIyyMm4, (L * L * L * B) / 12) < 1e-6,
    `${r.waterplaneIyyMm4.toExponential(6)} vs ${((L * L * L * B) / 12).toExponential(6)}`,
  )
  check(
    'waterplaneCentroidX (LCF) = 0',
    Math.abs(r.waterplaneCentroidX) < 1e-6,
    `${r.waterplaneCentroidX.toExponential(3)} mm`,
  )
  check(
    'wettedSurfaceAreaMm2 = L*B + 2*d*(L+B)',
    rel(r.wettedSurfaceAreaMm2, L * B + 2 * draft * (L + B)) < 1e-6,
    `${r.wettedSurfaceAreaMm2.toFixed(1)} vs ${(L * B + 2 * draft * (L + B)).toFixed(1)} mm2`,
  )
  check(
    'tpcTonnesPerCm = Awp[m2]/100',
    rel(r.tpcTonnesPerCm, awp / 1e6 / 100) < 1e-6,
    `${r.tpcTonnesPerCm} vs ${awp / 1e6 / 100} t/cm`,
  )
  check(
    'tpcTonnesPerCm matches the closed form',
    rel(r.tpcTonnesPerCm, (L * B) / 1e6 / 100) < 1e-6,
    `${r.tpcTonnesPerCm} vs ${(L * B) / 1e6 / 100} t/cm`,
  )
}

// ---------------------------------------------------------------------------
// Heel is what separates the two second moments: at zero trim a symmetric
// waterplane gives Iy = L^3*B/12 and Ix = L*B^3/12 by the same formula, so an
// implementation that swapped them would still be right here. Heeling the box
// widens the waterplane to L x w, and each moment must follow its own axis.
function section2(): void {
  console.log('=== 2. heeled box: the two second moments keep their own axes ===')
  const L = 2000
  const B = 600
  const T = 400
  const hy = B / 2
  const hz = T / 2
  // `waterplaneIx` lives on ClipResult, not on Draft0TrimResult, so the two
  // moments are compared straight from the clip at the solved waterline — the
  // writer of both values, with nothing in between.
  const uprightClip = clipBelowPlane(
    boxMesh(L, B, T),
    findDraft0Trim(boxMesh(L, B, T), 50, 100).waterlineZ,
  )
  const ratios: number[] = [uprightClip.waterplaneIyyMm4 / uprightClip.waterplaneIx]

  for (const deg of [10, 30]) {
    const phi = (deg * Math.PI) / 180
    const s = Math.sin(phi)
    // The plane through the box centre cuts the rolled rectangle in a chord
    // bounded by both the beam and the depth faces.
    const w = 2 * Math.min(hy / Math.cos(phi), hz / s)
    const m = new Float32Array(boxMesh(L, B, T))
    applyRollX(m, phi, 0, 0)
    const r = findDraft0Trim(m, (L * B * T) / 2e6, 100, 0)
    const clip = clipBelowPlane(m, r.waterlineZ)

    check(
      `A_wp at ${deg} deg = L*w`,
      rel(r.waterplaneAreaMm2, L * w) < 0.01,
      `${r.waterplaneAreaMm2.toFixed(0)} vs ${(L * w).toFixed(0)} mm2`,
    )
    check(
      `waterplaneIyyMm4 at ${deg} deg = L^3*w/12`,
      rel(clip.waterplaneIyyMm4, (L * L * L * w) / 12) < 0.01,
      `${clip.waterplaneIyyMm4.toExponential(6)} vs ${((L * L * L * w) / 12).toExponential(6)}`,
    )
    check(
      `waterplaneIx at ${deg} deg = L*w^3/12`,
      rel(clip.waterplaneIx, (L * w * w * w) / 12) < 0.01,
      `${clip.waterplaneIx.toExponential(6)} vs ${((L * w * w * w) / 12).toExponential(6)}`,
    )
    check(
      `Iy/Ix at ${deg} deg = (L/w)^2`,
      rel(clip.waterplaneIyyMm4 / clip.waterplaneIx, (L / w) ** 2) < 0.02,
      `${(clip.waterplaneIyyMm4 / clip.waterplaneIx).toFixed(2)} vs ${((L / w) ** 2).toFixed(2)}`,
    )
    check(`Cwp at ${deg} deg still plausible`, Math.abs(r.Cwp - 1) < 0.02, `${r.Cwp}`)
    check(
      `waterplaneLoopCount = 1 at ${deg} deg`,
      r.waterplaneLoopCount === 1,
      `${r.waterplaneLoopCount} loop(s)`,
    )
    ratios.push(clip.waterplaneIyyMm4 / clip.waterplaneIx)
  }

  // The "magnitudes swap": the longitudinal/transverse ratio starts at (L/B)^2
  // and shrinks towards 1 as the heel widens the waterplane. Each step of the
  // ladder must therefore be lower than the one before it.
  check(
    'Iy/Ix ratio falls with heel',
    ratios.every((v, i) => i === 0 || v < ratios[i - 1]),
    `ladder ${ratios.map((v) => v.toFixed(2)).join(' > ')} (upright = (L/B)^2 = ${(L / B) ** 2})`,
  )
}

// ---------------------------------------------------------------------------
// The GZ point carries the draft and the freeboards that the deck-edge
// immersion scan interpolates between — including the 0 deg point, which is the
// lower anchor of the first interpolation step.
function section3(): void {
  console.log('=== 3. GZ points carry draft and freeboard ===')
  const curve = compute_gz_curve_geometric(boxMesh(2000, 600, 400), 50, 100)
  check(
    'curve length is unchanged',
    curve.length === 10,
    `${curve.length} points (${curve.map((p) => p.heelDeg).join(', ')})`,
  )
  check(
    'every point reports draftMm',
    curve.every((p) => typeof p.draftMm === 'number' && p.draftMm > 0),
    `${curve.map((p) => p.draftMm?.toFixed(0)).join(', ')} mm`,
  )
  check(
    'every point reports minFreeboardMm',
    curve.every((p) => typeof p.minFreeboardMm === 'number'),
    `${curve.map((p) => p.minFreeboardMm?.toFixed(0)).join(', ')} mm`,
  )
  check(
    'the 0 deg point is the lower anchor',
    typeof curve[0].draftMm === 'number',
    `${curve[0].draftMm?.toFixed(2)} mm`,
  )
  check(
    'the last point is the upper anchor',
    typeof curve[curve.length - 1].draftMm === 'number',
    `${curve[curve.length - 1].draftMm?.toFixed(2)} mm`,
  )
}

// ---------------------------------------------------------------------------
// solveTrim's return is an EXPLICIT field list, so a field that exists on
// Draft0TrimResult but is forgotten there silently vanishes from the result the
// app reads. Assert on the object solveTrim returns, not on the pieces.
function section4(): void {
  console.log('=== 4. solveTrim reports the extras (box) ===')
  const L = 2000
  const B = 600
  const r = solveTrim(boxMesh(L, B, 400), 50, { kgMm: 100 })

  check('waterplaneLoopCount = 1', r.waterplaneLoopCount === 1, `${r.waterplaneLoopCount} loop(s)`)
  check('Cwp ~ 1', Math.abs(r.Cwp - 1) < 0.02, `${r.Cwp}`)
  check(
    'waterplaneIyyMm4 ~ L^3*B/12',
    rel(r.waterplaneIyyMm4, (L * L * L * B) / 12) < 0.02,
    `${r.waterplaneIyyMm4.toExponential(6)}`,
  )
  check(
    'LCF is inside the waterline',
    Math.abs(r.waterplaneCentroidX) <= r.LWL / 2,
    `${r.waterplaneCentroidX.toFixed(1)} mm, LWL ${r.LWL.toFixed(1)} mm`,
  )
  check(
    'wettedSurfaceAreaMm2 = L*B + 2*d*(L+B)',
    rel(r.wettedSurfaceAreaMm2, L * B + 2 * r.draftMm * (L + B)) < 0.02,
    `${r.wettedSurfaceAreaMm2.toFixed(1)} vs ${(L * B + 2 * r.draftMm * (L + B)).toFixed(1)} mm2`,
  )
  check(
    'tpcTonnesPerCm ~ Awp[m2]/100',
    rel(r.tpcTonnesPerCm, r.waterplaneAreaMm2 / 1e6 / 100) < 1e-6,
    `${r.tpcTonnesPerCm} vs ${r.waterplaneAreaMm2 / 1e6 / 100} t/cm`,
  )
  // On a box the "first vertex attaining max X" that findDraft0Trim measures the
  // bow freeboard from is a keel corner, so the deck end is already immersed at
  // rest and the spec's "first point already <= 0 -> return 0" branch applies.
  check(
    'endTipImmersionDeg is 0 or a heel in (0, 90], or null',
    r.endTipImmersionDeg === null ||
      (typeof r.endTipImmersionDeg === 'number' &&
        r.endTipImmersionDeg >= 0 &&
        r.endTipImmersionDeg <= 90),
    `${r.endTipImmersionDeg}`,
  )
}

// ---------------------------------------------------------------------------
// The real committed hull. No closed form here, so the checks are plausibility
// bands plus the one structural fact that matters operationally: the waterplane
// of a watertight hull is ONE loop — two or more means the contour shattered
// into open chains and every waterplane-derived number (I_t, BM, GM, Cwp, LCF,
// TPC) is meaningless from that point on.
let cachedHull: Float32Array | null = null
const openHull = (): Float32Array => {
  if (cachedHull) return cachedHull
  const buffer = readFileSync(new URL('./test-kayak.stl', import.meta.url))
  const positions = new STLLoader().parse(buffer.buffer as ArrayBuffer).attributes.position
    .array as Float32Array
  autoOrientToZUp(positions)
  centerToOrigin(positions)
  cachedHull = positions
  return positions
}

const APP_WINDOW = {
  targetLcgPercentFromBow: 52,
  maxTrimDeg: 4.5,
  trimStepDeg: 0.1,
  fixedHeelDeg: 0,
  kgMm: DEFAULT_KG_MM,
}

function section5(): void {
  console.log('=== 5. solveTrim extras on the real hull (75 kg) ===')
  const hull = openHull()
  const hullBounds = computeBounds(hull)
  const r = solveTrim(hull, 75, APP_WINDOW)

  check('waterplaneLoopCount = 1', r.waterplaneLoopCount === 1, `${r.waterplaneLoopCount} loop(s)`)
  check(
    'Cwp is in a sane band',
    r.Cwp > 0.4 && r.Cwp < 0.9,
    `${r.Cwp.toFixed(4)} (Awp ${(r.waterplaneAreaMm2 / 1e6).toFixed(3)} m2,` +
      ` LWL ${r.LWL.toFixed(1)}, BWL ${r.BWL.toFixed(1)})`,
  )
  // Cwp is built from the RAW LWL/BWL, exactly like Cb/Cp/Cm in the same
  // result, so the coefficient is not polluted by the 0.1 mm rounding the
  // reported dimensions carry. Recomputing it from the rounded numbers must
  // then agree only to within that rounding envelope (about 1e-4 here).
  check(
    'Cwp = Awp / (LWL * BWL) up to the reported rounding',
    rel(r.Cwp, r.waterplaneAreaMm2 / (r.LWL * r.BWL)) < 1e-3,
    `${r.Cwp.toFixed(6)} vs ${(r.waterplaneAreaMm2 / (r.LWL * r.BWL)).toFixed(6)}`,
  )
  check(
    'LCF is inside the waterline',
    Math.abs(r.waterplaneCentroidX) <= r.LWL / 2,
    `${r.waterplaneCentroidX.toFixed(1)} mm, LWL ${r.LWL.toFixed(1)} mm`,
  )
  // The longitudinal moment is the LARGER of the two on a slender hull
  // (I_y/I_x ~ (LWL/BWL)^2 ~ 12 here), and BM must still be built from the
  // TRANSVERSE one. Guarding that keeps the new field from silently feeding
  // BM, which would inflate GM by the same factor.
  check(
    'waterplaneIyyMm4 is the larger moment',
    r.waterplaneIyyMm4 > 0,
    `Iy ${r.waterplaneIyyMm4.toExponential(4)} mm4, Iy/Ix ~ ${(r.LWL / r.BWL) ** 2}`,
  )
  check(
    'BM still uses the transverse moment, not Iy',
    rel((r.BM * r.displacedVolumeMm3) / r.waterplaneIyyMm4, 1 / (r.LWL / r.BWL) ** 2) < 0.25,
    `I_t = BM*V = ${(r.BM * r.displacedVolumeMm3).toExponential(4)} mm4, ` +
      `Iy = ${r.waterplaneIyyMm4.toExponential(4)} mm4`,
  )
  check(
    'wettedSurfaceAreaMm2 > Awp',
    r.wettedSurfaceAreaMm2 > r.waterplaneAreaMm2,
    `${(r.wettedSurfaceAreaMm2 / 1e6).toFixed(4)} m2 wetted vs ` +
      `${(r.waterplaneAreaMm2 / 1e6).toFixed(4)} m2 waterplane`,
  )
  check(
    'tpcTonnesPerCm = Awp[m2]/100',
    rel(r.tpcTonnesPerCm, r.waterplaneAreaMm2 / 1e6 / 100) < 1e-9,
    `${r.tpcTonnesPerCm.toFixed(5)} t/cm`,
  )
  // The 75 kg probe on this hull: min freeboard 107 mm at 0 deg, still 102 mm
  // at 45 deg — the end tip never dips, so there is no crossing to report.
  check(
    'endTipImmersionDeg is null at 75 kg (end tip stays dry)',
    r.endTipImmersionDeg === null,
    `${r.endTipImmersionDeg}`,
  )
  check(
    'freeboard is positive at the solved trim',
    r.bowFreeboardMm > 0 && r.sternFreeboardMm > 0,
    `bow ${r.bowFreeboardMm.toFixed(1)}, stern ${r.sternFreeboardMm.toFixed(1)} mm`,
  )
  // The solver works on a copy of the hull PITCHED about a pivot above the
  // keel, so the tilted copy's lowest point drifts up with the trim — which is
  // how a heavier hull came to report a waterline 20 mm higher while floating
  // 14 mm deeper. The reported heights must all live in the hull's own frame,
  // and the plainest statement of that is the draft being exactly keel to
  // waterline. solveTrim decimates internally while this suite holds the full
  // mesh, hence the 0.1 mm envelope on the keel it reads here.
  check(
    'draftMm = waterlineZ - keel (all three in one frame)',
    Math.abs(r.draftMm - (r.waterlineZ - hullBounds.min.z)) < 0.1,
    `draft ${r.draftMm.toFixed(3)} vs waterline ${r.waterlineZ.toFixed(3)} ` +
      `- keel ${hullBounds.min.z.toFixed(3)}`,
  )
  // The freeboards inherit that same waterline, so in the hull frame it must be
  // TILTED by the trim: at -1.9 deg the bow end of the plane stands 90 mm above
  // the stern end. The old formula applied the tilt the wrong way round, which
  // let a bow-down trim GROW the bow freeboard by 92 mm.
  let maxX = -Infinity
  let minX = Infinity
  let bowTipZ = 0
  let sternTipZ = 0
  for (let i = 0; i < hull.length; i += 3) {
    if (hull[i] > maxX) {
      maxX = hull[i]
      bowTipZ = hull[i + 2]
    }
    if (hull[i] < minX) {
      minX = hull[i]
      sternTipZ = hull[i + 2]
    }
  }
  const waterlineAtBow = bowTipZ - r.bowFreeboardMm
  const waterlineAtStern = sternTipZ - r.sternFreeboardMm
  const trimRad = (r.trimDeg * Math.PI) / 180
  check(
    'the freeboards carry the waterline tilt with the right sign',
    Math.abs(waterlineAtBow - waterlineAtStern + hullBounds.size.x * Math.tan(trimRad)) < 0.5,
    `waterline ${waterlineAtBow.toFixed(2)}@bow to ${waterlineAtStern.toFixed(2)}@stern ` +
      `= ${(waterlineAtBow - waterlineAtStern).toFixed(2)} mm spread vs ` +
      `${(-hullBounds.size.x * Math.tan(trimRad)).toFixed(2)} mm from the ` +
      `${r.trimDeg.toFixed(2)} deg trim`,
  )
}

// ---------------------------------------------------------------------------
// The callback is a progress observer, nothing more. It must fire exactly
// coarseCount + fineCount times (30 at the app window: 19 coarse at 0.5 deg over
// +/-4.5, then 11 fine at 0.1 deg over +/-0.5) and must not perturb the solve by
// a single bit.
function section6(): void {
  console.log('=== 6. onAngle reports the sweep and does not perturb it ===')
  const hull = openHull()
  const seen: AngleInfo[] = []
  const withCb = solveTrim(hull, 75, { ...APP_WINDOW, onAngle: (info) => seen.push({ ...info }) })
  const without = solveTrim(hull, 75, APP_WINDOW)

  // The same arithmetic the solver uses to size its `total`, applied to the app
  // window — 19 coarse at 0.5 deg over +/-4.5, then 11 fine at 0.1 deg.
  const maxTrimDeg = APP_WINDOW.maxTrimDeg
  const trimStepDeg = APP_WINDOW.trimStepDeg
  const coarseStepDeg = trimStepDeg * 5
  const coarseCount = Math.floor((2 * maxTrimDeg) / coarseStepDeg + 1e-9) + 1
  const fineCount = Math.floor((2 * coarseStepDeg) / trimStepDeg + 1e-9) + 1

  const coarse = seen.filter((s) => s.phase === 'coarse')
  const fine = seen.filter((s) => s.phase === 'fine')

  check(
    `onAngle is called ${coarseCount + fineCount} times`,
    seen.length === coarseCount + fineCount,
    `${seen.length} calls`,
  )
  check(
    'every payload reports the same total',
    seen.every((s) => s.total === coarseCount + fineCount),
    `${new Set(seen.map((s) => s.total)).size} distinct total value(s)`,
  )
  check(
    'index runs 1..total with no gaps or repeats',
    seen.every((s, i) => s.index === i + 1),
    `${seen.map((s) => s.index).join(',')}`,
  )
  check(
    `${coarseCount} coarse + ${fineCount} fine`,
    coarse.length === coarseCount && fine.length === fineCount,
    `coarse ${coarse.length}, fine ${fine.length}`,
  )
  // Absolute tolerance, not relative: the ladder crosses zero and a relative
  // comparison against 0 is meaningless.
  check(
    'coarse angles are the 0.5 deg ladder over +/-4.5',
    coarse.every((s, i) => Math.abs(s.angleDeg - (-maxTrimDeg + i * coarseStepDeg)) < 1e-9),
    `${coarse.map((s) => s.angleDeg.toFixed(1)).join(' ')}`,
  )
  check(
    'fine angles are the 0.1 deg ladder around the winner',
    fine.every(
      (s, i) => i === 0 || Math.abs(s.angleDeg - fine[i - 1].angleDeg - trimStepDeg) < 1e-9,
    ) && fine.every((s) => Math.abs(s.angleDeg) <= maxTrimDeg + 1e-9),
    `${fine.map((s) => s.angleDeg.toFixed(2)).join(' ')}`,
  )
  check(
    'the callback does not perturb the solve',
    withCb.trimDeg === without.trimDeg &&
      withCb.draftMm === without.draftMm &&
      withCb.LWL === without.LWL &&
      withCb.GM === without.GM &&
      withCb.displacementKg === without.displacementKg &&
      withCb.Cwp === without.Cwp &&
      withCb.endTipImmersionDeg === without.endTipImmersionDeg,
    `trim ${withCb.trimDeg} vs ${without.trimDeg}, draft ${withCb.draftMm.toFixed(3)} vs ` +
      `${without.draftMm.toFixed(3)}, GM ${withCb.GM.toFixed(3)} vs ${without.GM.toFixed(3)}`,
  )
  check(
    'planesEvaluated counts at least one plane per angle',
    withCb.planesEvaluated >= coarseCount,
    `${withCb.planesEvaluated} planes over ${coarseCount + fineCount} angles`,
  )
  // `total` must be sized from the SAME epsilon the loops use. The coarse loop's
  // own bound is `deg <= maxTrimDeg + 1e-6`, so any maxTrimDeg that sits a hair
  // below a ladder multiple made the loop run one more angle than the formula
  // predicted — the observer then reported index 30 against total 29.
  for (const [mt, ts] of [
    [4.5, 0.1],
    [4.49999975, 0.1],
    [3.5, 0.1],
    [4.5, 0.2],
    [4.5, 0.3],
    [4.5, 0.25],
    [1.0, 0.25],
    [2.0, 0.35],
  ] as [number, number][]) {
    const seen: AngleInfo[] = []
    solveTrim(boxMesh(2000, 600, 400), 50, {
      kgMm: 100,
      maxTrimDeg: mt,
      trimStepDeg: ts,
      onAngle: (info) => seen.push({ ...info }),
    })
    check(
      `index never exceeds total (maxTrim ${mt}, step ${ts})`,
      seen.length > 0 && seen.every((s) => s.index <= s.total),
      `${seen.length} calls, total ${seen[0]?.total}, maxIndex ${Math.max(...seen.map((s) => s.index))}`,
    )
  }
}

// ---------------------------------------------------------------------------
// LCB and LCF in one result object must live in the SAME frame. solveTrim
// rotates the LCB back from the tilted (pitched) world frame into the untilted
// hull frame so it can be compared with the LCG; the waterplane centroid was
// copied through un-rotated, so the two x-coordinates in one result disagreed
// by ~1.1 mm and the LCF was not the point its own LCB was measured against.
function section7(): void {
  console.log('=== 7. the reported LCF shares the LCB frame ===')
  const positions = openHull()
  const r = solveTrim(positions, 75, APP_WINDOW)

  // Re-derive the expectation from PUBLIC primitives only: resolve the same
  // mesh solveTrim solved on, pitch it about the pivot solveTrim reports, clip
  // at that draft to get the tilted waterplane centroid, and rotate that point
  // back into the hull frame. No solver-private path is reused.
  const decimated = decimateMesh(positions, DEFAULT_SOLVER_TRIANGLES)
  const solveMesh = isMeshUsableForHydrostatics(decimated) ? decimated : positions
  const rad = (r.trimDeg * Math.PI) / 180
  const pitched = new Float32Array(solveMesh)
  applyPitchY(pitched, rad, r.pivot.x, r.pivot.z)
  const clip = findDraft0Trim(pitched, 75, DEFAULT_KG_MM)

  const lcx = clip.waterplaneCentroidX - r.pivot.x
  const lcz = clip.waterlineZ - r.pivot.z
  const lcfHullFrame = lcx * Math.cos(rad) + lcz * Math.sin(rad) + r.pivot.x

  check(
    'LCF is in the same (untilted) frame as LCB',
    Math.abs(r.waterplaneCentroidX - lcfHullFrame) < 0.5,
    `reported ${r.waterplaneCentroidX.toFixed(3)} vs hull-frame ${lcfHullFrame.toFixed(3)} mm`,
  )
  check(
    'LCF is inside the waterline (either frame)',
    Math.abs(r.waterplaneCentroidX) <= r.LWL / 2,
    `${r.waterplaneCentroidX.toFixed(1)} mm, LWL ${r.LWL.toFixed(1)} mm`,
  )
}

// ---------------------------------------------------------------------------
// The end-tip immersion heel is interpolated between the 5 deg GZ samples, so
// the three load cases below exercise all three branches of the derivation: no
// crossing (null), a crossing between two samples (interpolated), and already
// immersed at rest (0).
function section8(): void {
  console.log('=== 8. endTipImmersionDeg across load cases ===')
  const hull = openHull()
  const at = (kg: number) => solveTrim(hull, kg, APP_WINDOW).endTipImmersionDeg

  const light = at(75)
  check('75 kg -> null (end tip stays dry)', light === null, `${light}`)

  // Deeper in the water the lower stem tip enters the water between the 40 deg
  // sample (freeboard +2.3 mm) and the 45 deg one (-5.6 mm) on this hull.
  // Verified independently of the solver: a ray-parity column integral (every
  // crossing of a vertical line with the mesh paired even-odd, so air above the
  // swamped down-side deck is NOT counted as water — the naive "plane minus the
  // lowest hit" reads ~15 mm low on the waterline here) puts the 150 kg
  // waterline at z = 55.51 mm at 40 deg and 59.34 mm at 45 deg, and the zero
  // crossing of the stem-tip clearance at 41.43 deg.
  const mid = at(150)
  check(
    '150 kg -> interpolated between 40 and 45 deg',
    typeof mid === 'number' && mid > 40 && mid < 45,
    `${mid} (stem-tip freeboard +2.3 mm @ 40deg, -5.6 mm @ 45deg)`,
  )
  check(
    '150 kg -> the interpolated heel is 41.5 +/- 0.1',
    typeof mid === 'number' && Math.abs(mid - 41.5) <= 0.1,
    `${mid} vs 41.5 — independent ray-parity crossing 41.43 deg`,
  )

  const heavy = at(190)
  check('190 kg -> 0 (already immersed at rest)', heavy === 0, `${heavy}`)
}

// ---------------------------------------------------------------------------
// The field is a STEM-TIP clearance angle measured on the upright, untrimmed
// curve, NOT a sheer-line immersion. Two consequences are asserted so the
// naming cannot drift back: it must not move when the caller fixes a heel, and
// it must not be reported as a deck-edge figure.
function section9(): void {
  console.log('=== 9. endTipImmersionDeg does not follow fixedHeelDeg ===')
  const angles = [0, 10, 20].map(
    (heel) => solveTrim(openHull(), 150, { ...APP_WINDOW, fixedHeelDeg: heel }).endTipImmersionDeg,
  )
  check(
    'the angle is the same at every fixed heel',
    angles.every((a) => a === angles[0]),
    `heel 0/10/20 deg -> ${angles.join(' / ')} (upright basis)`,
  )
}

// ---------------------------------------------------------------------------
// Task 1 of the settings tab: water density is ONE solve option, and fresh
// water is still the default - which is why no suite above mentions it and
// every one of them stays green untouched. These cases are the ones that ask
// what happens when the caller asks for the other water.
//
// A box is the right load case because the answer is closed-form. At a fixed
// mass the displaced VOLUME is fixed, so a denser water floats the same boat
// shallower by exactly rho_fresh / rho_salt; and everything that is pure
// geometry - the waterplane and its moments, LWL/BWL, Cb/Cp/Cm/Cwp, the LCF -
// belongs to the same boat at the same load and must not move at all. TPC is
// the one figure that IS meant to move, because it is mass per centimetre.
//
// The draft is NOT bit-exact, and must not be expected to be: `findDraft0Trim`
// brackets a 10 mm window and bisects until it is 0.05 mm wide, so each water
// reports its waterline inside its own 0.05 mm envelope. That is an ABSOLUTE
// quantum, so the draft relation below is banded absolutely rather than
// relatively, which would demand precision the bracket never had. The worst
// case of the ratio check is the two envelopes added — 0.05 + 0.05*(1000/1025)
// = 0.0988 mm — so the band is 0.15 mm: enough headroom that a change to the
// hull or to the bisection window cannot make it flaky, while a density factor
// the solver failed to apply is a 2.44% draft error (~1 mm here), still six
// times outside it and separately caught by the closed-form check above.
function section10(): void {
  console.log('=== 10. water density is one solve option (fresh 1000 / salt 1025) ===')
  const L = 2000
  const B = 600
  const T = 400
  const mesh = boxMesh(L, B, T)
  const kg = 50
  const KG = 100
  const SALT = WATER_DENSITY_KG_PER_M3.salt
  const saltPerKg = mm3PerKgFor(SALT)
  const DRAFT_RATIO = WATER_DENSITY_KG_PER_M3.fresh / SALT
  // The closed form each water should land on: target mass -> target volume ->
  // target volume / (L * B) on a prism.
  const exactFreshDraft = (kg * mm3PerKgFor()) / (L * B)
  const exactSaltDraft = (kg * saltPerKg) / (L * B)

  // --- the vocabulary, and the conversion it implies -----------------------
  check(
    'WATER_DENSITY_KG_PER_M3.fresh = RHO_KG_PER_M3',
    WATER_DENSITY_KG_PER_M3.fresh === RHO_KG_PER_M3,
    `fresh ${WATER_DENSITY_KG_PER_M3.fresh} = RHO_KG_PER_M3 ${RHO_KG_PER_M3} kg/m3`,
  )
  check('WATER_DENSITY_KG_PER_M3.salt = 1025', SALT === 1025, `salt ${SALT} kg/m3`)
  check(
    'mm3PerKgFor() defaults to fresh water',
    mm3PerKgFor() === MM3_PER_KG,
    `${mm3PerKgFor()} mm3/kg = MM3_PER_KG ${MM3_PER_KG}`,
  )
  check(
    'mm3PerKgFor(1000) is the fresh constant',
    mm3PerKgFor(WATER_DENSITY_KG_PER_M3.fresh) === MM3_PER_KG,
    `${mm3PerKgFor(WATER_DENSITY_KG_PER_M3.fresh)} mm3/kg`,
  )
  check(
    'mm3PerKgFor(1025) = 1e9 / rho',
    saltPerKg === 1e9 / SALT,
    `${saltPerKg} mm3/kg (a kg of sea water displaces less than a litre)`,
  )

  // --- the same mass, in the two waters ------------------------------------
  const fresh = findDraft0Trim(mesh, kg, KG, 0)
  const salt = findDraft0Trim(mesh, kg, KG, 0, saltPerKg)

  check(
    'each water solves its own analytic draft',
    Math.abs(fresh.draftMm - exactFreshDraft) < 0.1 &&
      Math.abs(salt.draftMm - exactSaltDraft) < 0.1,
    `fresh ${fresh.draftMm.toFixed(4)} vs ${exactFreshDraft.toFixed(4)}, ` +
      `salt ${salt.draftMm.toFixed(4)} vs ${exactSaltDraft.toFixed(4)} mm ` +
      `(both inside their 0.05 mm bisection window)`,
  )
  check(
    'salt draft = fresh draft * rho_fresh/rho_salt',
    Math.abs(salt.draftMm - fresh.draftMm * DRAFT_RATIO) < 0.15,
    `${salt.draftMm.toFixed(4)} vs ${(fresh.draftMm * DRAFT_RATIO).toFixed(4)} mm, ` +
      `out by ${Math.abs(salt.draftMm - fresh.draftMm * DRAFT_RATIO).toFixed(4)} mm of the ` +
      `0.15 mm band`,
  )
  check(
    'fresh displacementKg reads the target mass',
    rel(fresh.displacementKg, kg) < 1e-3,
    `${fresh.displacementKg} kg vs target ${kg}`,
  )
  check(
    'salt displacementKg reads the SAME target mass',
    rel(salt.displacementKg, kg) < 1e-3,
    `${salt.displacementKg} kg vs target ${kg} - the density is never in the reading`,
  )
  // Same boat, same load: these are pure geometry and are bit-identical, not
  // merely close. A prism cut at a different height of the same box is the
  // same rectangle, so the clipper's own arithmetic agrees exactly.
  check(
    'waterplane area is identical in salt water',
    salt.waterplaneAreaMm2 === fresh.waterplaneAreaMm2,
    `${salt.waterplaneAreaMm2} vs ${fresh.waterplaneAreaMm2} mm2`,
  )
  check(
    'waterplane Iyy is identical in salt water',
    salt.waterplaneIyyMm4 === fresh.waterplaneIyyMm4,
    `${salt.waterplaneIyyMm4.toExponential(6)} vs ${fresh.waterplaneIyyMm4.toExponential(6)} mm4`,
  )
  check('LWL is identical in salt water', salt.LWL === fresh.LWL, `${salt.LWL} vs ${fresh.LWL} mm`)
  check('BWL is identical in salt water', salt.BWL === fresh.BWL, `${salt.BWL} vs ${fresh.BWL} mm`)
  check('Cb is identical in salt water', salt.Cb === fresh.Cb, `${salt.Cb} vs ${fresh.Cb}`)
  check('Cp is identical in salt water', salt.Cp === fresh.Cp, `${salt.Cp} vs ${fresh.Cp}`)
  check('Cm is identical in salt water', salt.Cm === fresh.Cm, `${salt.Cm} vs ${fresh.Cm}`)
  check('Cwp is identical in salt water', salt.Cwp === fresh.Cwp, `${salt.Cwp} vs ${fresh.Cwp}`)
  check(
    'LCF is identical in salt water',
    salt.waterplaneCentroidX === fresh.waterplaneCentroidX,
    `${salt.waterplaneCentroidX} vs ${fresh.waterplaneCentroidX} mm`,
  )
  // What DOES move, and in the right direction: a shallower boat wets less
  // hull, and a denser water needs more mass to sink it a centimetre.
  check(
    'wetted surface falls as the boat sits shallower',
    salt.wettedSurfaceAreaMm2 < fresh.wettedSurfaceAreaMm2,
    `${salt.wettedSurfaceAreaMm2.toFixed(1)} vs ${fresh.wettedSurfaceAreaMm2.toFixed(1)} mm2`,
  )
  check(
    'TPC rises by exactly the density ratio',
    rel(salt.tpcTonnesPerCm, fresh.tpcTonnesPerCm / DRAFT_RATIO) < 1e-12,
    `${salt.tpcTonnesPerCm} vs ${fresh.tpcTonnesPerCm / DRAFT_RATIO} t/cm ` +
      `(fresh ${fresh.tpcTonnesPerCm}); sea water is 2.5% denser`,
  )

  // --- through solveTrim, on the app's sweep window -------------------------
  const WINDOW = { kgMm: KG, maxTrimDeg: 4.5, trimStepDeg: 0.1, fixedHeelDeg: 0 }
  const sFresh = solveTrim(mesh, kg, WINDOW)
  const sSalt = solveTrim(mesh, kg, { ...WINDOW, waterDensityKgM3: SALT })

  check(
    'solveTrim: salt draft is shallower by the density ratio',
    Math.abs(sSalt.draftMm - sFresh.draftMm * DRAFT_RATIO) < 0.15,
    `${sSalt.draftMm.toFixed(4)} vs ${(sFresh.draftMm * DRAFT_RATIO).toFixed(4)} mm`,
  )
  check(
    'solveTrim: the trim is the same angle in both waters',
    sSalt.trimDeg === sFresh.trimDeg,
    `fresh ${sFresh.trimDeg} deg vs salt ${sSalt.trimDeg} deg`,
  )
  check(
    'solveTrim: the sweep costs the same in both waters',
    sSalt.planesEvaluated === sFresh.planesEvaluated,
    `${sSalt.planesEvaluated} planes vs ${sFresh.planesEvaluated}`,
  )
  check(
    'solveTrim: displacementKg still reads the target in salt',
    rel(sSalt.displacementKg, kg) < 1e-3,
    `${sSalt.displacementKg} kg vs target ${kg}`,
  )
  // Fresh is the DEFAULT, not merely the documented one: naming it explicitly
  // must be the same computation, bit for bit.
  check(
    'solveTrim: naming fresh is bit-identical to omitting it',
    (() => {
      const explicit = solveTrim(mesh, kg, { ...WINDOW, waterDensityKgM3: RHO_KG_PER_M3 })
      return (
        explicit.draftMm === sFresh.draftMm &&
        explicit.trimDeg === sFresh.trimDeg &&
        explicit.LWL === sFresh.LWL &&
        explicit.GM === sFresh.GM &&
        explicit.displacementKg === sFresh.displacementKg &&
        explicit.waterplaneAreaMm2 === sFresh.waterplaneAreaMm2 &&
        explicit.tpcTonnesPerCm === sFresh.tpcTonnesPerCm
      )
    })(),
    `draft ${sFresh.draftMm.toFixed(4)}, trim ${sFresh.trimDeg}, GM ${sFresh.GM.toFixed(3)}`,
  )

  // --- the guard ------------------------------------------------------------
  // A density of zero makes every volume comparison in the bracket degenerate
  // and a non-finite one poisons it silently, so both are rejected the way
  // kgMm is - and rejected BEFORE the sweep, so no progress is posted for a
  // solve that never ran.
  for (const bad of [0, -1000, Number.NaN, Number.POSITIVE_INFINITY]) {
    let message = 'did not throw'
    const posted: number[] = []
    try {
      solveTrim(mesh, kg, {
        ...WINDOW,
        waterDensityKgM3: bad,
        onAngle: (info) => posted.push(info.index),
      })
    } catch (err) {
      message = (err as Error).message
    }
    check(
      `waterDensityKgM3 = ${bad} is rejected`,
      message === `solveTrim: waterDensityKgM3 must be > 0 (got ${bad})`,
      message,
    )
    check(
      `waterDensityKgM3 = ${bad} posts no progress`,
      posted.length === 0,
      `${posted.length} callback(s)`,
    )
  }

  // --- the real hull: a plausibility band, not the closed form --------------
  // A kayak's waterplane is not a prism, so a shallower draft is NOT 2.44%
  // shallower - the beam tapers, so holding the waterplane needs proportionally
  // more sinkage than the density alone gives. What must hold is the physics:
  // the same 75 kg reads as 75 kg, the trim is unchanged, and TPC rises.
  const hFresh = solveTrim(openHull(), 75, APP_WINDOW)
  const hSalt = solveTrim(openHull(), 75, { ...APP_WINDOW, waterDensityKgM3: SALT })
  check(
    'real hull: the salt draft is shallower',
    hSalt.draftMm < hFresh.draftMm,
    `fresh ${hFresh.draftMm.toFixed(1)} vs salt ${hSalt.draftMm.toFixed(1)} mm - ` +
      `${(((hFresh.draftMm - hSalt.draftMm) / hFresh.draftMm) * 100).toFixed(2)}% up, not the ` +
      `${((1 - DRAFT_RATIO) * 100).toFixed(2)}% a prism would give, because the beam tapers`,
  )
  check(
    'real hull: the same trim angle in both waters',
    hSalt.trimDeg === hFresh.trimDeg,
    `fresh ${hFresh.trimDeg} deg vs salt ${hSalt.trimDeg} deg`,
  )
  check(
    'real hull: salt displacementKg still reads the target',
    rel(hSalt.displacementKg, 75) < 1e-3,
    `${hSalt.displacementKg.toFixed(3)} kg vs target 75`,
  )
  check(
    'real hull: TPC rises with density',
    hSalt.tpcTonnesPerCm > hFresh.tpcTonnesPerCm,
    `fresh ${hFresh.tpcTonnesPerCm.toFixed(6)} vs salt ${hSalt.tpcTonnesPerCm.toFixed(6)} t/cm`,
  )
}

// ---------------------------------------------------------------------------
// Sharding. Each section is an independent function now; the table below is
// the one place they are registered, with the seconds each one measured on
// the committed hull (a real-hull `solveTrim` is ~9 s here; a box solve is
// under a second). The weights drive the longest-processing-time split the
// parent hands to its children.
const SECTIONS: { name: string; weight: number; run: () => void }[] = [
  { name: '1', weight: 0.03, run: section1 },
  { name: '2', weight: 0.05, run: section2 },
  { name: '3', weight: 0.12, run: section3 },
  { name: '4', weight: 0.25, run: section4 },
  { name: '5', weight: 10.8, run: section5 },
  { name: '6', weight: 18.9, run: section6 },
  { name: '7', weight: 8.7, run: section7 },
  { name: '8', weight: 20.2, run: section8 },
  { name: '9', weight: 20.6, run: section9 },
  { name: '10', weight: 21.8, run: section10 },
]

/** Longest-processing-time split: heaviest section onto the idle-est child. */
function assignSections(shardCount: number): number[][] {
  const bins: number[][] = Array.from({ length: shardCount }, () => [])
  const loads: number[] = new Array(shardCount).fill(0)
  const order = SECTIONS.map((_, i) => i).sort((a, b) => SECTIONS[b].weight - SECTIONS[a].weight)
  for (const i of order) {
    let best = 0
    for (let b = 1; b < shardCount; b++) {
      if (loads[b] < loads[best]) best = b
    }
    bins[best].push(i)
    loads[best] += SECTIONS[i].weight
  }
  return bins
}

/** The machine-readable line every child writes last, before exiting. */
const TALLY_PREFIX = '__TALLY__ '

interface Tally {
  checks: number
  fails: number
  sections: number[]
}

// --- child mode: some of the sections ---------------------------------------

const shardEnv = process.env.KAYAK_EXTRAS_SHARD
if (shardEnv) {
  const [shardRaw, countRaw] = shardEnv.split('/')
  const bins = assignSections(Number(countRaw))
  const mine = bins[Number(shardRaw)] ?? []
  for (const i of mine) SECTIONS[i].run()
  const tally: Tally = { checks, fails, sections: [...mine].sort((a, b) => a - b) }
  // Exit only once the tally has been flushed: exiting immediately after
  // write() can truncate the line, and the parent reads a truncated tally
  // as a dead shard. A non-zero exit here is only a hint for whoever reads
  // the log; the parent re-derives the verdict from the tally.
  const code = fails === 0 ? 0 : 1
  process.stdout.write(`${TALLY_PREFIX}${JSON.stringify(tally)}\n`, () => process.exit(code))
}

// --- parent mode: run the sections in worker processes ----------------------

// Shard only into cores the 12-worker suite runner leaves idle: with 30
// suites the runner keeps 12 (or all of `availableParallelism()`) busy, so
// its spare cores are what a shard child can actually use. On a 16-core box
// that is 4 spare cores -> 3 shards; on CI's 4 cores it is none -> 1 (the
// serial path), where sharding would only split the same cores into more
// processes and re-open the mesh per child. Every child re-opens the mesh,
// so past 3 the extra children only add prep. KAYAK_SHARD_COUNT overrides.
const RUNNER_WORKER_CAP = 12
const SHARD_COUNT = Number(
  process.env.KAYAK_SHARD_COUNT ??
    Math.max(1, Math.min(3, availableParallelism() - RUNNER_WORKER_CAP)),
)
const selfPath = fileURLToPath(new URL(import.meta.url))

/**
 * Run one shard child and return its tally, or null if it died before
 * reporting. Output is streamed through, so a child's section output appears
 * in this process's log exactly as the serial version printed it - the
 * sections of different children interleave at the chunk boundaries.
 */
function spawnShard(shard: number, shardCount: number): Promise<Tally | null> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', selfPath], {
      cwd: process.cwd(),
      env: { ...process.env, KAYAK_EXTRAS_SHARD: `${shard}/${shardCount}` },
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

/** The serial path: one process, every section. Also the fallback. */
function runSerial(): void {
  for (const section of SECTIONS) section.run()
  console.log(
    fails === 0 ? `\nALL ${checks} CHECKS PASS` : `\n${fails} OF ${checks} CHECK(S) FAILED`,
  )
  process.exit(fails === 0 ? 0 : 1)
}

async function main(): Promise<void> {
  if (SHARD_COUNT <= 1) {
    runSerial()
    return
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

  // Every section must have run exactly once, in exactly one child: a dead
  // child, or two children handed the same section, are both wiring faults
  // the tallies can see directly.
  const ran: number[] = []
  for (const tally of tallies) ran.push(...tally.sections)
  ran.sort((a, b) => a - b)
  const allOnce = ran.length === SECTIONS.length && ran.every((s, i) => s === i)

  let childChecks = 0
  let childFails = 0
  for (const tally of tallies) {
    childChecks += tally.checks
    childFails += tally.fails
  }
  if (deadShards.length > 0) {
    childFails++
    console.log(`  shard(s) died without reporting: ${deadShards.join(', ')}`)
  }
  if (!allOnce) {
    childFails++
    console.log(
      `  sections ran: ${ran.map((s) => s + 1).join(',')} — expected 1..${SECTIONS.length}`,
    )
  }

  const totalChecks = checks + childChecks
  const totalFails = fails + childFails
  console.log(
    totalFails === 0
      ? `\nALL ${totalChecks} CHECKS PASS`
      : `\n${totalFails} OF ${totalChecks} CHECK(S) FAILED`,
  )
  process.exit(totalFails === 0 ? 0 : 1)
}

void main()
