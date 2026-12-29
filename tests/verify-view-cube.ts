// Verification suite for the chamfered ViewCube geometry, viewport, frustum fit,
// and camera-snap math (`src/lib/view-cube.ts`). Runs with no mesh, no DOM and
// no WebGL.
//
// Asserts:
//   1. All six primary faces match the Z-up world frame: +X = BOW, -X = STERN,
//      -Y = RIGHT, +Y = LEFT (world-frame view labels for an un-mirrored frame),
//      +Z = TOP, -Z = BOTTOM.
//   2. Every primary face satisfies textDown × textRight = normal and assigns
//      exact upright UVs (`u=1` along `textRight`, `v=1` along `-textDown`).
//   3. `buildChamferedCubeFacets` produces a watertight 26-facet solid with
//      6 octagonal faces, 12 edge bevels, 8 hexagonal corner chamfers, clamped
//      chamfer bounds, unit outward normals, CCW winding, and matched opposite
//      edges.
//   4. `snapDirectionForFace` / `snapDirectionForNormal` handle poles and
//      non-poles properly and keep BOW (+X) pointing right on TOP/BOTTOM.
//   5. Spherical `interpolateDirection` is continuous leaving/entering poles,
//      reversible (`A->B` at `t` == `B->A` at `1-t`), wraps shortest-arc across
//      ±π, normalizes exact poles, and keeps `BOW ↔ STERN` level.
//   6. Viewport rect & client->NDC helpers agree on clamped narrow stages.
//   7. Cube stays strictly inside NDC ±1 over sampled viewing directions.
//   8. `easeOutCubic` is monotonic on [0, 1] and clamps out-of-range inputs.

import * as THREE from 'three'
import {
  buildChamferedCubeFacets,
  CHAMFER_CUBE_HALF,
  CHAMFER_SIZE,
  CUBE_CAM_DIST,
  CUBE_CAM_FOV_DEG,
  clientPointToCubeNdc,
  computeViewCubeViewportRect,
  easeOutCubic,
  getViewCubeFace,
  interpolateDirection,
  normalizeVec3,
  snapDirectionForFace,
  snapDirectionForNormal,
  type Vec3Tuple,
  VIEW_CUBE_FACES,
  VIEW_CUBE_MARGIN_PX,
  VIEW_CUBE_VIEWPORT_PX,
  type ViewCubeFaceId,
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

function cameraRightAt(dir: Vec3Tuple): Vec3Tuple {
  const cam = new THREE.PerspectiveCamera(CUBE_CAM_FOV_DEG, 1, 0.1, 40)
  cam.up.set(0, 0, 1)
  cam.position.set(dir.x * 10, dir.y * 10, dir.z * 10)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld(true)
  const e = cam.matrixWorld.elements
  return { x: e[0], y: e[1], z: e[2] }
}

// --- 1 & 2. Face conventions and UV orientation ----------------------------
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

let threwOnInvalid = false
try {
  getViewCubeFace('invalid' as ViewCubeFaceId)
} catch {
  threwOnInvalid = true
}
check('getViewCubeFace throws on invalid id', threwOnInvalid)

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

// --- 3. Watertight 26-facet chamfered cube & UV direction ------------------
const facets = buildChamferedCubeFacets(CHAMFER_CUBE_HALF, CHAMFER_SIZE)
const faceFacets = facets.filter((f) => f.kind === 'face')
const edgeFacets = facets.filter((f) => f.kind === 'edge')
const cornerFacets = facets.filter((f) => f.kind === 'corner')

check('26 total facets', facets.length === 26, `got ${facets.length}`)
check('6 octagonal face facets', faceFacets.length === 6, `got ${faceFacets.length}`)
check('12 edge bevel facets', edgeFacets.length === 12, `got ${edgeFacets.length}`)
check('8 hexagonal corner chamfer facets', cornerFacets.length === 8, `got ${cornerFacets.length}`)

const faceHalf = CHAMFER_CUBE_HALF - CHAMFER_SIZE
const edgeCounts = new Map<string, number>()
for (const facet of facets) {
  check(`${facet.id}: unit normal`, near(len(facet.normal), 1, 1e-6))
  const expectedVerts = facet.kind === 'face' ? 8 : facet.kind === 'corner' ? 6 : 4
  check(`${facet.id}: vertex count ${expectedVerts}`, facet.vertices.length === expectedVerts)

  const v0 = facet.vertices[0]
  const n = cross(sub(facet.vertices[1], v0), sub(facet.vertices[2], v0))
  const wn = dot(normalizeVec3(n), facet.normal)
  check(`${facet.id}: outward CCW winding`, wn > 0.999, `dot=${wn.toFixed(6)}`)

  const d0 = dot(v0, facet.normal)
  const planar = facet.vertices.every((v) => near(dot(v, facet.normal), d0, 1e-5))
  check(`${facet.id}: planar vertices`, planar)

  if (facet.kind === 'face' && facet.faceId) {
    check(`${facet.id}: carries 8 UVs`, facet.uvs?.length === 8)
    const spec = getViewCubeFace(facet.faceId)
    const uvs = facet.uvs ?? []
    const vs = facet.vertices
    const center = {
      x: spec.normal.x * CHAMFER_CUBE_HALF,
      y: spec.normal.y * CHAMFER_CUBE_HALF,
      z: spec.normal.z * CHAMFER_CUBE_HALF,
    }
    let uvMatches = vs.length === uvs.length
    for (let i = 0; i < vs.length; i++) {
      const rel = sub(vs[i], center)
      const right = dot(rel, spec.textRight)
      const down = dot(rel, spec.textDown)
      const eu = (right + faceHalf) / (2 * faceHalf)
      const ev = (faceHalf - down) / (2 * faceHalf)
      if (!near(uvs[i].u, eu, 1e-5) || !near(uvs[i].v, ev, 1e-5)) uvMatches = false
    }
    check(`${facet.id}: UVs map local textRight/textDown`, uvMatches)
    const inside = uvs.every(
      (uv) => uv.u >= -1e-6 && uv.u <= 1 + 1e-6 && uv.v >= -1e-6 && uv.v <= 1 + 1e-6,
    )
    check(`${facet.id}: UVs stay inside 0..1`, inside)
    const cornersCut = !uvs.some(
      (uv) => (uv.u < 1e-6 || uv.u > 1 - 1e-6) && (uv.v < 1e-6 || uv.v > 1 - 1e-6),
    )
    check(`${facet.id}: face corners are chamfered (octagon)`, cornersCut)
  }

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

const faceDist = CHAMFER_CUBE_HALF
const edgeCenterDist = (CHAMFER_CUBE_HALF + (CHAMFER_CUBE_HALF - CHAMFER_SIZE)) / Math.SQRT2
const sharpEdgeDist = CHAMFER_CUBE_HALF * Math.SQRT2
check('edge bevel is set back from sharp cube edge', edgeCenterDist < sharpEdgeDist - 0.05)
check(
  'face distance preserved',
  near(dot(faceFacets[0].vertices[0], faceFacets[0].normal), faceDist),
)

// Extreme chamfer values are clamped safely (no inverted faces).
const minClamped = buildChamferedCubeFacets(1.0, 0)
const maxClamped = buildChamferedCubeFacets(1.0, 99)
check('chamfer clamp min stays 26 facets', minClamped.length === 26)
check('chamfer clamp max stays 26 facets', maxClamped.length === 26)
check(
  'chamfer clamp max keeps positive face width',
  len(sub(maxClamped[0].vertices[3], maxClamped[0].vertices[0])) > 0.1,
)

// --- 4. Snap directions & pole threshold -----------------------------------
for (const face of VIEW_CUBE_FACES) {
  const dir = snapDirectionForFace(face.id)
  check(`${face.id}: snap dir is unit`, near(len(dir), 1, 1e-6))
  check(`${face.id}: snap dir faces normal`, dot(dir, face.normal) > 0.999)
}

for (const poleId of ['top', 'bottom'] as const) {
  const r = cameraRightAt(snapDirectionForFace(poleId))
  check(
    `${poleId}: BOW (+X) points right`,
    near(r.x, 1, 1e-3) && near(r.y, 0, 1e-3) && near(r.z, 0, 1e-3),
  )
}

const cornerSnap = snapDirectionForNormal({ x: 1, y: -1, z: 1 })
check('corner snap is normalized diagonal', near(cornerSnap.x, 1 / Math.sqrt(3), 1e-5))
const nearPoleNotTilted = snapDirectionForNormal({ x: 0.01, y: 0, z: 1 })
check('near-pole outside threshold stays untouched', nearPoleNotTilted.x > 0.009)
const exactTopTilted = snapDirectionForNormal({ x: 0, y: 0, z: 1 })
check('exact zenith gets -Y POLE_TILT', exactTopTilted.y < -5e-4 && exactTopTilted.z > 0.999)

// --- 5. Spherical interpolateDirection: continuity, symmetry, wrapping -----
const bowDir = { x: 1, y: 0, z: 0 }
const sternDir = { x: -1, y: 0, z: 0 }
const rightDir = { x: 0, y: -1, z: 0 }
const topDir = snapDirectionForFace('top')
const bottomDir = snapDirectionForFace('bottom')

const i0 = interpolateDirection(bowDir, rightDir, 0)
const iMid = interpolateDirection(bowDir, rightDir, 0.5)
const i1 = interpolateDirection(bowDir, rightDir, 1)
check('interp t=0 equals start', near(i0.x, 1, 1e-6) && near(i0.y, 0, 1e-6))
check('interp t=1 equals end', near(i1.x, 0, 1e-6) && near(i1.y, -1, 1e-6))
check(
  'interp BOW→RIGHT halfway at 45°',
  near(iMid.x, Math.SQRT1_2, 1e-5) && near(iMid.y, -Math.SQRT1_2, 1e-5) && near(iMid.z, 0, 1e-5),
)

const antiMid = interpolateDirection(bowDir, sternDir, 0.5)
check(
  'antipodal BOW→STERN stays unit and level',
  near(len(antiMid), 1, 1e-6) && near(antiMid.z, 0, 1e-5) && Math.abs(antiMid.y) > 0.99,
)

const bowToTopMid = interpolateDirection(bowDir, topDir, 0.5)
check(
  'BOW→TOP midpoint rotates azimuth smoothly',
  bowToTopMid.x > 0.3 && bowToTopMid.y < -0.3 && bowToTopMid.z > 0.6,
  `(${bowToTopMid.x.toFixed(3)}, ${bowToTopMid.y.toFixed(3)}, ${bowToTopMid.z.toFixed(3)})`,
)

// H1 regression checks: leaving TOP/BOTTOM must be continuous & reversible.
for (const [name, from, to] of [
  ['TOP↔BOW', topDir, bowDir],
  ['TOP↔LEFT', topDir, { x: 0, y: 1, z: 0 }],
  ['TOP↔corner', topDir, cornerSnap],
  ['BOTTOM↔BOW', bottomDir, bowDir],
] as const) {
  let maxSymErr = 0
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const fwd = interpolateDirection(from, to, t)
    const rev = interpolateDirection(to, from, 1 - t)
    maxSymErr = Math.max(maxSymErr, len(sub(fwd, rev)))
  }
  check(`${name}: interpolation is reversible`, maxSymErr < 1e-5, `err=${maxSymErr.toFixed(6)}`)

  const startRight = cameraRightAt(from)
  const firstStepRight = cameraRightAt(interpolateDirection(from, to, 0.01))
  check(
    `${name}: camera right is continuous on first frame`,
    dot(startRight, firstStepRight) > 0.999,
    `dot=${dot(startRight, firstStepRight).toFixed(6)}`,
  )
}

// Shortest-arc azimuth wrap across ±π (straddling LEFT at +Y).
const straddleA = normalizeVec3({ x: 0.2, y: 1, z: 0 })
const straddleB = normalizeVec3({ x: -0.2, y: 1, z: 0 })
const straddleMid = interpolateDirection(straddleA, straddleB, 0.5)
check(
  'azimuth wrap across ±π stays on LEFT (+Y) side',
  straddleMid.y > 0.99 && near(straddleMid.x, 0, 1e-5),
)

// Exact non-tilted pole inputs avoid atan2(0, -0) = π jump.
const exactPoleToBow = interpolateDirection({ x: 0, y: 0, z: 1 }, bowDir, 0.5)
check(
  'exact pole→BOW stays unit and matches tilted pole path',
  near(len(exactPoleToBow), 1, 1e-6) &&
    near(exactPoleToBow.x, bowToTopMid.x, 1e-2) &&
    near(exactPoleToBow.y, bowToTopMid.y, 1e-2),
)
const poleToPoleMid = interpolateDirection({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, 0.5)
check(
  'pole→pole passes through horizon cleanly',
  near(len(poleToPoleMid), 1, 1e-6) && near(poleToPoleMid.z, 0, 1e-5) && poleToPoleMid.y < -0.99,
)

// --- 6. Viewport rect & NDC mapping ----------------------------------------
const normalRect = computeViewCubeViewportRect(800, 600, 124, 14)
check(
  'normal viewport sits in top-right',
  normalRect.x === 662 &&
    normalRect.topY === 14 &&
    normalRect.glY === 462 &&
    normalRect.size === 124,
)
const narrowRect = computeViewCubeViewportRect(100, 90, 124, 14)
check(
  'tiny stage clamps size to min(stageW, stageH) and keeps rect inside stage',
  narrowRect.size === 90 && narrowRect.x === 0 && narrowRect.topY === 0 && narrowRect.glY === 0,
)
const centerNdc = clientPointToCubeNdc(45, 45, 100, 90, 124, 14)
check(
  'NDC mapping agrees with clamped tiny-stage rect center',
  centerNdc !== null && near(centerNdc.x, 0, 1e-6) && near(centerNdc.y, 0, 1e-6),
)
check(
  'NDC mapping rejects points outside clamped tiny-stage rect',
  clientPointToCubeNdc(95, 45, 100, 90, 124, 14) === null,
)
check(
  'NDC mapping rejects points outside rect',
  clientPointToCubeNdc(10, 10, 800, 600, 124, 14) === null,
)
check('NDC mapping rejects zero-size stage', clientPointToCubeNdc(10, 10, 0, 0, 124, 14) === null)

// --- 7. Frustum fit: cube stays inside NDC ±1 ------------------------------
const samplePoints: Vec3Tuple[] = []
for (const facet of facets) {
  for (const v of facet.vertices) samplePoints.push(v)
}

const fitCam = new THREE.PerspectiveCamera(CUBE_CAM_FOV_DEG, 1, 0.1, 40)
fitCam.up.set(0, 0, 1)
const projected = new THREE.Vector3()
let maxNdc = 0
for (let p = 0; p <= 8; p++) {
  const phi = 0.001 + (p / 8) * (Math.PI - 0.002)
  for (let t = 0; t < 16; t++) {
    const theta = (t / 16) * Math.PI * 2
    fitCam.position.set(
      Math.sin(phi) * Math.sin(theta) * CUBE_CAM_DIST,
      -Math.sin(phi) * Math.cos(theta) * CUBE_CAM_DIST,
      Math.cos(phi) * CUBE_CAM_DIST,
    )
    fitCam.lookAt(0, 0, 0)
    fitCam.updateMatrixWorld(true)
    fitCam.updateProjectionMatrix()
    for (const pt of samplePoints) {
      projected.set(pt.x, pt.y, pt.z).project(fitCam)
      maxNdc = Math.max(maxNdc, Math.abs(projected.x), Math.abs(projected.y))
    }
  }
}
check(
  `frustum fit keeps cube inside ${VIEW_CUBE_VIEWPORT_PX}px (${VIEW_CUBE_MARGIN_PX}px margin)`,
  maxNdc < 0.96,
  `maxNdc=${maxNdc.toFixed(4)}`,
)

// --- 8. easeOutCubic -------------------------------------------------------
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
