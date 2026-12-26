import type { RefObject } from 'react'
import * as THREE from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  cameraBasisFromMatrix,
  easeOutCubic,
  interpolateDirection,
  snapDirectionForFace,
  VIEW_CUBE_FACES,
  type ViewCubeFaceId,
  viewCubeFaceTransformCss,
  viewCubeTransformCss,
} from '../lib/view-cube'

/** Visual size of the cube in CSS pixels. Compact enough to stay out of the hull's way. */
const CUBE_SIZE_PX = 64
const CUBE_HALF_PX = CUBE_SIZE_PX / 2
const SNAP_DURATION_MS = 260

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
 * Precomputed face transform strings: the cube geometry is static, only the
 * container rotates with the camera.
 */
const FACE_TRANSFORMS = new Map<ViewCubeFaceId, string>(
  VIEW_CUBE_FACES.map((face) => [face.id, viewCubeFaceTransformCss(face, CUBE_HALF_PX)]),
)

export interface ViewCubeController {
  /** Snap the camera smoothly to look straight at the chosen face. */
  snapTo(face: ViewCubeFaceId): void
  /** Advance any active snap transition and sync the cube DOM transform. */
  update(nowMs: number, cubeEl: HTMLDivElement | null): void
  /** Stop any in-progress snap transition (e.g. when the user starts orbiting). */
  cancel(): void
  /** Detach the OrbitControls start listener. */
  dispose(): void
}

/**
 * Imperative controller connecting a Three.js camera/OrbitControls pair to a
 * `ViewCube` DOM element without triggering React renders per frame.
 */
export function createViewCubeController(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
): ViewCubeController {
  let anim: {
    startMs: number
    fromDir: { x: number; y: number; z: number }
    toDir: { x: number; y: number; z: number }
    distance: number
  } | null = null
  let lastTransform = ''
  let lastEl: HTMLDivElement | null = null

  const offset = new THREE.Vector3()
  const onControlsStart = () => {
    anim = null
  }
  controls.addEventListener('start', onControlsStart)

  const applyDirection = (dir: { x: number; y: number; z: number }, distance: number) => {
    camera.position.copy(controls.target).addScaledVector(offset.set(dir.x, dir.y, dir.z), distance)
    // Bypass damping on the snap frame so the camera lands cleanly without lag.
    const prevDamping = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = prevDamping
  }

  return {
    snapTo(face) {
      offset.copy(camera.position).sub(controls.target)
      const distance = Math.max(offset.length(), 1e-3)
      const fromDir = {
        x: offset.x / distance,
        y: offset.y / distance,
        z: offset.z / distance,
      }
      const toDir = snapDirectionForFace(face)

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
    },

    update(nowMs, cubeEl) {
      if (anim) {
        const rawT = (nowMs - anim.startMs) / SNAP_DURATION_MS
        const t = Math.max(0, Math.min(1, rawT))
        const dir = interpolateDirection(anim.fromDir, anim.toDir, easeOutCubic(t))
        applyDirection(dir, anim.distance)
        if (t >= 1) anim = null
      }

      if (!cubeEl) {
        lastEl = null
        return
      }
      camera.updateMatrixWorld()
      const css = viewCubeTransformCss(cameraBasisFromMatrix(camera.matrixWorld.elements))
      if (cubeEl !== lastEl || css !== lastTransform) {
        lastEl = cubeEl
        lastTransform = css
        cubeEl.style.transform = css
      }
    },

    cancel() {
      anim = null
    },

    dispose() {
      anim = null
      controls.removeEventListener('start', onControlsStart)
    },
  }
}

interface ViewCubeProps {
  /** Ref attached to the rotating 3D cube element, updated inside the rAF loop. */
  cubeRef: RefObject<HTMLDivElement | null>
  /** Called when the user clicks one of the six faces. */
  onSelectFace: (face: ViewCubeFaceId) => void
}

/**
 * Interactive CAD-style orientation cube in the top-right corner of a 3D stage.
 *
 * Uses CSS 3D transforms over a single rotating div (no second WebGL context).
 * Face labels match the solver's frozen Z-up convention: +X = BOW, -X = STERN,
 * +Z = TOP, -Z = BOTTOM, and +Y / −Y for the beam sides.
 */
export default function ViewCube({ cubeRef, onSelectFace }: ViewCubeProps) {
  return (
    <fieldset
      className="pointer-events-none absolute right-8 top-8 z-10 m-0 min-w-0 select-none border-0 p-0"
      style={{
        width: CUBE_SIZE_PX,
        height: CUBE_SIZE_PX,
        perspective: 480,
      }}
      aria-label="Orientation cube"
    >
      <div
        ref={cubeRef}
        className="relative h-full w-full"
        style={{
          transformStyle: 'preserve-3d',
          willChange: 'transform',
        }}
      >
        {VIEW_CUBE_FACES.map((face) => {
          const isBow = face.accent === true
          return (
            <button
              key={face.id}
              type="button"
              aria-label={face.ariaLabel}
              onClick={() => onSelectFace(face.id)}
              className={`pointer-events-auto absolute inset-0 flex items-center justify-center rounded-[4px] border text-[10px] font-semibold tracking-[0.06em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent-400 ${
                isBow
                  ? 'border-accent-500/70 bg-panel-2/95 text-accent-300 hover:border-accent-400 hover:bg-accent-700/35 hover:text-ink'
                  : 'border-line-2 bg-panel/92 text-ink-2 hover:border-accent-400/80 hover:bg-panel-2 hover:text-ink'
              }`}
              style={{
                transform: FACE_TRANSFORMS.get(face.id),
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            >
              {face.label}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
