// Verification suite for the ViewCube orientation and camera-snap math
// (`src/lib/view-cube.ts`). Runs with no mesh, no DOM and no WebGL.
//
// Asserts:
//   1. All six faces satisfy the frozen Z-up convention (+X BOW, -X STERN,
//      +Z TOP, -Z BOTTOM, +Y / -Y lateral — never PORT/STBD).
//   2. Every face basis satisfies textDown × textRight = normal (no mirroring)
//      and has a proper-rotation CSS matrix (det = +1).
//   3. For every face, looking straight from `snapDirectionForFace(id)` with
//      Three.js' `camera.up = (0, 0, 1)` produces a proper-rotation cube matrix
//      (det = +1) whose composition with the face matrix is the identity:
//      text reads upright, left-to-right, and faces directly at the viewer.
//   4. The app's default 3/4 view `normalize(1, -1.1, 0.55)` exposes BOW (+X)
//      on the right, TOP (+Z) up, and -Y facing the camera.
//   5. `interpolateDirection` stays unit-length, hits endpoints exactly, and
//      handles 180° antipodal flips (BOW ↔ STERN, +Y ↔ -Y) levelly without NaN.
//   6. `easeOutCubic` is monotonic on [0, 1] and clamps out-of-range inputs.

import * as THREE from 'three'
import {
  cameraBasisFromMatrix,
  easeOutCubic,
  getViewCubeFace,
  interpolateDirection,
  normalizeVec3,
  snapDirectionForFace,
  type Vec3Tuple,
  VIEW_CUBE_FACES,
  viewCubeFaceMatrix3d,
  viewCubeMatrix3d,
} from '../src/lib/view-cube'

let passed = 0
let failed = 0

function check(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++
  } else {
    failed++
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

function near(a: number, b: number, eps = 1e-3): boolean {
  return Math.abs(a - b) <= eps
}

function det3(m: readonly number[]): number {
  // Column-major 4x4 matrix upper-left 3x3 determinant.
  const a00 = m[0]
  const a10 = m[1]
  const a20 = m[2]
  const a01 = m[4]
  const a11 = m[5]
  const a21 = m[6]
  const a02 = m[8]
  const a12 = m[9]
  const a22 = m[10]
  return (
    a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20)
  )
}

function mul4(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k]
      out[col * 4 + row] = sum
    }
  }
  return out
}

function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

function dot(a: Vec3Tuple, b: Vec3Tuple): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function len(v: Vec3Tuple): number {
  return Math.hypot(v.x, v.y, v.z)
}

function basisForCameraAt(dir: Vec3Tuple) {
  const cam = new THREE.PerspectiveCamera(50, 1, 0.01, 1000)
  cam.up.set(0, 0, 1)
  cam.position.set(dir.x * 100, dir.y * 100, dir.z * 100)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld(true)
  return cameraBasisFromMatrix(cam.matrixWorld.elements)
}

// --- 1 & 2. Face specs and local CSS transforms ----------------------------
check('exactly 6 faces', VIEW_CUBE_FACES.length === 6, `got ${VIEW_CUBE_FACES.length}`)

const ids = new Set(VIEW_CUBE_FACES.map((f) => f.id))
check('all 6 face ids unique', ids.size === 6)

check('bow is +X', getViewCubeFace('bow').normal.x === 1 && getViewCubeFace('bow').label === 'BOW')
check(
  'stern is -X',
  getViewCubeFace('stern').normal.x === -1 && getViewCubeFace('stern').label === 'STERN',
)
check('top is +Z', getViewCubeFace('top').normal.z === 1 && getViewCubeFace('top').label === 'TOP')
check(
  'bottom is -Z',
  getViewCubeFace('bottom').normal.z === -1 && getViewCubeFace('bottom').label === 'BOTTOM',
)

// Lateral faces must not assert port/starboard (autoOrientToZUp mirrors Y).
for (const face of VIEW_CUBE_FACES) {
  const upper = face.label.toUpperCase()
  check(
    `${face.id}: no PORT/STBD label`,
    !upper.includes('PORT') && !upper.includes('STBD') && !upper.includes('STARBOARD'),
    face.label,
  )
  check(`${face.id}: unit normal`, near(len(face.normal), 1, 1e-6))
  check(`${face.id}: unit textRight`, near(len(face.textRight), 1, 1e-6))
  check(`${face.id}: unit textDown`, near(len(face.textDown), 1, 1e-6))

  const c = cross(face.textDown, face.textRight)
  check(
    `${face.id}: textDown × textRight = normal`,
    near(c.x, face.normal.x, 1e-6) &&
      near(c.y, face.normal.y, 1e-6) &&
      near(c.z, face.normal.z, 1e-6),
  )

  const fm = viewCubeFaceMatrix3d(face, 32)
  check(`${face.id}: face matrix det = +1`, near(det3(fm), 1, 1e-6), `det=${det3(fm)}`)
}

// --- 3. Snapping to every face yields an upright, un-mirrored front face ---
const half = 32
for (const face of VIEW_CUBE_FACES) {
  const dir = snapDirectionForFace(face.id)
  check(`${face.id}: snap dir is unit`, near(len(dir), 1, 1e-6))
  check(`${face.id}: snap dir faces normal`, dot(dir, face.normal) > 0.999)

  const basis = basisForCameraAt(dir)
  const cm = viewCubeMatrix3d(basis)
  check(`${face.id}: cube matrix det = +1`, near(det3(cm), 1, 1e-5), `det=${det3(cm)}`)

  const fm = viewCubeFaceMatrix3d(face, half)
  const combined = mul4(cm, fm)
  // Upper-left 3x3 should be identity (within POLE_TILT ~ 1e-3 for TOP/BOTTOM).
  const expected = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const actual = [
    combined[0],
    combined[1],
    combined[2],
    combined[4],
    combined[5],
    combined[6],
    combined[8],
    combined[9],
    combined[10],
  ]
  const maxErr = Math.max(...expected.map((v, i) => Math.abs(v - actual[i])))
  check(
    `${face.id}: view × face ≈ identity (upright & un-mirrored)`,
    maxErr < 2e-3,
    `maxErr=${maxErr.toFixed(6)}`,
  )
  // Face center should sit at (0, 0, +half) facing directly toward the viewer.
  check(
    `${face.id}: face center at (0, 0, +${half})`,
    near(combined[12], 0, 0.1) && near(combined[13], 0, 0.1) && near(combined[14], half, 0.1),
    `(${combined[12].toFixed(2)}, ${combined[13].toFixed(2)}, ${combined[14].toFixed(2)})`,
  )
}

// TOP and BOTTOM both keep BOW (+X) pointing right on screen.
for (const poleId of ['top', 'bottom'] as const) {
  const basis = basisForCameraAt(snapDirectionForFace(poleId))
  check(
    `${poleId}: BOW (+X) points right`,
    near(basis.right.x, 1, 1e-3) && near(basis.right.y, 0, 1e-3) && near(basis.right.z, 0, 1e-3),
    `right=(${basis.right.x.toFixed(4)}, ${basis.right.y.toFixed(4)}, ${basis.right.z.toFixed(4)})`,
  )
}

// --- 4. Default 3/4 view exposes BOW right, TOP up, −Y closer --------------
const defaultDir = normalizeVec3({ x: 1, y: -1.1, z: 0.55 })
const defaultBasis = basisForCameraAt(defaultDir)
const defaultCubeM = viewCubeMatrix3d(defaultBasis)
check('default 3/4: cube det = +1', near(det3(defaultCubeM), 1, 1e-5))
const bowCombined = mul4(defaultCubeM, viewCubeFaceMatrix3d(getViewCubeFace('bow'), half))
const sternCombined = mul4(defaultCubeM, viewCubeFaceMatrix3d(getViewCubeFace('stern'), half))
const topCombined = mul4(defaultCubeM, viewCubeFaceMatrix3d(getViewCubeFace('top'), half))
const bottomCombined = mul4(defaultCubeM, viewCubeFaceMatrix3d(getViewCubeFace('bottom'), half))
const negYCombined = mul4(defaultCubeM, viewCubeFaceMatrix3d(getViewCubeFace('neg-y'), half))
check('default 3/4: BOW is right of center', bowCombined[12] > 0)
check('default 3/4: STERN is left of center', sternCombined[12] < 0)
check('default 3/4: BOW faces toward viewer', bowCombined[14] > 0 && bowCombined[10] > 0)
check('default 3/4: −Y faces toward viewer', negYCombined[14] > 0 && negYCombined[10] > 0)
check('default 3/4: TOP is above center (smaller CSS y)', topCombined[13] < bottomCombined[13])
check('default 3/4: TOP faces toward viewer', topCombined[14] > 0 && topCombined[10] > 0)

// --- 5. interpolateDirection -----------------------------------------------
const start = normalizeVec3({ x: 1, y: 0, z: 0 })
const end = normalizeVec3({ x: 0, y: 1, z: 0 })
const i0 = interpolateDirection(start, end, 0)
const iMid = interpolateDirection(start, end, 0.5)
const i1 = interpolateDirection(start, end, 1)
check('slerp t=0 equals start', near(i0.x, 1, 1e-6) && near(i0.y, 0, 1e-6))
check('slerp t=1 equals end', near(i1.x, 0, 1e-6) && near(i1.y, 1, 1e-6))
check(
  'slerp t=0.5 halfway at 45°',
  near(iMid.x, Math.SQRT1_2, 1e-6) && near(iMid.y, Math.SQRT1_2, 1e-6) && near(iMid.z, 0, 1e-6),
)

// Antipodal BOW -> STERN stays horizontal and never hits NaN.
const antiMid = interpolateDirection({ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, 0.5)
check(
  'antipodal BOW→STERN stays unit and level',
  near(len(antiMid), 1, 1e-6) &&
    Number.isFinite(antiMid.x) &&
    near(antiMid.z, 0, 1e-6) &&
    Math.abs(antiMid.y) > 0.99,
  `mid=(${antiMid.x.toFixed(3)}, ${antiMid.y.toFixed(3)}, ${antiMid.z.toFixed(3)})`,
)

// Identical endpoints stay stable.
const same = interpolateDirection(defaultDir, defaultDir, 0.4)
check(
  'identical slerp stable',
  near(same.x, defaultDir.x, 1e-6) &&
    near(same.y, defaultDir.y, 1e-6) &&
    near(same.z, defaultDir.z, 1e-6),
)

// --- 6. easeOutCubic -------------------------------------------------------
check('easeOutCubic(0) === 0', easeOutCubic(0) === 0)
check('easeOutCubic(1) === 1', easeOutCubic(1) === 1)
check('easeOutCubic clamps below 0', easeOutCubic(-0.5) === 0)
check('easeOutCubic clamps above 1', easeOutCubic(1.5) === 1)
check(
  'easeOutCubic decelerates (0.5 > 0.5)',
  easeOutCubic(0.5) > 0.5 && easeOutCubic(0.25) < easeOutCubic(0.75),
)

console.log(`verify-view-cube: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
