/**
 * Pure geometry and camera math for the interactive 3D ViewCube overlay.
 *
 * Conventions (matching `src/lib/geometry.ts`, `src/lib/viewer-conventions.ts`,
 * and `Viewer3D.tsx`):
 * - World frame is Z-up: +X = BOW, -X = STERN, Y = beam, +Z = TOP (deck),
 *   -Z = BOTTOM (keel).
 * - Lateral faces are labeled `+Y` and `−Y` (never PORT/STBD):
 *   `autoOrientToZUp()` mirrors Y on odd axis permutations, so left/right is
 *   not stable across uploads.
 * - Both viewers keep `camera.up = (0, 0, 1)`. To keep `OrbitControls` away
 *   from the zenith/nadir gimbal singularity (and keep BOW pointing right on
 *   screen), the snap directions for TOP and BOTTOM carry a tiny -Y tilt
 *   (0.057° off vertical) — invisible visually, exact for OrbitControls.
 *
 * CSS 3D handedness:
 * - Screen/CSS coordinates are (+x right, +y down, +z out of screen).
 * - A camera basis (right R, up U, back B) maps world vectors into CSS space
 *   via rows [R, -U, B], which has det = -1.
 * - Each face's natural orientation [T_right, T_down, N] also has det = -1.
 * - Inserting the fixed reflection S = diag(1, -1, 1) (where S = S^-1) makes
 *   BOTH the cube transform `M_cube = M_view * S` AND every face transform
 *   `M_face = S * [T_right, T_down, N]` proper rotations (det = +1) while
 *   keeping `M_cube * M_face = M_view * [T_right, T_down, N]`. When the camera
 *   looks straight at any face, the product is the exact 3x3 identity so text
 *   is always upright and un-mirrored.
 *
 * Zero React, DOM, or Three.js imports so `tests/verify-view-cube.ts` runs
 * directly under `tsx`.
 */

export interface Vec3Tuple {
  x: number
  y: number
  z: number
}

export type ViewCubeFaceId = 'bow' | 'stern' | 'pos-y' | 'neg-y' | 'top' | 'bottom'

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
  /**
   * Subtle emphasis on the bow face so the user can spot the front of the hull
   * at a glance from any 3/4 view.
   */
  accent?: boolean
}

export interface CameraBasis {
  /** Camera local +X (screen right), unit vector in world space. */
  right: Vec3Tuple
  /** Camera local +Y (screen up), unit vector in world space. */
  up: Vec3Tuple
  /** Camera local +Z (from target toward camera), unit vector in world space. */
  back: Vec3Tuple
}

/** Tiny horizontal tilt applied to TOP/BOTTOM snap directions (≈ 0.057°). */
const POLE_TILT = 1e-3

/**
 * The six faces of the ViewCube in the frozen Z-up hull frame.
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
    id: 'pos-y',
    label: '+Y',
    ariaLabel: 'View from +Y side',
    normal: { x: 0, y: 1, z: 0 },
    textRight: { x: -1, y: 0, z: 0 },
    textDown: { x: 0, y: 0, z: -1 },
  },
  {
    id: 'neg-y',
    label: '−Y',
    ariaLabel: 'View from −Y side',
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

export function normalizeVec3(v: Vec3Tuple): Vec3Tuple {
  const len = Math.hypot(v.x, v.y, v.z)
  if (len === 0) return { x: 0, y: 0, z: 1 }
  return { x: v.x / len, y: v.y / len, z: v.z / len }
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
 * Unit camera direction (from target toward camera) for snapping to a face.
 * Keeps `camera.up = (0, 0, 1)` intact across all six views without hitting
 * `OrbitControls`' zenith/nadir singularity: both TOP and BOTTOM tilt by
 * `POLE_TILT` toward `-Y` so BOW (+X) stays on the right side of the screen.
 */
export function snapDirectionForFace(id: ViewCubeFaceId): Vec3Tuple {
  const face = getViewCubeFace(id)
  if (id === 'top') return normalizeVec3({ x: 0, y: -POLE_TILT, z: 1 })
  if (id === 'bottom') return normalizeVec3({ x: 0, y: -POLE_TILT, z: -1 })
  return normalizeVec3(face.normal)
}

/**
 * Extract the camera's world-space orthonormal basis from a column-major 4×4
 * `camera.matrixWorld.elements` array.
 */
export function cameraBasisFromMatrix(elements: ArrayLike<number>): CameraBasis {
  return {
    right: { x: elements[0], y: elements[1], z: elements[2] },
    up: { x: elements[4], y: elements[5], z: elements[6] },
    back: { x: elements[8], y: elements[9], z: elements[10] },
  }
}

/**
 * Build a column-major 4×4 matrix (16 numbers, CSS `matrix3d` order) for the
 * rotating cube container given the camera's world-space basis.
 *
 * Equal to `rows([right, -up, back]) * diag(1, -1, 1)` so `det = +1`.
 */
export function viewCubeMatrix3d(basis: CameraBasis): number[] {
  const { right: r, up: u, back: b } = basis
  return [
    // Column 0 (+X, unchanged by S)
    r.x,
    -u.x,
    b.x,
    0,
    // Column 1 (+Y, negated by S)
    -r.y,
    u.y,
    -b.y,
    0,
    // Column 2 (+Z, unchanged by S)
    r.z,
    -u.z,
    b.z,
    0,
    // Column 3 (translation)
    0,
    0,
    0,
    1,
  ]
}

/**
 * Build a column-major 4×4 matrix (16 numbers, CSS `matrix3d` order) for one
 * face of the cube, shifted outward by `halfSize` pixels along its normal.
 *
 * Equal to `diag(1, -1, 1) * cols([textRight, textDown, normal])` so `det = +1`.
 */
export function viewCubeFaceMatrix3d(face: ViewCubeFaceSpec, halfSize: number): number[] {
  const { textRight: tr, textDown: td, normal: n } = face
  return [
    // Column 0 (local +x -> S * textRight)
    tr.x,
    -tr.y,
    tr.z,
    0,
    // Column 1 (local +y -> S * textDown)
    td.x,
    -td.y,
    td.z,
    0,
    // Column 2 (local +z -> S * normal)
    n.x,
    -n.y,
    n.z,
    0,
    // Column 3 (translation along S * normal)
    n.x * halfSize,
    -n.y * halfSize,
    n.z * halfSize,
    1,
  ]
}

function fmtMatrixNum(value: number): string {
  // Snap tiny floating-point noise to 0 so CSS strings stay compact and stable.
  if (Math.abs(value) < 1e-6) return '0'
  return value.toFixed(6).replace(/\.?0+$/, '')
}

export function formatMatrix3d(m: readonly number[]): string {
  return `matrix3d(${m.map(fmtMatrixNum).join(',')})`
}

export function viewCubeTransformCss(basis: CameraBasis): string {
  return formatMatrix3d(viewCubeMatrix3d(basis))
}

export function viewCubeFaceTransformCss(face: ViewCubeFaceSpec, halfSize: number): string {
  return formatMatrix3d(viewCubeFaceMatrix3d(face, halfSize))
}

/** Smooth deceleration curve used when snapping the camera to a cube face. */
export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const inv = 1 - clamped
  return 1 - inv * inv * inv
}

/**
 * Spherical linear interpolation between two unit direction vectors.
 * When `from` and `to` are nearly antipodal (e.g. BOW ↔ STERN), rotates around
 * a horizontal axis perpendicular to `from` and world +Z so the horizon stays
 * level instead of flipping through the zenith.
 */
export function interpolateDirection(from: Vec3Tuple, to: Vec3Tuple, t: number): Vec3Tuple {
  const a = normalizeVec3(from)
  const b = normalizeVec3(to)
  const clamped = Math.max(0, Math.min(1, t))
  if (clamped === 0) return a
  if (clamped === 1) return b

  const cosTheta = Math.max(-1, Math.min(1, dotVec3(a, b)))

  // Nearly identical: normalized linear blend avoids dividing by ~0.
  if (cosTheta > 0.9999) {
    return normalizeVec3({
      x: a.x + (b.x - a.x) * clamped,
      y: a.y + (b.y - a.y) * clamped,
      z: a.z + (b.z - a.z) * clamped,
    })
  }

  // Nearly antipodal: orbit around the level side axis (keeping Z upright).
  if (cosTheta < -0.9999) {
    const worldUp: Vec3Tuple = { x: 0, y: 0, z: 1 }
    let tangent = crossVec3(worldUp, a)
    const tangentLen = Math.hypot(tangent.x, tangent.y, tangent.z)
    if (tangentLen < 1e-4) {
      tangent = { x: 1, y: 0, z: 0 }
    } else {
      tangent = {
        x: tangent.x / tangentLen,
        y: tangent.y / tangentLen,
        z: tangent.z / tangentLen,
      }
    }
    const angle = Math.PI * clamped
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    return normalizeVec3({
      x: a.x * c + tangent.x * s,
      y: a.y * c + tangent.y * s,
      z: a.z * c + tangent.z * s,
    })
  }

  const theta = Math.acos(cosTheta)
  const sinTheta = Math.sin(theta)
  const wA = Math.sin((1 - clamped) * theta) / sinTheta
  const wB = Math.sin(clamped * theta) / sinTheta
  return normalizeVec3({
    x: a.x * wA + b.x * wB,
    y: a.y * wA + b.y * wB,
    z: a.z * wA + b.z * wB,
  })
}
