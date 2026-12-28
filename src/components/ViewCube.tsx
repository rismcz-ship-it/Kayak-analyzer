import * as THREE from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  buildChamferedCubeFacets,
  CHAMFER_CUBE_HALF,
  CHAMFER_SIZE,
  easeOutCubic,
  interpolateDirection,
  snapDirectionForFace,
  snapDirectionForNormal,
  VIEW_CUBE_FACES,
  type ViewCubeFaceId,
  type ViewCubeFaceSpec,
  type ViewCubeFacet,
} from '../lib/view-cube'

/** Scissor viewport size and corner margin in CSS pixels. */
const VIEW_CUBE_VIEWPORT_PX = 124
const VIEW_CUBE_MARGIN_PX = 14
/** Flatter CAD-like perspective sized so cube + ring never clip at any angle. */
const CUBE_CAM_FOV_DEG = 22
const CUBE_CAM_DIST = 10.1
const SNAP_DURATION_MS = 280

/**
 * Fusion 360–inspired matte architectural grey palette.
 *
 * Uses bright neutral albedos so PBR energy conservation under the world-fixed
 * studio rig lands on airy light-to-mid silver-grey tones instead of dark muddy
 * concrete, keeping dark charcoal typography effortlessly legible.
 */
const COLOR_FACE_BG = '#e4e7eb'
const COLOR_FACE_HOVER_BG = '#c5dcf5'
const COLOR_BOW_BG = '#e7ecf2'
const COLOR_BOW_HOVER_BG = '#bdd8f7'
const COLOR_FACE_TEXT = '#2d333a'
const COLOR_FACE_TEXT_HOVER = '#0f2942'
const COLOR_BOW_TEXT = '#1d5a96'
const COLOR_EDGE_BEVEL = 0xd3d8de
const COLOR_CORNER_BEVEL = 0xc8ced6
const COLOR_BEVEL_HOVER = 0x9ec4ec
const COLOR_CREASE_LINE = 0x949ba5
const CREASE_LINE_OPACITY = 0.34

/** Subtle compass/horizon ring under the cube, anchored in the Z-up world frame. */
const RING_Z = -CHAMFER_CUBE_HALF - 0.1
const RING_INNER = 1.02
const RING_OUTER = 1.07
const RING_COLOR = 0x9aa3ad
const RING_OPACITY = 0.22
const BOW_TICK_COLOR = 0x4d9fe0
const BOW_TICK_OPACITY = 0.72

/** Face canvas resolution — 512px keeps small rotated labels crisp on HiDPI. */
const FACE_TEX_SIZE = 512

/**
 * True when motion should be skipped — either the app's own `Reduce motion`
 * setting (`:root[data-reduce-motion="true"]`) or the OS preference.
 */
function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true') {
    return true
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  return false
}

/**
 * Paint one flat, full-bleed Fusion-style cube face.
 *
 * No nested rounded button border or fake top gradient: the 3D chamfered
 * geometry and world-fixed studio lights provide natural physical depth, while
 * clean typography keeps every label legible even at oblique angles.
 */
function paintFaceCanvas(
  canvas: HTMLCanvasElement,
  face: ViewCubeFaceSpec,
  hovered: boolean,
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const size = canvas.width
  const isBow = face.accent === true

  ctx.fillStyle = isBow
    ? hovered
      ? COLOR_BOW_HOVER_BG
      : COLOR_BOW_BG
    : hovered
      ? COLOR_FACE_HOVER_BG
      : COLOR_FACE_BG
  ctx.fillRect(0, 0, size, size)

  // Very subtle outer vignette so faces settle smoothly into the bevel seam.
  const strokeW = Math.max(2, size * 0.008)
  ctx.strokeStyle = hovered ? 'rgba(29, 90, 150, 0.28)' : 'rgba(45, 51, 58, 0.12)'
  ctx.lineWidth = strokeW
  ctx.strokeRect(strokeW / 2, strokeW / 2, size - strokeW, size - strokeW)

  // Balanced uppercase label sizing across 3–6 character names.
  const len = face.label.length
  const fontSize = len >= 6 ? 94 : len === 5 ? 106 : len === 4 ? 116 : 128
  ctx.font = `600 ${fontSize}px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = hovered ? COLOR_FACE_TEXT_HOVER : isBow ? COLOR_BOW_TEXT : COLOR_FACE_TEXT
  ctx.fillText(face.label, size / 2, size / 2 + size * 0.015)
}

/** Build a BufferGeometry for a single flat CCW triangle or quad facet. */
function buildFacetGeometry(facet: ViewCubeFacet): THREE.BufferGeometry {
  const vs = facet.vertices
  const positions: number[] = []
  const uvs: number[] = []

  const pushVert = (i: number) => {
    positions.push(vs[i].x, vs[i].y, vs[i].z)
    if (facet.uvs) {
      uvs.push(facet.uvs[i].u, facet.uvs[i].v)
    } else {
      uvs.push(0, 0)
    }
  }

  for (let i = 1; i < vs.length - 1; i++) {
    pushVert(0)
    pushVert(i)
    pushVert(i + 1)
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geom.computeVertexNormals()
  return geom
}

interface FacetEntry {
  facet: ViewCubeFacet
  mesh: THREE.Mesh
  setHovered: (hovered: boolean) => void
  dispose: () => void
}

export interface ViewCubeController {
  /** Snap smoothly to one of the six primary face views. */
  snapTo(face: ViewCubeFaceId): void
  /** Advance any active camera snap animation and sync the cube camera. */
  update(nowMs: number): void
  /** Draw the ViewCube into the top-right corner of `renderer`. */
  render(viewportWidth: number, viewportHeight: number): void
  /** Show or hide the cube (and disable hit-testing when hidden). */
  setVisible(visible: boolean): void
  /** Cancel any in-flight camera snap (e.g. when Fit view is clicked). */
  cancel(): void
  /** Release all GPU resources and DOM/controls listeners. */
  dispose(): void
}

/**
 * Shared-renderer Fusion-inspired chamfered 3D ViewCube controller.
 *
 * Uses the viewer's existing WebGL canvas via `setViewport` + `setScissor` +
 * `clearDepth()` (no extra WebGL context). World-fixed studio lighting shades
 * each face naturally as the user orbits — TOP stays bright, side faces stay
 * distinct mid-grey, and underside cools into soft shadow — grounded over a
 * minimal Z-up ring with a subtle +X bow marker.
 */
export function createViewCubeController(
  renderer: THREE.WebGLRenderer,
  mainCamera: THREE.PerspectiveCamera,
  controls: OrbitControls,
): ViewCubeController {
  const cubeScene = new THREE.Scene()
  const cubeCamera = new THREE.PerspectiveCamera(CUBE_CAM_FOV_DEG, 1, 0.1, 40)
  cubeCamera.up.set(0, 0, 1)

  // World-fixed studio rig (never rotated with the camera) so each face keeps
  // a natural, physically consistent brightness as the user orbits around it.
  const ambient = new THREE.AmbientLight(0xffffff, 0.55)
  const hemi = new THREE.HemisphereLight(0xf8fafc, 0x6b7280, 1.45)
  const key = new THREE.DirectionalLight(0xfffdf9, 1.15)
  key.position.set(3.2, -4.0, 5.5)
  const fill = new THREE.DirectionalLight(0xe6f0fa, 0.45)
  fill.position.set(-4.5, 3.0, 1.2)
  cubeScene.add(ambient, hemi, key, fill)

  // Subtle Z-up reference ring beneath the cube (Fusion compass feel, minimal).
  const ringGeom = new THREE.RingGeometry(RING_INNER, RING_OUTER, 64)
  const ringMat = new THREE.MeshBasicMaterial({
    color: RING_COLOR,
    transparent: true,
    opacity: RING_OPACITY,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
  const ringMesh = new THREE.Mesh(ringGeom, ringMat)
  ringMesh.position.z = RING_Z
  cubeScene.add(ringMesh)

  // Small forward arrow pointing along +X (BOW) on the ring.
  const tickShape = new THREE.Shape()
  tickShape.moveTo(RING_OUTER + 0.15, 0)
  tickShape.lineTo(RING_OUTER + 0.02, 0.075)
  tickShape.lineTo(RING_OUTER + 0.02, -0.075)
  tickShape.closePath()
  const tickGeom = new THREE.ShapeGeometry(tickShape)
  const tickMat = new THREE.MeshBasicMaterial({
    color: BOW_TICK_COLOR,
    transparent: true,
    opacity: BOW_TICK_OPACITY,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
  const tickMesh = new THREE.Mesh(tickGeom, tickMat)
  tickMesh.position.z = RING_Z + 0.002
  cubeScene.add(tickMesh)

  const facets = buildChamferedCubeFacets(CHAMFER_CUBE_HALF, CHAMFER_SIZE)
  const entries: FacetEntry[] = []
  const hitMeshes: THREE.Mesh[] = []
  const linePositions: number[] = []
  const seenEdges = new Set<string>()
  const edgeKey = (
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number },
  ) => {
    const q = (v: number) => Math.round(v * 1000)
    const ka = `${q(a.x)},${q(a.y)},${q(a.z)}`
    const kb = `${q(b.x)},${q(b.y)},${q(b.z)}`
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
  }
  const faceById = new Map<ViewCubeFaceId, ViewCubeFaceSpec>(
    VIEW_CUBE_FACES.map((face) => [face.id, face]),
  )

  for (const facet of facets) {
    const geom = buildFacetGeometry(facet)

    const vs = facet.vertices
    for (let i = 0; i < vs.length; i++) {
      const a = vs[i]
      const b = vs[(i + 1) % vs.length]
      const keyStr = edgeKey(a, b)
      if (!seenEdges.has(keyStr)) {
        seenEdges.add(keyStr)
        linePositions.push(a.x, a.y, a.z, b.x, b.y, b.z)
      }
    }

    if (facet.kind === 'face' && facet.faceId) {
      const spec = faceById.get(facet.faceId)
      if (!spec) {
        geom.dispose()
        continue
      }
      const canvas = document.createElement('canvas')
      canvas.width = FACE_TEX_SIZE
      canvas.height = FACE_TEX_SIZE
      paintFaceCanvas(canvas, spec, false)

      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())

      const mat = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.88,
        metalness: 0.0,
      })
      const mesh = new THREE.Mesh(geom, mat)
      mesh.userData.facetIndex = entries.length
      cubeScene.add(mesh)
      hitMeshes.push(mesh)

      entries.push({
        facet,
        mesh,
        setHovered(hovered) {
          paintFaceCanvas(canvas, spec, hovered)
          texture.needsUpdate = true
        },
        dispose() {
          geom.dispose()
          mat.dispose()
          texture.dispose()
        },
      })
    } else {
      const baseColor = facet.kind === 'edge' ? COLOR_EDGE_BEVEL : COLOR_CORNER_BEVEL
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.84,
        metalness: 0.02,
      })
      const mesh = new THREE.Mesh(geom, mat)
      mesh.userData.facetIndex = entries.length
      cubeScene.add(mesh)
      hitMeshes.push(mesh)

      entries.push({
        facet,
        mesh,
        setHovered(hovered) {
          mat.color.setHex(hovered ? COLOR_BEVEL_HOVER : baseColor)
        },
        dispose() {
          geom.dispose()
          mat.dispose()
        },
      })
    }
  }

  // Hairline deduplicated bevel edges — soft enough that lighting leads.
  const creaseGeom = new THREE.BufferGeometry()
  creaseGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3))
  const creaseMat = new THREE.LineBasicMaterial({
    color: COLOR_CREASE_LINE,
    transparent: true,
    opacity: CREASE_LINE_OPACITY,
  })
  const creaseLines = new THREE.LineSegments(creaseGeom, creaseMat)
  creaseLines.scale.setScalar(1.0015)
  cubeScene.add(creaseLines)

  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const dirVec = new THREE.Vector3()

  let visible = true
  let hoveredIndex: number | null = null
  let anim: {
    startMs: number
    fromDir: { x: number; y: number; z: number }
    toDir: { x: number; y: number; z: number }
    distance: number
  } | null = null

  const dom = renderer.domElement
  let lastViewportW = 0
  let lastViewportH = 0
  let pendingClickIndex: number | null = null

  const setHovered = (nextIndex: number | null) => {
    if (hoveredIndex === nextIndex) return
    if (hoveredIndex !== null) entries[hoveredIndex]?.setHovered(false)
    hoveredIndex = nextIndex
    if (hoveredIndex !== null) entries[hoveredIndex]?.setHovered(true)
    dom.style.cursor = hoveredIndex !== null ? 'pointer' : ''
  }

  const syncCubeCamera = () => {
    dirVec.copy(mainCamera.position).sub(controls.target)
    if (dirVec.lengthSq() < 1e-8) dirVec.set(1, -1.1, 0.55)
    dirVec.normalize()

    cubeCamera.position.copy(dirVec).multiplyScalar(CUBE_CAM_DIST)
    cubeCamera.up.set(0, 0, 1)
    cubeCamera.lookAt(0, 0, 0)
    cubeCamera.updateMatrixWorld()
  }

  const applyDirection = (dir: { x: number; y: number; z: number }, distance: number) => {
    mainCamera.position
      .copy(controls.target)
      .addScaledVector(dirVec.set(dir.x, dir.y, dir.z), distance)
    const prevDamping = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = prevDamping
  }

  const startSnap = (targetDir: { x: number; y: number; z: number }) => {
    dirVec.copy(mainCamera.position).sub(controls.target)
    const distance = Math.max(dirVec.length(), 1e-3)
    const fromDir = {
      x: dirVec.x / distance,
      y: dirVec.y / distance,
      z: dirVec.z / distance,
    }
    const toDir = snapDirectionForNormal(targetDir)

    if (prefersReducedMotion()) {
      anim = null
      applyDirection(toDir, distance)
      return
    }

    anim = {
      startMs: performance.now(),
      fromDir,
      toDir,
      distance,
    }
  }

  /** Raycast a client pointer position against the top-right ViewCube viewport. */
  const pickFacetIndex = (clientX: number, clientY: number): number | null => {
    if (!visible || lastViewportW <= 0 || lastViewportH <= 0) return null
    const rect = dom.getBoundingClientRect()
    const lx = clientX - rect.left
    const ly = clientY - rect.top
    const vx = rect.width - VIEW_CUBE_VIEWPORT_PX - VIEW_CUBE_MARGIN_PX
    const vy = VIEW_CUBE_MARGIN_PX
    if (lx < vx || lx > vx + VIEW_CUBE_VIEWPORT_PX || ly < vy || ly > vy + VIEW_CUBE_VIEWPORT_PX) {
      return null
    }
    ndc.x = ((lx - vx) / VIEW_CUBE_VIEWPORT_PX) * 2 - 1
    ndc.y = -((ly - vy) / VIEW_CUBE_VIEWPORT_PX) * 2 + 1
    raycaster.setFromCamera(ndc, cubeCamera)
    const hits = raycaster.intersectObjects(hitMeshes, false)
    if (hits.length === 0) return null
    const idx = hits[0].object.userData.facetIndex
    return typeof idx === 'number' ? idx : null
  }

  const onControlsStart = () => {
    anim = null
  }
  const onPointerMove = (e: PointerEvent) => {
    setHovered(pickFacetIndex(e.clientX, e.clientY))
  }
  const onPointerLeave = () => {
    pendingClickIndex = null
    setHovered(null)
  }
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const idx = pickFacetIndex(e.clientX, e.clientY)
    if (idx === null) return
    pendingClickIndex = idx
    e.stopImmediatePropagation()
    e.preventDefault()
  }
  const onPointerUp = (e: PointerEvent) => {
    if (pendingClickIndex === null) return
    const idx = pickFacetIndex(e.clientX, e.clientY)
    const clicked = pendingClickIndex
    pendingClickIndex = null
    if (idx === clicked) {
      e.stopImmediatePropagation()
      startSnap(entries[clicked].facet.normal)
    }
  }

  controls.addEventListener('start', onControlsStart)
  dom.addEventListener('pointermove', onPointerMove)
  dom.addEventListener('pointerleave', onPointerLeave)
  dom.addEventListener('pointerdown', onPointerDown, true)
  dom.addEventListener('pointerup', onPointerUp, true)

  syncCubeCamera()

  return {
    snapTo(face) {
      startSnap(snapDirectionForFace(face))
    },

    update(nowMs) {
      if (anim) {
        const rawT = (nowMs - anim.startMs) / SNAP_DURATION_MS
        const t = Math.max(0, Math.min(1, rawT))
        const dir = interpolateDirection(anim.fromDir, anim.toDir, easeOutCubic(t))
        applyDirection(dir, anim.distance)
        if (t >= 1) anim = null
      }
      syncCubeCamera()
    },

    render(viewportWidth, viewportHeight) {
      lastViewportW = viewportWidth
      lastViewportH = viewportHeight
      if (!visible || viewportWidth <= 0 || viewportHeight <= 0) return

      const prevAutoClear = renderer.autoClear
      const vx = Math.max(0, viewportWidth - VIEW_CUBE_VIEWPORT_PX - VIEW_CUBE_MARGIN_PX)
      const vy = Math.max(0, viewportHeight - VIEW_CUBE_VIEWPORT_PX - VIEW_CUBE_MARGIN_PX)

      renderer.autoClear = false
      renderer.setScissorTest(true)
      renderer.setViewport(vx, vy, VIEW_CUBE_VIEWPORT_PX, VIEW_CUBE_VIEWPORT_PX)
      renderer.setScissor(vx, vy, VIEW_CUBE_VIEWPORT_PX, VIEW_CUBE_VIEWPORT_PX)
      renderer.clearDepth()
      renderer.render(cubeScene, cubeCamera)
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, viewportWidth, viewportHeight)
      renderer.autoClear = prevAutoClear
    },

    setVisible(next) {
      visible = next
      if (!next) {
        pendingClickIndex = null
        setHovered(null)
      }
    },

    cancel() {
      anim = null
    },

    dispose() {
      anim = null
      pendingClickIndex = null
      setHovered(null)
      controls.removeEventListener('start', onControlsStart)
      dom.removeEventListener('pointermove', onPointerMove)
      dom.removeEventListener('pointerleave', onPointerLeave)
      dom.removeEventListener('pointerdown', onPointerDown, true)
      dom.removeEventListener('pointerup', onPointerUp, true)
      for (const entry of entries) entry.dispose()
      creaseGeom.dispose()
      creaseMat.dispose()
      ringGeom.dispose()
      ringMat.dispose()
      tickGeom.dispose()
      tickMat.dispose()
    },
  }
}

interface ViewCubeA11yProps {
  onSelectFace: (face: ViewCubeFaceId) => void
}

/**
 * Screen-reader and keyboard controls mirroring the six primary faces of the
 * chamfered WebGL ViewCube. Visually hidden so the canvas carries the artwork.
 */
export default function ViewCubeA11y({ onSelectFace }: ViewCubeA11yProps) {
  return (
    <fieldset className="sr-only" aria-label="Orientation cube">
      {VIEW_CUBE_FACES.map((face) => (
        <button key={face.id} type="button" onClick={() => onSelectFace(face.id)}>
          {face.ariaLabel}
        </button>
      ))}
    </fieldset>
  )
}
