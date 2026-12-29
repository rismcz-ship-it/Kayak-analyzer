/**
 * Pure geometry, viewport, and camera math for the interactive chamfered 3D ViewCube.
 *
 * Conventions (matching `src/lib/geometry.ts`, `src/lib/viewer-conventions.ts`,
 * and `Viewer3D.tsx`):
 * - World frame is Z-up: +X = BOW, -X = STERN, +Z = TOP (deck),
 *   -Z = BOTTOM (keel).
 * - Lateral faces are labeled `RIGHT` (−Y) and `LEFT` (+Y) as fixed world-frame
 *   view directions matching a paddler facing +X with +Z up *for an un-mirrored
 *   frame*. Per `AGENTS.md`, `autoOrientToZUp()` mirrors Y on odd axis
 *   permutations, so these labels do not guarantee boat starboard/port across
 *   arbitrary STLs.
 * - Both viewers keep `camera.up = (0, 0, 1)`. To keep `OrbitControls` away
 *   from the zenith/nadir gimbal singularity (and keep BOW pointing right on
 *   screen), the snap directions for TOP and BOTTOM carry a tiny -Y tilt
 *   (0.057° off vertical).
 * - Camera transitions interpolate spherical angles (azimuth θ, polar φ) with
 *   shortest-arc wrapping and preserve the true starting azimuth so both
 *   entering and leaving TOP/BOTTOM rotate continuously and reversibly, and
 *   `BOW ↔ STERN` orbits levelly along the horizon.
 *
 * Zero React, DOM, or Three.js imports so `tests/verify-view-cube.ts` runs
 * directly under `tsx`.
 */

export interface Vec3Tuple {
  x: number
  y: number
  z: number
}

export type ViewCubeFaceId = 'bow' | 'stern' | 'left' | 'right' | 'top' | 'bottom'

export interface ViewCubeFaceSpec {
  id: ViewCubeFaceId
  label: string
  ariaLabel: string
  /** Outward unit normal in the solver's Z-up world frame. */
  normal: Vec3Tuple
  /** World direction along which the face label reads left → right. */
  textRight: Vec3Tuple
  /** World direction along which the face label reads top → bottom. */
  textDown: Vec3Tuple
  /** Subtle accent treatment on BOW so the front of the hull reads instantly. */
  accent?: boolean
}

export type ViewCubeFacetKind = 'face' | 'edge' | 'corner'

export interface ViewCubeFacet {
  id: string
  kind: ViewCubeFacetKind
  /** Present only for the 6 primary faces. */
  faceId?: ViewCubeFaceId
  /** Exact outward unit normal (also the camera snap direction for this facet). */
  normal: Vec3Tuple
  /** Ordered CCW vertices when viewed from outside along `normal`. */
  vertices: readonly Vec3Tuple[]
  /**
   * Present only for the 6 primary faces: UV coordinates paired 1:1 with
   * `vertices` so upright text maps cleanly onto the face texture.
   */
  uvs?: readonly { u: number; v: number }[]
}

export interface ViewCubeViewportRect {
  /** Left edge in CSS pixels (same for top-left DOM and bottom-left WebGL). */
  x: number
  /** Top edge in CSS pixels (DOM / pointer events). */
  topY: number
  /** Bottom edge in CSS pixels (WebGL `setViewport` / `setScissor`). */
  glY: number
  /** Square side length in CSS pixels. */
  size: number
}

/** Tiny horizontal tilt applied to TOP/BOTTOM snap directions (≈ 0.057°). */
const POLE_TILT = 1e-3

/**
 * Default chamfered cube half-extent and bevel cut depths.
 * - `CHAMFER_SIZE` cuts the 12 cube edges (flat 45° edge bevels).
 * - `CORNER_CHAMFER_SIZE` cuts the four corners of each primary face at 45°,
 *   turning every square side into an octagon and every cube corner into a
 *   hexagonal facet.
 */
export const CHAMFER_CUBE_HALF = 1.0
export const CHAMFER_SIZE = 0.22
export const CORNER_CHAMFER_SIZE = 0.22

/** Shared scissor viewport and camera constants (locked by verify-view-cube.ts). */
export const VIEW_CUBE_VIEWPORT_PX = 104
export const VIEW_CUBE_MARGIN_PX = 14
export const CUBE_CAM_FOV_DEG = 22
export const CUBE_CAM_DIST = 9.5

/**
 * The six primary faces of the ViewCube in the frozen Z-up world frame.
 * Every face satisfies `textDown × textRight = normal`.
 */
export const VIEW_CUBE_FACES: readonly ViewCubeFaceSpec[] = [
  {
    id: 'bow',
    label: 'BOW',
    ariaLabel: 'View from bow (+X)',
    normal: { x: 1, y: 0, z: 0 },
    textRight: { x: 0, y: 1, z: 0 },
    textDown: { x: 0, y: 0, z: -1 },
    accent: true,
  },
  {
    id: 'stern',
    label: 'STERN',
    ariaLabel: 'View from stern (−X)',
    normal: { x: -1, y: 0, z: 0 },
    textRight: { x: 0, y: -1, z: 0 },
    textDown: { x: 0, y: 0, z: -1 },
  },
  {
    id: 'left',
    label: 'LEFT',
    ariaLabel: 'View from left (+Y)',
    normal: { x: 0, y: 1, z: 0 },
    textRight: { x: -1, y: 0, z: 0 },
    textDown: { x: 0, y: 0, z: -1 },
  },
  {
    id: 'right',
    label: 'RIGHT',
    ariaLabel: 'View from right (−Y)',
    normal: { x: 0, y: -1, z: 0 },
    textRight: { x: 1, y: 0, z: 0 },
    textDown: { x: 0, y: 0, z: -1 },
  },
  {
    id: 'top',
    label: 'TOP',
    ariaLabel: 'View from top (+Z)',
    normal: { x: 0, y: 0, z: 1 },
    textRight: { x: 1, y: 0, z: 0 },
    textDown: { x: 0, y: -1, z: 0 },
  },
  {
    id: 'bottom',
    label: 'BOTTOM',
    ariaLabel: 'View from bottom (−Z)',
    normal: { x: 0, y: 0, z: -1 },
    textRight: { x: 1, y: 0, z: 0 },
    textDown: { x: 0, y: 1, z: 0 },
  },
] as const

export function getViewCubeFace(id: ViewCubeFaceId): ViewCubeFaceSpec {
  const face = VIEW_CUBE_FACES.find((entry) => entry.id === id)
  if (!face) throw new Error(`Unknown ViewCube face: ${id}`)
  return face
}

/**
 * Compute the single clamped top-right square rectangle shared by both WebGL
 * rendering (`x`, `glY`, `size`) and pointer hit-testing (`x`, `topY`, `size`)
 * so they never drift apart on narrow or short stages.
 */
export function computeViewCubeViewportRect(
  stageWidth: number,
  stageHeight: number,
  size: number = VIEW_CUBE_VIEWPORT_PX,
  margin: number = VIEW_CUBE_MARGIN_PX,
): ViewCubeViewportRect {
  const w = Math.max(0, stageWidth)
  const h = Math.max(0, stageHeight)
  const s = Math.max(0, Math.min(size, w, h))
  const x = Math.max(0, w - s - margin)
  const topY = Math.max(0, Math.min(margin, h - s))
  const glY = Math.max(0, h - s - topY)
  return { x, topY, glY, size: s }
}

/**
 * Map a canvas-local pointer position (CSS pixels, top-left origin) into
 * normalized device coordinates (`[-1, 1]`) for the ViewCube camera, or
 * `null` when outside the clamped ViewCube viewport rectangle.
 */
export function clientPointToCubeNdc(
  localX: number,
  localY: number,
  stageWidth: number,
  stageHeight: number,
  size: number = VIEW_CUBE_VIEWPORT_PX,
  margin: number = VIEW_CUBE_MARGIN_PX,
): { x: number; y: number } | null {
  if (stageWidth <= 0 || stageHeight <= 0 || size <= 0) return null
  const rect = computeViewCubeViewportRect(stageWidth, stageHeight, size, margin)
  if (
    localX < rect.x ||
    localX > rect.x + rect.size ||
    localY < rect.topY ||
    localY > rect.topY + rect.size
  ) {
    return null
  }
  return {
    x: ((localX - rect.x) / rect.size) * 2 - 1,
    y: -((localY - rect.topY) / rect.size) * 2 + 1,
  }
}

export function normalizeVec3(v: Vec3Tuple): Vec3Tuple {
  const len = Math.hypot(v.x, v.y, v.z)
  if (len === 0) return { x: 0, y: 0, z: 1 }
  return { x: v.x / len, y: v.y / len, z: v.z / len }
}

function addVec3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function subVec3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function scaleVec3(v: Vec3Tuple, s: number): Vec3Tuple {
  return { x: v.x * s, y: v.y * s, z: v.z * s }
}

function dotVec3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function crossVec3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

/**
 * Ensure polygon vertices wind counter-clockwise when viewed from outside
 * along `outwardNormal`.
 */
function ensureCcw(vertices: Vec3Tuple[], outwardNormal: Vec3Tuple): Vec3Tuple[] {
  if (vertices.length < 3) return vertices
  const n = crossVec3(subVec3(vertices[1], vertices[0]), subVec3(vertices[2], vertices[0]))
  if (dotVec3(n, outwardNormal) < 0) return [...vertices].reverse()
  return vertices
}

/**
 * Build the watertight 26-facet chamfered cube:
 * - 6 octagonal primary faces (squares with 45°-cut corners) spanning `±f`
 *   at distance `±halfExtent`, where `f = halfExtent - chamfer`
 * - 12 flat 45° edge chamfers setting every cube edge back cleanly
 * - 8 hexagonal corner chamfers joining the cut face corners and edge bevels
 *
 * Every facet carries its exact outward unit normal and CCW vertex winding.
 */
export function buildChamferedCubeFacets(
  halfExtent: number = CHAMFER_CUBE_HALF,
  chamfer: number = CHAMFER_SIZE,
  cornerChamfer: number = CORNER_CHAMFER_SIZE,
): ViewCubeFacet[] {
  const h = halfExtent
  const c = Math.max(0.01, Math.min(chamfer, halfExtent * 0.45))
  const f = h - c
  // Keep at least a short straight segment on each octagon side.
  const a = Math.max(0.001, Math.min(cornerChamfer, f * 0.9))
  const g = f - a
  const facets: ViewCubeFacet[] = []

  // 6 octagonal primary faces with exact upright UVs derived from textRight/textDown.
  for (const face of VIEW_CUBE_FACES) {
    const center = scaleVec3(face.normal, h)
    // CCW in (right, up) view coordinates, expressed as (right, down).
    const local: readonly (readonly [number, number])[] = [
      [-f, -g],
      [-f, g],
      [-g, f],
      [g, f],
      [f, g],
      [f, -g],
      [g, -f],
      [-g, -f],
    ]
    const vertices: Vec3Tuple[] = []
    const uvs: { u: number; v: number }[] = []
    for (const [right, down] of local) {
      vertices.push(
        addVec3(addVec3(center, scaleVec3(face.textRight, right)), scaleVec3(face.textDown, down)),
      )
      uvs.push({ u: (right + f) / (2 * f), v: (f - down) / (2 * f) })
    }
    facets.push({
      id: `face:${face.id}`,
      kind: 'face',
      faceId: face.id,
      normal: face.normal,
      vertices,
      uvs,
    })
  }

  // 12 flat 45° edge bevels (3 axis pairs × 4 sign combinations).
  const signs = [-1, 1] as const
  const makeVec = (
    axis: number,
    v: number,
    otherAxis: number,
    ov: number,
    third: number,
    tv: number,
  ) => {
    const arr = [0, 0, 0]
    arr[axis] = v
    arr[otherAxis] = ov
    arr[third] = tv
    return { x: arr[0], y: arr[1], z: arr[2] }
  }
  const axisNames = ['X', 'Y', 'Z'] as const
  const pairs: readonly [number, number, number][] = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 2, 0],
  ]

  for (const [a, b, free] of pairs) {
    for (const sa of signs) {
      for (const sb of signs) {
        const normal = normalizeVec3(makeVec(a, sa, b, sb, free, 0))
        const v0 = makeVec(a, sa * h, b, sb * f, free, -g)
        const v1 = makeVec(a, sa * h, b, sb * f, free, g)
        const v2 = makeVec(a, sa * f, b, sb * h, free, g)
        const v3 = makeVec(a, sa * f, b, sb * h, free, -g)
        facets.push({
          id: `edge:${sa > 0 ? '+' : '-'}${axisNames[a]}${sb > 0 ? '+' : '-'}${axisNames[b]}`,
          kind: 'edge',
          normal,
          vertices: ensureCcw([v0, v1, v2, v3], normal),
        })
      }
    }
  }

  // 8 hexagonal corner chamfers joining the cut face corners and edge bevels.
  for (const sx of signs) {
    for (const sy of signs) {
      for (const sz of signs) {
        const normal = normalizeVec3({ x: sx, y: sy, z: sz })
        const va = { x: sx * h, y: sy * f, z: sz * g }
        const vb = { x: sx * h, y: sy * g, z: sz * f }
        const ve = { x: sx * f, y: sy * g, z: sz * h }
        const vf = { x: sx * g, y: sy * f, z: sz * h }
        const vd = { x: sx * g, y: sy * h, z: sz * f }
        const vc = { x: sx * f, y: sy * h, z: sz * g }
        facets.push({
          id: `corner:${sx > 0 ? '+' : '-'}X${sy > 0 ? '+' : '-'}Y${sz > 0 ? '+' : '-'}Z`,
          kind: 'corner',
          normal,
          vertices: ensureCcw([va, vb, ve, vf, vd, vc], normal),
        })
      }
    }
  }

  return facets
}

/**
 * Unit camera direction (from target toward camera) for snapping to any
 * outward direction — applies `POLE_TILT` toward `-Y` only for straight
 * zenith/nadir views so `OrbitControls` stays free of its pole singularity
 * and BOW (+X) points right on TOP and BOTTOM.
 */
export function snapDirectionForNormal(normal: Vec3Tuple): Vec3Tuple {
  const n = normalizeVec3(normal)
  if (Math.hypot(n.x, n.y) < 1e-4 && Math.abs(n.z) > 0.999) {
    return normalizeVec3({ x: 0, y: -POLE_TILT, z: Math.sign(n.z) })
  }
  return n
}

export function snapDirectionForFace(id: ViewCubeFaceId): Vec3Tuple {
  return snapDirectionForNormal(getViewCubeFace(id).normal)
}

/** Smooth deceleration curve used when snapping the camera to a facet. */
export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const inv = 1 - clamped
  return 1 - inv * inv * inv
}

function wrapDeltaAngle(delta: number): number {
  let d = delta
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

/**
 * Azimuth around +Z (0 at −Y, +π/2 at +X BOW).
 * Exact poles have `hypot(x, y) ≈ 0`; normalizing them to `0` avoids
 * `atan2(0, -0) === π` and keeps them consistent with `POLE_TILT` toward −Y.
 */
function azimuthOf(v: Vec3Tuple): number {
  if (Math.hypot(v.x, v.y) < 1e-6) return 0
  return Math.atan2(v.x, -v.y)
}

/**
 * Interpolate a unit direction vector on the Z-up sphere using azimuth θ
 * (around +Z, 0 at −Y) and polar angle φ (from +Z).
 *
 * Preserving both endpoints' true azimuths guarantees:
 * - Leaving or entering TOP/BOTTOM rolls continuously with zero jump.
 * - `interpolateDirection(A, B, t)` is the exact reverse of
 *   `interpolateDirection(B, A, 1 - t)`.
 * - `BOW ↔ STERN` orbits levelly along the horizon with zero vertical dip.
 */
export function interpolateDirection(from: Vec3Tuple, to: Vec3Tuple, t: number): Vec3Tuple {
  const a = normalizeVec3(from)
  const b = normalizeVec3(to)
  const clamped = Math.max(0, Math.min(1, t))
  if (clamped === 0) return a
  if (clamped === 1) return b

  const phiA = Math.acos(Math.max(-1, Math.min(1, a.z)))
  const phiB = Math.acos(Math.max(-1, Math.min(1, b.z)))
  const thetaA = azimuthOf(a)
  const thetaB = azimuthOf(b)

  const theta = thetaA + wrapDeltaAngle(thetaB - thetaA) * clamped
  const phi = phiA + (phiB - phiA) * clamped

  const sinPhi = Math.sin(phi)
  return normalizeVec3({
    x: sinPhi * Math.sin(theta),
    y: -sinPhi * Math.cos(theta),
    z: Math.cos(phi),
  })
}
