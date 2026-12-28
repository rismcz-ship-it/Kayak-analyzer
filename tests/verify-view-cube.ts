// Verification suite for the chamfered ViewCube geometry and camera-snap math
// (`src/lib/view-cube.ts`). Runs with no mesh, no DOM and no WebGL.
//
// Asserts:
//   1. All six primary faces match the frozen Z-up convention: +X = BOW,
//      -X = STERN, -Y = RIGHT, +Y = LEFT, +Z = TOP, -Z = BOTTOM.
//   2. Every primary face satisfies textDown × textRight = normal so text
//      renders upright and un-mirrored on its face texture.
//   3. `buildChamferedCubeFacets` produces a watertight 26-facet solid
//      (6 square faces + 12 flat 45° edge bevels + 8 triangular corner chamfers)
//      with unit outward normals, CCW winding, and every directed boundary edge
//      matched by its opposite on an adjacent facet.
//   4. `snapDirectionForFace` produces unit directions facing each normal with
//      BOW (+X) pointing right on both TOP and BOTTOM views in Three.js.
//   5. Spherical `interpolateDirection` hits endpoints, stays unit-length,
//      keeps `BOW ↔ STERN` level along the equator, and smoothly blends
//      azimuth on `BOW → TOP`.
//   6. `easeOutCubic` is monotonic on [0, 1] and clamps out-of-range inputs.

import * as THREE from 'three'
import {
  buildChamferedCubeFacets,
  CHAMFER_CUBE_HALF,
  CHAMFER_SIZE,
  easeOutCubic,
  getViewCubeFace,
  interpolateDirection,
  normalizeVec3,
  snapDirectionForFace,
  snapDirectionForNormal,
  type Vec3Tuple,
  VIEW_CUBE_FACES,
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

function near(a: number, b: number, eps = 1e-4): boolean {
  return Math.abs(a - b) <= eps
}

function sub(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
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

function keyOf(v: Vec3Tuple): string {
  const q = (n: number) => Math.round(n * 1000)
  return `${q(v.x)},${q(v.y)},${q(v.z)}`
}

// --- 1 & 2. Face conventions -----------------------------------------------
check('exactly 6 primary faces', VIEW_CUBE_FACES.length === 6)
check('bow is +X', getViewCubeFace('bow').normal.x === 1 && getViewCubeFace('bow').label === 'BOW')
check(
  'stern is -X',
  getViewCubeFace('stern').normal.x === -1 && getViewCubeFace('stern').label === 'STERN',
)
check(
  'right is -Y',
  getViewCubeFace('right').normal.y === -1 && getViewCubeFace('right').label === 'RIGHT',
)
check(
  'left is +Y',
  getViewCubeFace('left').normal.y === 1 && getViewCubeFace('left').label === 'LEFT',
)
check('top is +Z', getViewCubeFace('top').normal.z === 1 && getViewCubeFace('top').label === 'TOP')
check(
  'bottom is -Z',
  getViewCubeFace('bottom').normal.z === -1 && getViewCubeFace('bottom').label === 'BOTTOM',
)

for (const face of VIEW_CUBE_FACES) {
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
}

// --- 3. Watertight 26-facet chamfered cube ---------------------------------
const facets = buildChamferedCubeFacets(CHAMFER_CUBE_HALF, CHAMFER_SIZE)
const faceFacets = facets.filter((f) => f.kind === 'face')
const edgeFacets = facets.filter((f) => f.kind === 'edge')
const cornerFacets = facets.filter((f) => f.kind === 'corner')

check('26 total facets', facets.length === 26, `got ${facets.length}`)
check('6 primary face facets', faceFacets.length === 6, `got ${faceFacets.length}`)
check('12 edge bevel facets', edgeFacets.length === 12, `got ${edgeFacets.length}`)
check('8 corner chamfer facets', cornerFacets.length === 8, `got ${cornerFacets.length}`)

const edgeCounts = new Map<string, number>()
for (const facet of facets) {
  check(`${facet.id}: unit normal`, near(len(facet.normal), 1, 1e-6))
  const expectedVerts = facet.kind === 'corner' ? 3 : 4
  check(`${facet.id}: vertex count ${expectedVerts}`, facet.vertices.length === expectedVerts)

  // Verify CCW outward winding and planarity.
  const v0 = facet.vertices[0]
  const n = cross(sub(facet.vertices[1], v0), sub(facet.vertices[2], v0))
  const wn = dot(normalizeVec3(n), facet.normal)
  check(`${facet.id}: outward CCW winding`, wn > 0.999, `dot=${wn.toFixed(6)}`)

  const d0 = dot(v0, facet.normal)
  const planar = facet.vertices.every((v) => near(dot(v, facet.normal), d0, 1e-5))
  check(`${facet.id}: planar vertices`, planar)

  if (facet.kind === 'face') {
    check(`${facet.id}: carries 4 UVs`, facet.uvs?.length === 4)
  }

  // Record directed boundary edges to verify watertightness.
  for (let i = 0; i < facet.vertices.length; i++) {
    const a = keyOf(facet.vertices[i])
    const b = keyOf(facet.vertices[(i + 1) % facet.vertices.length])
    const edgeKey = `${a}->${b}`
    edgeCounts.set(edgeKey, (edgeCounts.get(edgeKey) ?? 0) + 1)
  }
}

let unmatchedEdges = 0
for (const [edgeKey, count] of edgeCounts) {
  const [a, b] = edgeKey.split('->')
  const reverseCount = edgeCounts.get(`${b}->${a}`) ?? 0
  if (count !== 1 || reverseCount !== 1) unmatchedEdges++
}
check('chamfered cube is closed & watertight', unmatchedEdges === 0, `${unmatchedEdges} bad edges`)

// Face center sits at halfExtent; edge and corner centers are pulled back.
const faceDist = CHAMFER_CUBE_HALF
const edgeCenterDist = (CHAMFER_CUBE_HALF + (CHAMFER_CUBE_HALF - CHAMFER_SIZE)) / Math.SQRT2
const sharpEdgeDist = CHAMFER_CUBE_HALF * Math.SQRT2
check('edge bevel is set back from sharp cube edge', edgeCenterDist < sharpEdgeDist - 0.05)
check(
  'face distance preserved',
  near(dot(faceFacets[0].vertices[0], faceFacets[0].normal), faceDist),
)

// --- 4. Snap directions & Three.js orientation -----------------------------
for (const face of VIEW_CUBE_FACES) {
  const dir = snapDirectionForFace(face.id)
  check(`${face.id}: snap dir is unit`, near(len(dir), 1, 1e-6))
  check(`${face.id}: snap dir faces normal`, dot(dir, face.normal) > 0.999)
}

for (const poleId of ['top', 'bottom'] as const) {
  const dir = snapDirectionForFace(poleId)
  const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 30)
  cam.up.set(0, 0, 1)
  cam.position.set(dir.x * 10, dir.y * 10, dir.z * 10)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld(true)
  const e = cam.matrixWorld.elements
  check(
    `${poleId}: BOW (+X) points right on screen`,
    near(e[0], 1, 1e-3) && near(e[1], 0, 1e-3) && near(e[2], 0, 1e-3),
  )
}

// Corner and edge normals remain unchanged (not pole-tilted).
const cornerSnap = snapDirectionForNormal({ x: 1, y: -1, z: 1 })
check('corner snap is normalized diagonal', near(cornerSnap.x, 1 / Math.sqrt(3), 1e-5))

// --- 5. Spherical interpolateDirection -------------------------------------
const bowDir = { x: 1, y: 0, z: 0 }
const sternDir = { x: -1, y: 0, z: 0 }
const rightDir = { x: 0, y: -1, z: 0 }
const topDir = snapDirectionForFace('top')

const i0 = interpolateDirection(bowDir, rightDir, 0)
const iMid = interpolateDirection(bowDir, rightDir, 0.5)
const i1 = interpolateDirection(bowDir, rightDir, 1)
check('interp t=0 equals start', near(i0.x, 1, 1e-6) && near(i0.y, 0, 1e-6))
check('interp t=1 equals end', near(i1.x, 0, 1e-6) && near(i1.y, -1, 1e-6))
check(
  'interp BOW→RIGHT halfway at 45°',
  near(iMid.x, Math.SQRT1_2, 1e-5) && near(iMid.y, -Math.SQRT1_2, 1e-5) && near(iMid.z, 0, 1e-5),
)

// BOW ↔ STERN stays level at the equator with unit length.
const antiMid = interpolateDirection(bowDir, sternDir, 0.5)
check(
  'antipodal BOW→STERN stays unit and level',
  near(len(antiMid), 1, 1e-6) && near(antiMid.z, 0, 1e-5) && Math.abs(antiMid.y) > 0.99,
)

// BOW → TOP smoothly rotates azimuth across the move (never jumps only at t=1).
const bowToTopMid = interpolateDirection(bowDir, topDir, 0.5)
check(
  'BOW→TOP midpoint rotates azimuth smoothly (both x and -y present)',
  bowToTopMid.x > 0.3 && bowToTopMid.y < -0.3 && bowToTopMid.z > 0.6,
  `(${bowToTopMid.x.toFixed(3)}, ${bowToTopMid.y.toFixed(3)}, ${bowToTopMid.z.toFixed(3)})`,
)

// --- 6. easeOutCubic -------------------------------------------------------
check('easeOutCubic(0) === 0', easeOutCubic(0) === 0)
check('easeOutCubic(1) === 1', easeOutCubic(1) === 1)
check('easeOutCubic clamps below 0', easeOutCubic(-0.5) === 0)
check('easeOutCubic clamps above 1', easeOutCubic(1.5) === 1)
check(
  'easeOutCubic decelerates',
  easeOutCubic(0.5) > 0.5 && easeOutCubic(0.25) < easeOutCubic(0.75),
)

console.log(`verify-view-cube: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
