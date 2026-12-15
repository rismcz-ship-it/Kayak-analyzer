// Modular geometry helpers for the hull analyzer.
// Kept deliberately framework-free (no three / react imports) so a later
// hydrostatics solver can reuse them: waterplane slicing, wetted area,
// displaced volume at a draft, LCF/LCB, metacentric heights, righting arm, etc.
// All STL files are assumed to be in millimetres.
// A raw three STLLoader geometry is NON-indexed: every triangle carries its own
// three vertex copies, so all routines here iterate a flat interleaved xyz
// Float32Array (stride 3 per vertex, 9 per triangle).

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface BoundingBox {
  min: Vec3
  max: Vec3
  size: Vec3
  center: Vec3
}

export interface WatertightResult {
  watertight: boolean
  closedEdgeCount: number
  openEdgeCount: number
  degenerateEdgeCount: number
}

export interface MeshStats {
  triangleCount: number
  bounds: BoundingBox
  surfaceAreaMm2: number
  volumeMm3: number
  volumeLiters: number
  watertight: WatertightResult
}

/** Axis-aligned bounding box of a flat xyz vertex array. */
export function computeBounds(positions: Float32Array): BoundingBox {
  const minX = Infinity
  const minY = Infinity
  const minZ = Infinity
  const maxX = -Infinity
  const maxY = -Infinity
  const maxZ = -Infinity
  let x = minX
  let y = minY
  let z = minZ
  let X = maxX
  let Y = maxY
  let Z = maxZ

  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i]
    const py = positions[i + 1]
    const pz = positions[i + 2]
    if (px < x) x = px
    if (py < y) y = py
    if (pz < z) z = pz
    if (px > X) X = px
    if (py > Y) Y = py
    if (pz > Z) Z = pz
  }

  return {
    min: { x, y, z },
    max: { x: X, y: Y, z: Z },
    size: { x: X - x, y: Y - y, z: Z - z },
    center: { x: (x + X) / 2, y: (y + Y) / 2, z: (z + Z) / 2 },
  }
}

type AxisKey = 'x' | 'y' | 'z'

const AXIS_INDEX: Record<AxisKey, number> = { x: 0, y: 1, z: 2 }

/** True when the axis permutation is even (det = +1, a proper rotation). */
function isEvenPermutation(perm: readonly [AxisKey, AxisKey, AxisKey]): boolean {
  let inversions = 0
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      if (AXIS_INDEX[perm[i]] > AXIS_INDEX[perm[j]]) inversions++
    }
  }
  return inversions % 2 === 0
}

/** Reorder vertex coordinates and apply signs. */
function applyAxisMappingWithSigns(
  positions: Float32Array,
  perm: readonly [AxisKey, AxisKey, AxisKey],
  signs: readonly [number, number, number],
): void {
  const src = new Float32Array(positions)
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = src[i + AXIS_INDEX[perm[0]]] * signs[0]
    positions[i + 1] = src[i + AXIS_INDEX[perm[1]]] * signs[1]
    positions[i + 2] = src[i + AXIS_INDEX[perm[2]]] * signs[2]
  }
}

/**
 * Mirror the mesh about the horizontal plane through its bounding-box center
 * (the "deck flip"), i.e. z' = 2*cz - z. Flipping about the center (rather
 * than z=0) keeps the hull in place when the STL is far from the origin.
 * The mirror alone is a reflection (det = -1) that would invert triangle
 * winding — and hence normals / signed volume — so each triangle's vertex
 * order is reversed as well, keeping the combined operation
 * orientation-preserving with outward-facing normals.
 */
export function applyFlipZ(positions: Float32Array): void {
  const bounds = computeBounds(positions)
  const cz = bounds.center.z
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const bx = positions[i + 3]
    const by = positions[i + 4]
    const bz = positions[i + 5]
    const cx = positions[i + 6]
    const cy = positions[i + 7]
    const czc = positions[i + 8]
    positions[i] = ax
    positions[i + 1] = ay
    positions[i + 2] = 2 * cz - az
    positions[i + 3] = cx
    positions[i + 4] = cy
    positions[i + 5] = 2 * cz - czc
    positions[i + 6] = bx
    positions[i + 7] = by
    positions[i + 8] = 2 * cz - bz
  }
}

/**
 * 180° rotation about the Z (vertical) axis: X' = -X, Y' = -Y (det = +1).
 * Flips bow ↔ stern while keeping deck-up. Equivalent to two Rot Z clicks,
 * provided as a single deterministic step so users don't have to count.
 */
export function applyRotateZ180(positions: Float32Array): void {
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = -positions[i]
    positions[i + 1] = -positions[i + 1]
  }
}

/**
 * Pitch rotation about the transverse Y axis by `thetaRad` radians,
 * pivoting about `(pivotX, pivotZ)` (e.g. LCG or bounding-box center).
 * Positive theta = bow UP (marine trim convention).
 * Det = +1 (proper rotation), preserving winding / normals / volume.
 */
export function applyPitchY(
  positions: Float32Array,
  thetaRad: number,
  pivotX = 0,
  pivotZ = 0,
): void {
  if (Math.abs(thetaRad) < 1e-12) return
  const c = Math.cos(thetaRad)
  const s = Math.sin(thetaRad)
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] - pivotX
    const z = positions[i + 2] - pivotZ
    // Marine convention: positive pitch = bow up.
    // Standard RH rotation around +Y gives bow down for positive theta.
    // Flip sign of sin terms to get bow up for positive theta.
    positions[i] = x * c - z * s + pivotX
    positions[i + 2] = x * s + z * c + pivotZ
  }
}

/**
 * Roll rotation about the longitudinal X axis by `phiRad` radians,
 * pivoting about `(pivotY, pivotZ)` (e.g. centerline and baseline/center).
 *
 * Sign convention: this is the plain right-hand rotation about +X, so a
 * positive `phiRad` carries the +Y side towards +Z (up) and the -Y side
 * towards -Z (down). With the app's axes — bow = +X, up = +Z — the
 * paddler's right hand points along -Y, so -Y is starboard and a positive
 * roll is "starboard down".
 *
 * CAVEAT: `autoOrientToZUp` mirrors Y when the axis permutation is odd, so
 * for a mirrored STL the +Y / -Y labels swap and the same positive angle
 * rolls the other way relative to the physical boat. The stable, always
 * true statement is "+Y up / -Y down"; do not rely on the word "starboard"
 * across uploads.
 *
 * Det = +1 (proper rotation), preserving winding / normals / volume.
 */
export function applyRollX(positions: Float32Array, phiRad: number, pivotY = 0, pivotZ = 0): void {
  if (Math.abs(phiRad) < 1e-12) return
  const c = Math.cos(phiRad)
  const s = Math.sin(phiRad)
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1] - pivotY
    const z = positions[i + 2] - pivotZ
    // Right-hand rotation about +X: a positive angle carries +Y towards +Z
    // (up) and -Y towards -Z (down).
    positions[i + 1] = y * c - z * s + pivotY
    positions[i + 2] = y * s + z * c + pivotZ
  }
}

/**
 * Auto-orient a hull to the app's internal axes — longest extent on X (length),
 * middle on Y (beam), shortest on Z (depth / up) — when incoming STL axes are
 * arbitrary. It uses a proper rotation (det = +1) to preserve triangle winding,
 * signs of signed volume and outward normals. If the orientation requires an
 * odd permutation of coordinates, it mirrors the Y axis (lateral symmetry)
 * instead of swapping axes, guaranteeing that length is always on X, beam on Y,
 * and depth on Z. After re-orienting, it checks if the hull is keel-up and flips Z
 * if needed to ensure the deck is up.
 *
 * Bow and stern are deliberately NOT guessed from the hull's shape — see the
 * comment at the end of the function for why. The end the mapping places at
 * +X is the end the rest of the app reports as the bow.
 *
 * Mutates `positions` in place and returns a short human-readable note of the
 * change.
 */
export function autoOrientToZUp(positions: Float32Array): string {
  const bounds = computeBounds(positions)
  const axes: { name: AxisKey; size: number }[] = [
    { name: 'x', size: bounds.size.x },
    { name: 'y', size: bounds.size.y },
    { name: 'z', size: bounds.size.z },
  ]
  // Sort axes descending by size
  axes.sort((a, b) => b.size - a.size)

  const perm: [AxisKey, AxisKey, AxisKey] = [axes[0].name, axes[1].name, axes[2].name]
  const signs: [number, number, number] = [1, 1, 1]

  // If the axis permutation is odd, we negate the Y axis to ensure det = +1 (proper rotation).
  // This preserves winding and volume sign, and since kayaks are laterally symmetric,
  // mirroring Y is completely harmless and visually identical.
  if (!isEvenPermutation(perm)) {
    signs[1] = -1
  }

  const notes: string[] = []
  const identity = perm[0] === 'x' && perm[1] === 'y' && perm[2] === 'z' && signs[1] === 1

  if (!identity) {
    applyAxisMappingWithSigns(positions, perm, signs)
    const mirrorStr = signs[1] === -1 ? ' (mirrored Y)' : ''
    notes.push(
      `Reoriented: X←${perm[0].toUpperCase()}, Y←${perm[1].toUpperCase()}${mirrorStr}, Z←${perm[2].toUpperCase()}`,
    )
  }

  const oriented = computeBounds(positions)
  let centroidZ = 0
  const vertCount = positions.length / 3
  for (let i = 0; i < positions.length; i += 3) {
    centroidZ += positions[i + 2]
  }
  centroidZ /= vertCount

  if (centroidZ < oriented.center.z) {
    applyFlipZ(positions)
    notes.push('Flipped Z for deck-up')
  }

  // Bow vs stern is NOT decided here, deliberately. It used to be: the old
  // heuristic rotated the hull 180° whenever the volume centroid sat towards
  // +X, on the premise that a kayak's fuller end is its stern. That premise is
  // a stereotype, not a measurement, and it fails on hulls that are fuller
  // forward — the committed test hull is one, and the heuristic was actively
  // mislabelling it, which inverted every freeboard the app reported for it.
  // No tuning of that test can fix it: on this hull it is false on both
  // measures (fuller end's enclosed volume, and where the zero-trim LCB
  // sits), because "fuller forward" and "finer forward" are both real hull
  // shapes. So orientation stays a pure axis mapping plus the deck-up Z flip.
  //
  // The end the mesh places at +X is the end this app calls the bow, and the
  // LCG default (52% of the length from the bow) is measured from that same
  // end, so the labels, the trim and the freeboards can never disagree with
  // one another. If an uploaded-stern-first mesh is ever a real problem it
  // needs an explicit UI control, not another guess in here.
  //
  // `verify-orientation` §1 pins the consequence (orientation is equivariant
  // under a 180° reversal of the length axis) so the heuristic cannot creep
  // back in, and `verify-pose-truth` checks the pose it produces is a genuine
  // equilibrium.

  return notes.length > 0 ? notes.join(' · ') : 'Already X-length · Y-beam · Z-up'
}

/**
 * Translate all vertices so the axis-aligned bounding-box center lands
 * exactly at the origin (0, 0, 0).
 *
 * Pure translation: winding order — and hence normals / signed-volume
 * orientation — is untouched.
 *
 * Mutates `positions` in place.
 */
export function centerToOrigin(positions: Float32Array): void {
  if (positions.length === 0) return
  const bounds = computeBounds(positions)
  const cx = bounds.center.x
  const cy = bounds.center.y
  const cz = bounds.center.z
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return
  if (cx === 0 && cy === 0 && cz === 0) return
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] -= cx
    positions[i + 1] -= cy
    positions[i + 2] -= cz
  }
}

/**
 * Signed volume of a closed triangle mesh via the divergence theorem:
 *     V = (1/6) * Σ v0·(v1×v2)
 * Sign depends on winding; the absolute value is returned.
 */
export function computeVolumeMm3(positions: Float32Array): number {
  let sum = 0
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const bx = positions[i + 3]
    const by = positions[i + 4]
    const bz = positions[i + 5]
    const cx = positions[i + 6]
    const cy = positions[i + 7]
    const cz = positions[i + 8]
    sum += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
  }
  return Math.abs(sum) / 6
}

export interface VolumeCentroid {
  volumeMm3: number
  centroid: Vec3
}

/**
 * Compute signed volume and 3D centroid of a closed triangle mesh
 * using the divergence theorem / signed tetrahedra integration.
 */
export function computeVolumeAndCentroid(positions: Float32Array): VolumeCentroid {
  let vSigned = 0
  let mx = 0
  let my = 0
  let mz = 0

  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const bx = positions[i + 3]
    const by = positions[i + 4]
    const bz = positions[i + 5]
    const cx = positions[i + 6]
    const cy = positions[i + 7]
    const cz = positions[i + 8]

    // 6 * signed tetrahedron volume
    const v6 = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)

    vSigned += v6 / 6

    // Centroid of tetrahedron is (A+B+C)/4, weighted by v6 / 6
    const factor = v6 / 24
    mx += factor * (ax + bx + cx)
    my += factor * (ay + by + cy)
    mz += factor * (az + bz + cz)
  }

  if (Math.abs(vSigned) < 1e-12) {
    return { volumeMm3: 0, centroid: { x: 0, y: 0, z: 0 } }
  }

  return {
    volumeMm3: Math.abs(vSigned),
    centroid: {
      x: mx / vSigned,
      y: my / vSigned,
      z: mz / vSigned,
    },
  }
}

/** Total area of all triangles (Heron-free, cross-product form). */
export function computeSurfaceAreaMm2(positions: Float32Array): number {
  let area = 0
  for (let i = 0; i < positions.length; i += 9) {
    const abx = positions[i + 3] - positions[i]
    const aby = positions[i + 4] - positions[i + 1]
    const abz = positions[i + 5] - positions[i + 2]
    const acx = positions[i + 6] - positions[i]
    const acy = positions[i + 7] - positions[i + 1]
    const acz = positions[i + 8] - positions[i + 2]
    const nx = aby * acz - abz * acy
    const ny = abz * acx - abx * acz
    const nz = abx * acy - aby * acx
    area += Math.sqrt(nx * nx + ny * ny + nz * nz)
  }
  return area / 2
}

/**
 * Weld quantum for coordinate-keyed geometry, as a fraction of the mesh's own
 * largest extent.
 *
 * The app is millimetres end to end, but an STL authored in metres arrives here
 * a thousand times smaller. A quantum fixed in *array units* is therefore not a
 * length: 0.001 in array units is 0.001 mm on an mm file and 1 mm on a metre
 * file, and a 1 mm bucket merges vertices that are genuinely distinct — which
 * made a closed, metre-authored hull report ~1700 phantom open edges. Taking the
 * quantum from the mesh's own extent makes it scale-free, so both spellings of
 * the same hull weld identically.
 */
const WELD_RELATIVE_QUANTUM = 1e-6

/**
 * Weld quantum for this array, in its own units. Zero-extent arrays have at
 * most one distinct vertex, so any positive quantum welds them all; 1 keeps the
 * keys integral instead of dividing by zero.
 */
function weldQuantum(positions: Float32Array): number {
  const size = computeBounds(positions).size
  const maxDim = Math.max(size.x, size.y, size.z)
  return maxDim > 0 ? maxDim * WELD_RELATIVE_QUANTUM : 1
}

/**
 * Watertightness check on geometry alone: every undirected edge must be
 * traversed exactly once in each direction (forward/reverse). STL files carry
 * no shared indices and often duplicate vertices/triangles, so edges are keyed
 * by quantised coordinates instead of indices.
 */
export function checkWatertight(positions: Float32Array): WatertightResult {
  const quantum = weldQuantum(positions)
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x / quantum)}|${Math.round(y / quantum)}|${Math.round(z / quantum)}`
  const edges = new Map<string, { fwd: number; rev: number }>()
  let degenerate = 0

  for (let i = 0; i < positions.length; i += 9) {
    const pts: Vec3[] = [
      { x: positions[i], y: positions[i + 1], z: positions[i + 2] },
      { x: positions[i + 3], y: positions[i + 4], z: positions[i + 5] },
      { x: positions[i + 6], y: positions[i + 7], z: positions[i + 8] },
    ]
    for (let e = 0; e < 3; e++) {
      const a = pts[e]
      const b = pts[(e + 1) % 3]
      if (a.x === b.x && a.y === b.y && a.z === b.z) {
        degenerate++
        continue
      }
      const ka = key(a.x, a.y, a.z)
      const kb = key(b.x, b.y, b.z)
      const dir = `${ka}|${kb}`
      const rev = `${kb}|${ka}`
      const canonical = dir <= rev ? dir : rev
      const forward = dir <= rev
      const entry = edges.get(canonical)
      if (entry) {
        if (forward) entry.fwd++
        else entry.rev++
      } else {
        edges.set(canonical, forward ? { fwd: 1, rev: 0 } : { fwd: 0, rev: 1 })
      }
    }
  }

  let closed = 0
  let open = 0
  for (const e of edges.values()) {
    if (e.fwd === 1 && e.rev === 1) closed++
    else open++
  }

  return {
    watertight: open === 0,
    closedEdgeCount: closed,
    openEdgeCount: open,
    degenerateEdgeCount: degenerate,
  }
}

/**
 * Area (mm²) of the hull's cross-section in the plane X = xCut.
 *
 * Slices every triangle with the plane and integrates the resulting closed
 * (Y,Z) contour with the shoelace formula. Integration is taken about the
 * section's OWN centroid, not the Z=0 plane: a hull centred on the origin has
 * sections spanning negative Z, and measuring from Z=0 under-counts them (it
 * produced Cm > 1, which is impossible for a real hull).
 *
 * @param positions Flat interleaved xyz Float32Array
 * @param xCut X coordinate of the section plane
 * @returns Cross-section area in mm², or 0 when the plane misses the hull
 */
export function computeSectionAreaMm2(positions: Float32Array, xCut: number): number {
  const cy: number[] = []
  const cz: number[] = []

  for (let i = 0; i < positions.length; i += 9) {
    const vx = [positions[i], positions[i + 3], positions[i + 6]]
    const vy = [positions[i + 1], positions[i + 4], positions[i + 7]]
    const vz = [positions[i + 2], positions[i + 5], positions[i + 8]]

    for (let e = 0; e < 3; e++) {
      const a = e
      const c = (e + 1) % 3
      const fa = vx[a] - xCut
      const fc = vx[c] - xCut
      const faNeg = fa <= 0
      const fcNeg = fc <= 0
      // Only true crossings; vertices exactly on the plane are counted by
      // neither side and would double-count a shared edge endpoint.
      if (faNeg === fcNeg) continue
      const t = fa / (fa - fc)
      cy.push(vy[a] + t * (vy[c] - vy[a]))
      cz.push(vz[a] + t * (vz[c] - vz[a]))
    }
  }

  if (cy.length < 3) return 0

  // Order the contour by angle about its centroid so the shoelace sum traces
  // the section once instead of hopping between unrelated boundary pieces.
  let meanY = 0
  let meanZ = 0
  for (let k = 0; k < cy.length; k++) {
    meanY += cy[k]
    meanZ += cz[k]
  }
  meanY /= cy.length
  meanZ /= cz.length

  const order = Array.from({ length: cy.length }, (_, k) => k).sort(
    (p, q) => Math.atan2(cz[p] - meanZ, cy[p] - meanY) - Math.atan2(cz[q] - meanZ, cy[q] - meanY),
  )

  let area2 = 0
  for (let k = 0; k < order.length; k++) {
    const p = order[k]
    const q = order[(k + 1) % order.length]
    area2 += cy[p] * cz[q] - cy[q] * cz[p]
  }
  return Math.abs(area2 / 2)
}

/**
 * Area (mm²) of the hull's cross-section in the plane X = xCut, measured only
 * BELOW the horizontal plane z = h.
 *
 * Slices the mesh at X = xCut, then clips that closed (Y,Z) contour against
 * the waterline and integrates the submerged part with the shoelace formula.
 * The integration origin is the section's OWN centroid, not Z=0: a hull
 * centred on the origin spans negative Z, and measuring from Z=0 under-counts
 * it.
 *
 * The clip closes the polygon with a chord along z = h. Without that chord
 * the waterline edge is missing and the area collapses (a box measured 0 mm²
 * at half draft).
 *
 * The submerged clip is what Cp and Cm are defined on. A keel-to-deck section
 * area is not comparable with a submerged draft and makes Cm exceed 1.
 *
 * @param positions Flat interleaved xyz Float32Array
 * @param xCut X coordinate of the section plane
 * @param h Waterline height (absolute Z in mesh coordinates)
 * @returns Submerged cross-section area in mm², or 0 when the plane misses
 */
/**
 * Oriented (Y,Z) segment where one triangle crosses the plane X = xCut, or
 * false when it does not straddle. The segment orientation is fixed by the
 * triangle's outward normal (n x e_x), so every triangle around a closed hull
 * contributes to the same contour direction and the area can be summed edge by
 * edge with Green's theorem - no contour graph, loop walk or angle sort needed.
 */
function sectionSegment(
  xCut: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  out: Float64Array,
): boolean {
  const fa = ax - xCut
  const fb = bx - xCut
  const fc = cx - xCut
  const aNeg = fa <= 0
  const bNeg = fb <= 0
  const cNeg = fc <= 0
  if (aNeg === bNeg && bNeg === cNeg) return false

  let n = 0
  let y0 = 0
  let z0 = 0
  let y1 = 0
  let z1 = 0
  if (aNeg !== bNeg) {
    const t = fa / (fa - fb)
    y0 = ay + t * (by - ay)
    z0 = az + t * (bz - az)
    n++
  }
  if (bNeg !== cNeg) {
    const t = fb / (fb - fc)
    const y = by + t * (cy - by)
    const z = bz + t * (cz - bz)
    if (n === 0) {
      y0 = y
      z0 = z
    } else {
      y1 = y
      z1 = z
    }
    n++
  }
  if (cNeg !== aNeg) {
    const t = fc / (fc - fa)
    const y = cy + t * (ay - cy)
    const z = cz + t * (az - cz)
    if (n === 0) {
      y0 = y
      z0 = z
    } else if (n === 1) {
      y1 = y
      z1 = z
    }
    n++
  }
  if (n !== 2) return false

  // n x e_x = (0, nz, -ny) gives the in-plane segment direction.
  const e1x = bx - ax
  const e1y = by - ay
  const e1z = bz - az
  const e2x = cx - ax
  const e2y = cy - ay
  const e2z = cz - az
  const ny = e1z * e2x - e1x * e2z
  const nz = e1x * e2y - e1y * e2x
  if ((y1 - y0) * nz - (z1 - z0) * ny < 0) {
    const ty = y0
    const tz = z0
    y0 = y1
    z0 = z1
    y1 = ty
    z1 = tz
  }
  out[0] = y0
  out[1] = z0
  out[2] = y1
  out[3] = z1
  return true
}

/** Signed line integral of y dz along a segment clipped to z <= h. */
function clippedIntegral(y0: number, z0: number, y1: number, z1: number, h: number): number {
  if (z0 <= h) {
    if (z1 <= h) return 0.5 * (y0 + y1) * (z1 - z0)
    const t = (h - z0) / (z1 - z0)
    const yh = y0 + t * (y1 - y0)
    return 0.5 * (y0 + yh) * (h - z0)
  }
  if (z1 <= h) {
    const t = (h - z0) / (z1 - z0)
    const yh = y0 + t * (y1 - y0)
    return 0.5 * (yh + y1) * (z1 - h)
  }
  return 0
}

export function computeSubmergedSectionAreaMm2(
  positions: Float32Array,
  xCut: number,
  h: number,
): number {
  const seg = new Float64Array(4)
  let integral = 0
  for (let i = 0; i < positions.length; i += 9) {
    if (
      !sectionSegment(
        xCut,
        positions[i],
        positions[i + 1],
        positions[i + 2],
        positions[i + 3],
        positions[i + 4],
        positions[i + 5],
        positions[i + 6],
        positions[i + 7],
        positions[i + 8],
        seg,
      )
    ) {
      continue
    }
    integral += clippedIntegral(seg[0], seg[1], seg[2], seg[3], h)
  }
  // The horizontal closure along z = h has dz = 0, so it adds nothing.
  return Math.abs(integral)
}

/**
 * Maximum beam of the waterline (BWL) in mm: the widest Y extent of the
 * hull's intersection with the plane z = h.
 *
 * BWL is the MAXIMUM waterline width, not the mean (Aw / LWL). The mean
 * understates it for a fine-ended hull, which inflates Cb.
 *
 * @param positions Flat interleaved xyz Float32Array
 * @param h Waterline height (absolute Z in mesh coordinates)
 * @returns Waterline beam in mm, or 0 when the plane misses the hull
 */
export function computeWaterlineBeamMm(positions: Float32Array, h: number): number {
  let minY = Infinity
  let maxY = -Infinity
  let found = false

  for (let i = 0; i < positions.length; i += 9) {
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const by = positions[i + 4]
    const bz = positions[i + 5]
    const cy = positions[i + 7]
    const cz = positions[i + 8]

    // Only triangles straddling the waterline have a crossing edge.
    const aNeg = az <= h
    const bNeg = bz <= h
    const cNeg = cz <= h
    if (aNeg === bNeg && bNeg === cNeg) continue

    for (let e = 0; e < 3; e++) {
      let ya: number
      let za: number
      let yc: number
      let zc: number
      if (e === 0) {
        ya = ay
        za = az
        yc = by
        zc = bz
      } else if (e === 1) {
        ya = by
        za = bz
        yc = cy
        zc = cz
      } else {
        ya = cy
        za = cz
        yc = ay
        zc = az
      }
      const fa = za - h
      const fc = zc - h
      if (fa <= 0 === fc <= 0) continue
      const t = fa / (fa - fc)
      const y = ya + t * (yc - ya)
      found = true
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }

  return found ? maxY - minY : 0
}

/**
 * Length of the waterline (LWL) in mm: the X extent of the hull's
 * intersection with the horizontal plane z = h.
 *
 * This is NOT the bounding-box length. A hull at 65 kg floats with its
 * bow and stern clear of the water, so the waterline is shorter than LOA —
 * using LOA overstates the length every form coefficient is built on.
 *
 * @param positions Flat interleaved xyz Float32Array
 * @param h Waterline height (absolute Z in mesh coordinates)
 * @returns Waterline length in mm, or 0 when the plane misses the hull
 */
export function computeWaterlineLengthMm(positions: Float32Array, h: number): number {
  let minX = Infinity
  let maxX = -Infinity
  let found = false

  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const az = positions[i + 2]
    const bx = positions[i + 3]
    const bz = positions[i + 5]
    const cx = positions[i + 6]
    const cz = positions[i + 8]

    // Only triangles straddling the waterline have a crossing edge.
    const aNeg = az <= h
    const bNeg = bz <= h
    const cNeg = cz <= h
    if (aNeg === bNeg && bNeg === cNeg) continue

    for (let e = 0; e < 3; e++) {
      let xa: number
      let za: number
      let xc: number
      let zc: number
      if (e === 0) {
        xa = ax
        za = az
        xc = bx
        zc = bz
      } else if (e === 1) {
        xa = bx
        za = bz
        xc = cx
        zc = cz
      } else {
        xa = cx
        za = cz
        xc = ax
        zc = az
      }
      const fa = za - h
      const fc = zc - h
      if (fa <= 0 === fc <= 0) continue
      const t = fa / (fa - fc)
      const x = xa + t * (xc - xa)
      found = true
      if (x < minX) minX = x
      if (x > maxX) maxX = x
    }
  }

  return found ? maxX - minX : 0
}

/**
 * Maximum submerged cross-section (Am) and the rectangle it must fit in.
 *
 * Cm = Am / (beam at that station x submerged depth at that station). The
 * denominator has to come from the SAME station as the numerator: pairing a
 * section's area with the waterplane's mean beam and the global draft gives
 * a rectangle the section does not fit inside, which is how Cm ends up above
 * 1. Tracking the station's own lowest point also keeps Cm <= 1 by
 * construction, because the section is contained in that rectangle.
 *
 * @param positions Flat interleaved xyz Float32Array
 * @param minX Minimum X coordinate
 * @param maxX Maximum X coordinate
 * @param h Waterline height (absolute Z in mesh coordinates)
 * @param numSamples Number of stations to sample (default: 50)
 */
export function findMaxSubmergedSection(
  positions: Float32Array,
  minX: number,
  maxX: number,
  h: number,
  numSamples: number = 50,
): { areaMm2: number; beamMm: number; depthMm: number; x: number } {
  // One pass over the triangles feeds every station: each triangle only
  // crosses the stations inside its own X range, feeding each one's line
  // integral and clipped Y/Z extents directly (see sectionSegment). No contour
  // graph, loop walk or angle sort is built.
  const stationCount = numSamples + 1
  const xs = new Float64Array(stationCount)
  for (let i = 0; i < stationCount; i++) {
    xs[i] = minX + (maxX - minX) * (i / numSamples)
  }
  const integrals = new Float64Array(stationCount)
  const minYs = new Float64Array(stationCount).fill(Infinity)
  const maxYs = new Float64Array(stationCount).fill(-Infinity)
  const minZs = new Float64Array(stationCount).fill(Infinity)

  // First station with xs[i] >= value.
  const lowerBound = (value: number): number => {
    let lo = 0
    let hi = stationCount
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid] < value) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  const seg = new Float64Array(4)
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const bx = positions[i + 3]
    const by = positions[i + 4]
    const bz = positions[i + 5]
    const cx = positions[i + 6]
    const cy = positions[i + 7]
    const cz = positions[i + 8]
    const tmin = Math.min(ax, bx, cx)
    const tmax = Math.max(ax, bx, cx)
    // A triangle straddles station x when tmin <= x < tmax.
    const lo = lowerBound(tmin)
    const hi = lowerBound(tmax) - 1
    if (lo > hi) continue
    for (let k = lo; k <= hi; k++) {
      if (!sectionSegment(xs[k], ax, ay, az, bx, by, bz, cx, cy, cz, seg)) continue
      const y0 = seg[0]
      const z0 = seg[1]
      const y1 = seg[2]
      const z1 = seg[3]
      let ey0: number
      let ez0: number
      let ey1: number
      let ez1: number
      if (z0 <= h) {
        if (z1 <= h) {
          integrals[k] += 0.5 * (y0 + y1) * (z1 - z0)
          ey0 = y0
          ez0 = z0
          ey1 = y1
          ez1 = z1
        } else {
          const t = (h - z0) / (z1 - z0)
          const yh = y0 + t * (y1 - y0)
          integrals[k] += 0.5 * (y0 + yh) * (h - z0)
          ey0 = y0
          ez0 = z0
          ey1 = yh
          ez1 = h
        }
      } else if (z1 <= h) {
        const t = (h - z0) / (z1 - z0)
        const yh = y0 + t * (y1 - y0)
        integrals[k] += 0.5 * (yh + y1) * (z1 - h)
        ey0 = yh
        ez0 = h
        ey1 = y1
        ez1 = z1
      } else {
        continue
      }
      if (ey0 < minYs[k]) minYs[k] = ey0
      if (ey1 < minYs[k]) minYs[k] = ey1
      if (ey0 > maxYs[k]) maxYs[k] = ey0
      if (ey1 > maxYs[k]) maxYs[k] = ey1
      if (ez0 < minZs[k]) minZs[k] = ez0
      if (ez1 < minZs[k]) minZs[k] = ez1
    }
  }

  let best = { areaMm2: 0, beamMm: 0, depthMm: 0, x: minX }
  let bestIndex = -1
  for (let i = 0; i < stationCount; i++) {
    const area = Math.abs(integrals[i])
    if (area > best.areaMm2) {
      best = { areaMm2: area, beamMm: 0, depthMm: 0, x: xs[i] }
      bestIndex = i
    }
  }
  if (bestIndex < 0) return best
  best.beamMm = maxYs[bestIndex] - minYs[bestIndex]
  best.depthMm = h - minZs[bestIndex]
  return best
}

/** One-stop analysis prep for a later hydrostatics pass. */
export function analyzeMesh(positions: Float32Array): MeshStats {
  const bounds = computeBounds(positions)
  const volumeMm3 = computeVolumeMm3(positions)
  return {
    triangleCount: positions.length / 9,
    bounds,
    surfaceAreaMm2: computeSurfaceAreaMm2(positions),
    volumeMm3,
    volumeLiters: volumeMm3 / 1_000_000,
    watertight: checkWatertight(positions),
  }
}

/**
 * A unit sanity flag on the largest extent of an oriented hull, in mm.
 *
 * The app is mm end to end, so an STL authored in metres comes in a thousand
 * times small: a 2.7 m kayak reads as a 2.7 mm one, its draft is a thousandth
 * of the real value and its displacement is off by 10⁹×. `large` has no fix —
 * a genuinely huge model, or a model in a nonsensical unit — so it only warns.
 * `small` has no fix either, because which factor is right depends on the unit
 * the STL claims (cm is ×10, inches ×25.4) and that is not knowable here.
 */
export type ScaleAdvice = { kind: 'metres'; factor: 1000 } | { kind: 'small' } | { kind: 'large' }

/**
 * Largest extent that could still be a millimetre file authored in metres.
 *
 * A kayak is thousands of millimetres long — the committed test hull is 2714 —
 * so nothing under half a metre is a real boat in mm. Below this the honest
 * reading is a file authored in metres (or a scale model, where the notice
 * costs one click to ignore). Above it a whole-metre hull is impossible: the
 * file would have to describe a 500 m boat.
 */
const METRES_ADVICE_BELOW = 500

/**
 * Smallest extent that could still be a millimetre hull.
 *
 * What is left between the two bounds cannot be metres (too long for a boat)
 * and cannot be mm (too short for a hull): a centimetre- or inch-authored STL
 * lands here, and silently labelling it mm would make every length ten or
 * twenty-five times too small and every volume wrong by a thousand or more.
 */
const PLAUSIBLE_MIN_DIM = 1000

/** Largest extent the app will accept without a comment: 10 m. */
const PLAUSIBLE_MAX_DIM = 10_000

/**
 * Pure decision on the oriented bounds: see {@link ScaleAdvice}.
 *
 * Only ever a hint. The notice is advisory and dismissible by ignoring it; the
 * one hard rule it feeds is that `metres` carries the ×1000 the Apply button
 * applies, and `small` / `large` carry no factor at all — nothing may scale a
 * mesh by an absent or zero factor.
 */
export function scaleAdviceFor(size: Vec3): ScaleAdvice | undefined {
  const maxDim = Math.max(size.x, size.y, size.z)
  if (maxDim > PLAUSIBLE_MAX_DIM) return { kind: 'large' }
  if (maxDim >= METRES_ADVICE_BELOW) {
    return maxDim < PLAUSIBLE_MIN_DIM ? { kind: 'small' } : undefined
  }
  // A zero extent is empty geometry, not a unit problem.
  return maxDim > 0 ? { kind: 'metres', factor: 1000 } : undefined
}

/**
 * Copy an array into a fresh one scaled by `factor`. Winding and normals are
 * unaffected for any positive factor: it is a plain multiply about the origin,
 * which is exactly why the viewer's own buffer is never scaled in place.
 */
export function rescalePositions(positions: Float32Array, factor: number): Float32Array {
  const scaled = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i++) scaled[i] = positions[i] * factor
  return scaled
}

/**
 * True if a mesh is sound enough to run hydrostatics on.
 *
 * Two things disqualify it:
 *  - not watertight, so the clipped solid has an undefined volume, and
 *  - a significant share of zero-area triangles, which contribute no volume
 *    but still emit waterplane crossings that do not pair into a contour.
 *
 * `decimateMesh` is a QEM edge collapse (below) whose output normally passes
 * here; the vertex-clustering implementation it replaced did not. Callers
 * should still fall back to the original mesh whenever a decimated result
 * fails this check.
 */
export function isMeshUsableForHydrostatics(positions: Float32Array): boolean {
  if (positions.length === 0) return false
  if (!checkWatertight(positions).watertight) return false
  const triCount = positions.length / 9
  let degenerate = 0
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const e1x = positions[i + 3] - ax
    const e1y = positions[i + 4] - ay
    const e1z = positions[i + 5] - az
    const e2x = positions[i + 6] - ax
    const e2y = positions[i + 7] - ay
    const e2z = positions[i + 8] - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    if (Math.hypot(nx, ny, nz) < 1e-9) degenerate++
  }
  return degenerate / triCount < 0.01
}

/**
 * Default triangle count for solver mesh decimation.
 *
 * 12,000 measured on the test hull (40,212 triangles): a 2.26x speed-up per
 * solve with displaced volume held within 0.01% and the waterplane still
 * closing into exactly one contour at 0 deg and 20 deg heel. Pushing to 8,000
 * would give 4x but leaves less headroom for hulls with finer detail, and
 * 20,000 only buys 1.57x.
 */
export const DEFAULT_SOLVER_TRIANGLES = 12000

// --- internal types -------------------------------------------------------

interface WeldedMesh {
  /** Unique vertex positions, 3 floats per vertex. */
  vertices: Float64Array
  /** Triangle corner indices into `vertices`, 3 per triangle. */
  indices: Uint32Array
  vertexCount: number
  triangleCount: number
}

/**
 * Binary min-heap of candidate edge collapses, keyed on quadric cost.
 * Three parallel arrays rather than objects — this pushes a few hundred
 * thousand entries per call on the real hull.
 */
class CollapseHeap {
  private cost: Float64Array
  private a: Int32Array
  private b: Int32Array
  private len = 0
  topCost = 0
  topU = 0
  topV = 0

  constructor(initialCapacity: number) {
    let cap = 16
    while (cap < initialCapacity) cap <<= 1
    this.cost = new Float64Array(cap)
    this.a = new Int32Array(cap)
    this.b = new Int32Array(cap)
  }

  get size(): number {
    return this.len
  }

  private grow(): void {
    const cap = this.cost.length * 2
    const cost = new Float64Array(cap)
    const a = new Int32Array(cap)
    const b = new Int32Array(cap)
    cost.set(this.cost.subarray(0, this.len))
    a.set(this.a.subarray(0, this.len))
    b.set(this.b.subarray(0, this.len))
    this.cost = cost
    this.a = a
    this.b = b
  }

  push(c: number, u: number, v: number): void {
    if (this.len === this.cost.length) this.grow()
    const cost = this.cost
    const a = this.a
    const b = this.b
    let i = this.len++
    cost[i] = c
    a[i] = u
    b[i] = v
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (cost[parent] <= cost[i]) break
      const tc = cost[parent]
      cost[parent] = cost[i]
      cost[i] = tc
      const ta = a[parent]
      a[parent] = a[i]
      a[i] = ta
      const tb = b[parent]
      b[parent] = b[i]
      b[i] = tb
      i = parent
    }
  }

  /** Pop the cheapest entry into topCost/topU/topV (fields, not an object). */
  pop(): void {
    const cost = this.cost
    const a = this.a
    const b = this.b
    this.topCost = cost[0]
    this.topU = a[0]
    this.topV = b[0]
    const last = --this.len
    cost[0] = cost[last]
    a[0] = a[last]
    b[0] = b[last]
    let i = 0
    for (;;) {
      const l = 2 * i + 1
      const r = l + 1
      let smallest = i
      if (l < this.len && cost[l] < cost[smallest]) smallest = l
      if (r < this.len && cost[r] < cost[smallest]) smallest = r
      if (smallest === i) break
      const tc = cost[smallest]
      cost[smallest] = cost[i]
      cost[i] = tc
      const ta = a[smallest]
      a[smallest] = a[i]
      a[i] = ta
      const tb = b[smallest]
      b[smallest] = b[i]
      b[i] = tb
      i = smallest
    }
  }
}

// --- step 1: weld ---------------------------------------------------------

/**
 * Collapse STL triangles into an indexed mesh.
 *
 * STL carries no shared indices, so the same physical vertex appears once per
 * triangle that touches it. Quantise to 0.001 in array units — this file's own
 * quantum, deliberately independent of {@link checkWatertight}'s scale-free one:
 * decimation only ever runs on a mesh the solver has already accepted, and
 * changing its grid would move every published decimation number.
 */
function weldVertices(positions: Float32Array): WeldedMesh {
  const QUANT = 1000
  const occurrences = positions.length / 3
  const triCount = positions.length / 9
  // Open-addressed exact hash table over the quantised coordinate triple.
  // Same key definition as the previous string map (Math.round(x * 1000) per
  // axis, exactly equal on all three), so vertex ids and order are identical;
  // it just avoids building/allocating ~120k template strings per decimation.
  let cap = 16
  while (cap < occurrences * 2) cap <<= 1
  const mask = cap - 1
  const keyX = new Float64Array(cap)
  const keyY = new Float64Array(cap)
  const keyZ = new Float64Array(cap)
  const slotId = new Int32Array(cap).fill(-1)
  const coords: number[] = []
  const indices = new Uint32Array(occurrences)
  let next = 0

  for (let i = 0; i < positions.length; i += 9) {
    for (let c = 0; c < 3; c++) {
      const o = i + c * 3
      const x = positions[o]
      const y = positions[o + 1]
      const z = positions[o + 2]
      const qx = Math.round(x * QUANT)
      const qy = Math.round(y * QUANT)
      const qz = Math.round(z * QUANT)
      let h =
        Math.imul(qx | 0, 73856093) ^ Math.imul(qy | 0, 19349663) ^ Math.imul(qz | 0, 83492791)
      h = (h ^ (h >>> 16)) & mask
      let idx = slotId[h]
      while (idx !== -1) {
        if (keyX[h] === qx && keyY[h] === qy && keyZ[h] === qz) break
        h = (h + 1) & mask
        idx = slotId[h]
      }
      if (idx === -1) {
        idx = next++
        keyX[h] = qx
        keyY[h] = qy
        keyZ[h] = qz
        slotId[h] = idx
        coords.push(x, y, z)
      }
      indices[i / 3 + c] = idx
    }
  }

  return {
    vertices: Float64Array.from(coords),
    indices,
    vertexCount: next,
    triangleCount: triCount,
  }
}

/**
 * Fraction of triangles with a repeated corner or near-zero area.
 *
 * A mesh can pass an edge-counting watertightness check while every triangle
 * has zero area, so topology alone is not a sufficient soundness test.
 */
function countDegenerate(positions: Float32Array): number {
  const triCount = positions.length / 9
  let degenerate = 0
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i]
    const ay = positions[i + 1]
    const az = positions[i + 2]
    const ux = positions[i + 3] - ax
    const uy = positions[i + 4] - ay
    const uz = positions[i + 5] - az
    const vx = positions[i + 6] - ax
    const vy = positions[i + 7] - ay
    const vz = positions[i + 8] - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    if (Math.hypot(nx, ny, nz) < 1e-9) degenerate++
  }
  return degenerate / triCount
}

/**
 * True if every undirected edge of the welded mesh is shared by exactly two
 * triangles — a closed, consistently-oriented 2-manifold.
 *
 * This is a hard precondition. A boundary or non-manifold edge cannot be
 * collapsed without opening a permanent hole, so if the input fails here the
 * only safe answer is to solve on the original mesh.
 */
function isTwoManifold(welded: WeldedMesh): boolean {
  const { indices, triangleCount } = welded
  // Pack the edge as a single number: vertices are < 2^21 in practice, so
  // min * 2^21 + max fits comfortably in a double's exact integer range.
  // An open-addressed table instead of Map<number, number>: same counts, no
  // per-edge boxing; counts saturate at 3 since anything above 2 fails alike.
  const SHIFT = 2097152
  let cap = 16
  while (cap < triangleCount * 6) cap <<= 1
  const mask = cap - 1
  const keys = new Float64Array(cap).fill(-1)
  const counts = new Uint8Array(cap)
  for (let f = 0; f < triangleCount; f++) {
    const fo = f * 3
    for (let e = 0; e < 3; e++) {
      const u = indices[fo + e]
      const v = indices[fo + (e === 2 ? 0 : e + 1)]
      if (u === v) return false
      const key = u < v ? u * SHIFT + v : v * SHIFT + u
      const hi = Math.floor(key / 4294967296)
      const lo = key - hi * 4294967296
      let h = Math.imul(lo | 0, 0x9e3779b1) ^ Math.imul(hi | 0, 0x85ebca77)
      h = (h ^ (h >>> 16)) & mask
      while (true) {
        const k = keys[h]
        if (k === -1) {
          keys[h] = key
          counts[h] = 1
          break
        }
        if (k === key) {
          if (counts[h] < 3) counts[h]++
          break
        }
        h = (h + 1) & mask
      }
    }
  }
  for (let i = 0; i < cap; i++) {
    if (keys[i] !== -1 && counts[i] !== 2) return false
  }
  return true
}

// --- step 2: quadrics -----------------------------------------------------

/**
 * Per-vertex symmetric error quadric, one per incident triangle plane
 * (Garland–Heckbert). 10 unique entries per vertex, laid out as:
 *
 *   [a², b², c², d², 2ab, 2ac, 2ad, 2bc, 2bd, 2cd]
 *
 * for the plane `ax + by + cz + d = 0`.
 */
function buildQuadrics(welded: WeldedMesh): Float64Array {
  const { vertices: P, indices: I, triangleCount: T, vertexCount: V } = welded
  const q = new Float64Array(V * 10)

  for (let f = 0; f < T; f++) {
    const i0 = I[f * 3]
    const i1 = I[f * 3 + 1]
    const i2 = I[f * 3 + 2]
    const ax = P[i0 * 3]
    const ay = P[i0 * 3 + 1]
    const az = P[i0 * 3 + 2]
    const ux = P[i1 * 3] - ax
    const uy = P[i1 * 3 + 1] - ay
    const uz = P[i1 * 3 + 2] - az
    const vx = P[i2 * 3] - ax
    const vy = P[i2 * 3 + 1] - ay
    const vz = P[i2 * 3 + 2] - az

    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const raw = Math.hypot(nx, ny, nz)
    if (raw < 1e-12) continue // degenerate input face; contributes no plane
    nx /= raw
    ny /= raw
    nz /= raw
    const d = -(nx * ax + ny * ay + nz * az)

    // Weight each plane by its triangle area (half the normal's magnitude
    // before normalisation). Garland–Heckbert sum *area-weighted* plane
    // quadrics: an unweighted sum makes a vertex with many small incident
    // faces look far more expensive to move than one with a few large faces,
    // which blocks every collapse on a finely tessellated hull.
    const area = raw / 2

    for (let c = 0; c < 3; c++) {
      const o = I[f * 3 + c] * 10
      q[o] += area * nx * nx
      q[o + 1] += area * ny * ny
      q[o + 2] += area * nz * nz
      q[o + 3] += area * d * d
      q[o + 4] += area * 2 * nx * ny
      q[o + 5] += area * 2 * nx * nz
      q[o + 6] += area * 2 * nx * d
      q[o + 7] += area * 2 * ny * nz
      q[o + 8] += area * 2 * ny * d
      q[o + 9] += area * 2 * nz * d
    }
  }

  return q
}

/** Quadric error of point (x,y,z) against the quadric at vertex `vi`. */
function quadricErrorAt(q: Float64Array, vi: number, x: number, y: number, z: number): number {
  const o = vi * 10
  return (
    q[o] * x * x +
    q[o + 1] * y * y +
    q[o + 2] * z * z +
    q[o + 3] +
    q[o + 4] * x * y +
    q[o + 5] * x * z +
    q[o + 6] * x +
    q[o + 7] * y * z +
    q[o + 8] * y +
    q[o + 9] * z
  )
}

/**
 * Reject a collapse that would make a vertex non-manifold.
 *
 * Without this, merging two vertices that are pinched together elsewhere on
 * the hull folds two separate sheets into one point. The surface still has
 * plausible edge counts afterwards but is no longer a 2-manifold, which is
 * exactly the failure that leaves 4- and 6-fold edges behind.
 */
interface LinkScratch {
  stamp: number
  oppMark: Int32Array
  ruMark: Int32Array
  rvMark: Int32Array
}

function linkConditionOk(
  vertFaces: number[][],
  faceAlive: Uint8Array,
  indices: Uint32Array,
  u: number,
  v: number,
  scratch: LinkScratch,
): boolean {
  // The link condition (Borisov–Huang–Wang): the collapse u->v is
  // topologically safe exactly when
  //
  //     link(u) ∩ link(v)  ==  link(edge(u,v))
  //
  // where link(x) is the one-ring vertex fan around x and link(edge) is the
  // set of vertices opposite the edge in the (exactly two) faces sharing it.
  //
  // On a closed surface the intersection is therefore *just* the two opposite
  // vertices of the incident faces — nothing more. A larger intersection means
  // the two vertices are pinched together by another vertex elsewhere on the
  // hull, and merging them would weld two separate sheets into one point.
  //
  // This is the check that keeps 4- and 6-fold edges from appearing: they come
  // from exactly those pinch collapses.
  //
  // The sets are stamped arrays rather than Set objects: this runs for every
  // candidate collapse, and allocating three Sets per candidate dominated
  // decimation. The membership semantics are identical.

  if (++scratch.stamp === 0x7fffffff) {
    scratch.oppMark.fill(0)
    scratch.ruMark.fill(0)
    scratch.rvMark.fill(0)
    scratch.stamp = 1
  }
  const stamp = scratch.stamp
  const oppMark = scratch.oppMark
  const ruMark = scratch.ruMark
  const rvMark = scratch.rvMark

  // Opposite vertices of the faces that actually span this edge.
  const uFaceList = vertFaces[u]
  let opp0 = -1
  let opp1 = -1
  let oppCount = 0
  for (let j = 0; j < uFaceList.length; j++) {
    const f = uFaceList[j]
    if (!faceAlive[f]) continue
    const fo = f * 3
    const a = indices[fo]
    const b = indices[fo + 1]
    const c = indices[fo + 2]
    let opp = -1
    if ((a === u && b === v) || (b === u && a === v)) opp = c
    else if ((b === u && c === v) || (c === u && b === v)) opp = a
    else if ((c === u && a === v) || (a === u && c === v)) opp = b
    if (opp === -1 || oppMark[opp] === stamp) continue
    oppMark[opp] = stamp
    if (oppCount === 0) opp0 = opp
    else if (oppCount === 1) opp1 = opp
    oppCount++
    if (oppCount > 2) return false
  }
  // A manifold interior edge has exactly two incident faces; anything else
  // means this edge is already non-manifold and must not be collapsed.
  if (oppCount !== 2) return false

  // Mark the one-ring fans of u and v from their live incident faces.
  for (let j = 0; j < uFaceList.length; j++) {
    const f = uFaceList[j]
    if (!faceAlive[f]) continue
    const fo = f * 3
    const a = indices[fo]
    const b = indices[fo + 1]
    const c = indices[fo + 2]
    if (a !== u) ruMark[a] = stamp
    if (b !== u) ruMark[b] = stamp
    if (c !== u) ruMark[c] = stamp
  }
  const vFaceList = vertFaces[v]
  for (let j = 0; j < vFaceList.length; j++) {
    const f = vFaceList[j]
    if (!faceAlive[f]) continue
    const fo = f * 3
    const a = indices[fo]
    const b = indices[fo + 1]
    const c = indices[fo + 2]
    if (a !== v) rvMark[a] = stamp
    if (b !== v) rvMark[b] = stamp
    if (c !== v) rvMark[c] = stamp
  }

  // Both opposite vertices must be shared neighbours, and no other vertex
  // may be common to both rings.
  if (ruMark[opp0] !== stamp || rvMark[opp0] !== stamp) return false
  if (ruMark[opp1] !== stamp || rvMark[opp1] !== stamp) return false
  for (let j = 0; j < uFaceList.length; j++) {
    const f = uFaceList[j]
    if (!faceAlive[f]) continue
    const fo = f * 3
    for (let k = 0; k < 3; k++) {
      const w = indices[fo + k]
      if (w === u) continue
      if (rvMark[w] === stamp && w !== opp0 && w !== opp1) return false
    }
  }
  return true
}

/**
 * The point minimising `vᵀQv` for a merged quadric, or null if the 3×3
 * system is singular (a genuinely flat region, where the midpoint is as good
 * as anything and the solve would be ill-conditioned).
 */
function optimalPosition(q: Float64Array, o: number, out: Float64Array): boolean {
  const a11 = q[o]
  const a12 = q[o + 4]
  const a13 = q[o + 5]
  const a22 = q[o + 1]
  const a23 = q[o + 7]
  const a33 = q[o + 2]
  const b1 = -q[o + 6]
  const b2 = -q[o + 8]
  const b3 = -q[o + 9]

  const det =
    a11 * (a22 * a33 - a23 * a23) - a12 * (a12 * a33 - a23 * a13) + a13 * (a12 * a23 - a22 * a13)
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return false

  const inv = 1 / det
  const x =
    inv * (b1 * (a22 * a33 - a23 * a23) - a12 * (b2 * a33 - a23 * b3) + a13 * (b2 * a23 - a22 * b3))
  const y =
    inv * (a11 * (b2 * a33 - a23 * b3) - b1 * (a12 * a33 - a23 * a13) + a13 * (a12 * b3 - b2 * a13))
  const z =
    inv * (a11 * (a22 * b3 - b2 * a23) - a12 * (a12 * b3 - b2 * a13) + b1 * (a12 * a23 - a22 * a13))

  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false
  out[0] = x
  out[1] = y
  out[2] = z
  return true
}

// --- step 3: collapse -----------------------------------------------------

/** Do these two live vertices still share a triangle? */
function sharesFace(
  vertFaces: number[][],
  faceAlive: Uint8Array,
  indices: Uint32Array,
  u: number,
  v: number,
): boolean {
  const uf = vertFaces[u]
  for (let j = 0; j < uf.length; j++) {
    const f = uf[j]
    if (!faceAlive[f]) continue
    const fo = f * 3
    const a = indices[fo]
    const b = indices[fo + 1]
    const c = indices[fo + 2]
    if ((a === u && b === v) || (b === u && c === v) || (c === u && a === v)) return true
  }
  return false
}

/**
 * Decimate a mesh to approximately `targetTriangles` using quadric error
 * metric (QEM) edge collapse.
 *
 * Vertex clustering — the previous approach, snapping vertices to a spatial
 * grid — cannot be used here. Snapping two adjacent vertices onto the same
 * point deletes the edge between them *without* deleting the triangles around
 * it, so the surface stops being a closed 2-manifold. Volume integration
 * survives roughly (a collapsed face contributes ~0), but the waterplane
 * contour walk pairs crossings edge by edge and can no longer close: a closed
 * hull fragments into dozens of open chains and BM/GM at heel go meaningless.
 *
 * QEM collapses an edge and re-indexes the surviving faces onto the merged
 * vertex. That is a legal topological operation, so the surface stays closed
 * for the whole run and the waterplane still forms exactly one loop.
 *
 * The result is not trusted blindly — the caller verifies it with
 * {@link isMeshUsableForHydrostatics} before solving on it.
 *
 * @param positions Flat interleaved xyz Float32Array (9 values per triangle)
 * @param targetTriangles Target number of triangles
 * @param qualityFactor Collapse-cost ceiling in mm⁴ of area-weighted squared
 *        surface deviation. The quadric sums plane error weighted by
 *        triangle area, so cost has units of mm² × mm². The default is a
 *        measured operating point on the test hull: it holds displaced
 *        volume within 0.05% while reaching the requested triangle count.
 * @returns Decimated mesh as Float32Array, or the original if it cannot be
 *          simplified safely
 */
export function decimateMesh(
  positions: Float32Array,
  targetTriangles: number = DEFAULT_SOLVER_TRIANGLES,
  qualityFactor = 1e6,
): Float32Array {
  const triCount = positions.length / 9
  if (triCount <= targetTriangles) return positions // already small enough

  const welded = weldVertices(positions)
  if (welded.vertexCount < 4) return positions

  // A non-manifold input cannot be collapsed safely — any boundary edge we
  // touch becomes a permanent hole. Solve on the original instead.
  if (!isTwoManifold(welded)) return positions

  const indices = welded.indices
  const quad = buildQuadrics(welded)
  const pos = Float64Array.from(welded.vertices) // mutable as vertices move
  const V = welded.vertexCount
  const T = welded.triangleCount

  const faceAlive = new Uint8Array(T).fill(1)
  const vertFaces: number[][] = Array.from({ length: V }, () => [])
  for (let f = 0; f < T; f++) {
    vertFaces[indices[f * 3]].push(f)
    vertFaces[indices[f * 3 + 1]].push(f)
    vertFaces[indices[f * 3 + 2]].push(f)
  }

  const vertAlive = new Uint8Array(V).fill(1)
  const heap = new CollapseHeap(T * 8)

  // Absolute ceiling on area-weighted quadric cost. Not scaled by the hull's
  // diagonal: the quadric already carries the mesh's physical dimensions, so
  // a diagonal factor would let a long hull absorb far more error than a
  // short one, which is exactly backwards for a fixed surface tolerance.
  const costCeiling = qualityFactor
  const merged = new Float64Array(10)
  const linkScratch: LinkScratch = {
    stamp: 0,
    oppMark: new Int32Array(V),
    ruMark: new Int32Array(V),
    rvMark: new Int32Array(V),
  }

  // Landing point for a collapse, guarded against an ill-conditioned solve.
  //
  // The 3x3 system goes singular whenever the vertex neighbourhood is nearly
  // flat or nearly a line — common on a hull's long smooth surfaces — and then
  // v'Qv can be small at an arbitrarily distant point. Unchecked, a chain of
  // such collapses walks vertices off the hull entirely (measured: a 613 mm
  // beam became 66 m). A collapse may shorten an edge, never stretch it
  // arbitrarily, so anything further than the edge's own length is rejected in
  // favour of the midpoint, which is always a legal landing spot.
  const pickOut = new Float64Array(3)
  const optOut = new Float64Array(3)
  const pickPosition = (u: number, v: number): void => {
    const mx = (pos[u * 3] + pos[v * 3]) / 2
    const my = (pos[u * 3 + 1] + pos[v * 3 + 1]) / 2
    const mz = (pos[u * 3 + 2] + pos[v * 3 + 2]) / 2
    if (!optimalPosition(merged, 0, optOut)) {
      pickOut[0] = mx
      pickOut[1] = my
      pickOut[2] = mz
      return
    }
    const maxTravel = Math.hypot(
      pos[u * 3] - pos[v * 3],
      pos[u * 3 + 1] - pos[v * 3 + 1],
      pos[u * 3 + 2] - pos[v * 3 + 2],
    )
    if (Math.hypot(optOut[0] - mx, optOut[1] - my, optOut[2] - mz) > maxTravel) {
      pickOut[0] = mx
      pickOut[1] = my
      pickOut[2] = mz
      return
    }
    pickOut[0] = optOut[0]
    pickOut[1] = optOut[1]
    pickOut[2] = optOut[2]
  }

  const consider = (u: number, v: number): void => {
    if (u === v) return
    const uo = u * 10
    const vo = v * 10
    for (let k = 0; k < 10; k++) merged[k] = quad[uo + k] + quad[vo + k]
    pickPosition(u, v)
    const cost = quadricErrorAt(merged, 0, pickOut[0], pickOut[1], pickOut[2])
    if (Number.isFinite(cost) && cost <= costCeiling) heap.push(cost, u, v)
  }

  for (let f = 0; f < T; f++) {
    const fo = f * 3
    const i0 = indices[fo]
    const i1 = indices[fo + 1]
    const i2 = indices[fo + 2]
    consider(i0, i1)
    consider(i1, i2)
    consider(i2, i0)
  }

  let aliveTris = T
  let sinceCompact = 0

  while (aliveTris > targetTriangles && heap.size > 0) {
    heap.pop()
    if (heap.topCost > costCeiling) break
    const u = heap.topU
    const v = heap.topV
    if (!vertAlive[u] || !vertAlive[v]) continue
    if (!sharesFace(vertFaces, faceAlive, indices, u, v)) continue
    if (!linkConditionOk(vertFaces, faceAlive, indices, u, v, linkScratch)) continue

    // Merge v into u at the guarded landing point.
    const uo = u * 10
    const vo = v * 10
    for (let k = 0; k < 10; k++) merged[k] = quad[uo + k] + quad[vo + k]
    pickPosition(u, v)
    pos[u * 3] = pickOut[0]
    pos[u * 3 + 1] = pickOut[1]
    pos[u * 3 + 2] = pickOut[2]
    for (let k = 0; k < 10; k++) quad[uo + k] = merged[k]
    vertAlive[v] = 0

    // Faces spanning the collapsed edge become degenerate and are dropped —
    // this is the step clustering never performed, and it is what keeps the
    // surface closed. Every other face on v is re-pointed at u.
    const vf = vertFaces[v]
    for (let j = 0; j < vf.length; j++) {
      const f = vf[j]
      if (!faceAlive[f]) continue
      const fo = f * 3
      if (indices[fo] === u || indices[fo + 1] === u || indices[fo + 2] === u) {
        faceAlive[f] = 0
        aliveTris--
        continue
      }
      for (let k = 0; k < 3; k++) {
        if (indices[fo + k] === v) indices[fo + k] = u
      }
      vertFaces[u].push(f)
    }
    vertFaces[v] = []

    // Keep u's incident list from growing without bound.
    if (++sinceCompact > 512) {
      sinceCompact = 0
      vertFaces[u] = vertFaces[u].filter((f) => faceAlive[f])
    }

    const uf = vertFaces[u]
    for (let j = 0; j < uf.length; j++) {
      const f = uf[j]
      if (!faceAlive[f]) continue
      const fo = f * 3
      consider(u, indices[fo + 1])
      consider(u, indices[fo + 2])
      consider(u, indices[fo])
    }
  }

  const out: number[] = []
  for (let f = 0; f < T; f++) {
    if (!faceAlive[f]) continue
    for (let k = 0; k < 3; k++) {
      const vi = indices[f * 3 + k]
      out.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2])
    }
  }
  if (out.length < 9) return positions
  const result = new Float32Array(out)

  // Self-check before handing the mesh back. The caller also guards, but a
  // silently broken decimated mesh produces plausible-looking draft numbers
  // that are simply wrong, so verify here where the cause is still known.
  // Vertex welding is re-run on the output because the same vertex is now
  // referenced by more triangles than the original had.
  const verify = weldVertices(result)
  if (!isTwoManifold(verify)) return positions
  if (countDegenerate(result) / (result.length / 9) > 0.001) return positions

  return result
}
