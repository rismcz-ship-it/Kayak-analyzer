import {
  type DragEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { BufferAttribute, BufferGeometry } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import {
  analyzeMesh,
  autoOrientToZUp,
  centerToOrigin,
  computeBounds,
  type MeshStats,
  rescalePositions,
  type ScaleAdvice,
  scaleAdviceFor,
} from '../lib/geometry'
import { isDesktop, pickStl, readStlBytes } from '../lib/host'
import { SECURE_CONTEXT_ERROR, sha256Hex } from '../lib/model-hash'

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024 // 25 MB cap, in-memory only

/** One phrasing for the cap, so the dialog path and the parse path agree. */
function tooLarge(name: string, sizeBytes: number): string {
  return `${name} is ${(sizeBytes / 1024 / 1024).toFixed(1)} MB — limit is 25 MB`
}

/**
 * Unique per loaded mesh. `Date.now()` collides for two loads in the same
 * millisecond, which reused a React key; a counter cannot. The key only forces
 * the viewer to remount (its mount effect is keyed on the geometry), so this is
 * tidiness rather than a bug fix — but it is free.
 */
let nextMeshId = 1

export interface LoadedMesh {
  id: number
  fileName: string
  sizeBytes: number
  geometry: BufferGeometry
  stats: MeshStats
  orientNote: string
  /** Unit sanity flag from the oriented bounds; undefined when nothing is off. */
  scaleAdvice?: ScaleAdvice
  /**
   * SHA-256 (lowercase hex) of the file's RAW bytes, computed at load before
   * orientation or centring. The mesh's identity: it survives the ×1000
   * rescale (same file, corrected units) and identifies re-picks. EMPTY when
   * the page could not hash (no `crypto.subtle` - a plain-http host, an older
   * runtime): the load still completes, because the viewer and the solve do
   * not need the hash; only a run export does, and it refuses to be written
   * without one.
   */
  sha256Hex: string
}

/**
 * Rebuild a mesh at a new scale, for the explicit "Apply ×1000" path only.
 *
 * The position array is copied into a fresh buffer and a new geometry built from
 * it: rescaling the viewer's own array in place would rewrite the buffer it is
 * drawing from, mid-frame, and the new `id` remounts the viewer (its `key`).
 */
export function rescaleMesh(mesh: LoadedMesh, factor: number): LoadedMesh {
  const scaled = rescalePositions(
    mesh.geometry.getAttribute('position').array as Float32Array,
    factor,
  )
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(scaled, 3))
  geometry.computeVertexNormals()
  const stats = analyzeMesh(scaled)
  const fresh = scaleAdviceFor(stats.bounds.size)
  return {
    id: nextMeshId++,
    fileName: mesh.fileName,
    sizeBytes: mesh.sizeBytes,
    geometry,
    stats,
    // The rescaled mesh is mm by construction, so re-offering the ×1000 button
    // would be advice about a mesh this user has already corrected. `small` and
    // `large` describe the resulting geometry itself and are worth keeping: a
    // 0.9 m file really is a 900 mm hull after the conversion, and that is too
    // short for a boat.
    scaleAdvice: fresh?.kind === 'metres' ? undefined : fresh,
    orientNote: `${mesh.orientNote} · ×${factor} applied to reach mm`,
    // The hash describes the file, not the vertices: the user correcting the
    // units of the same STL must not change its identity.
    sha256Hex: mesh.sha256Hex,
  }
}

/**
 * What a parent can do to a mounted Upload: open the OS file picker itself.
 *
 * Compare's "Replace STL" uses it so the picker comes up on that one click,
 * instead of emptying the slot first and asking for another click on a drop
 * zone. React 19 passes `ref` straight to a function component, so this is a
 * plain prop rather than `forwardRef`.
 */
export interface UploadHandle {
  open: () => void
}

interface UploadProps {
  onLoaded: (mesh: LoadedMesh) => void
  compact?: boolean
  /**
   * How the picker is presented.
   *
   * `stage` is the Analyze tab's empty-state drop card; `compact` is the
   * Compare slot's small drop target; `hidden` renders only the file input, so
   * a parent can own the trigger (the Analyze foot bar's "Replace STL") while
   * this component keeps the parse pipeline and the status report.
   */
  variant?: 'stage' | 'compact' | 'hidden'
  /** Overrides the stage / compact prompt wording. */
  prompt?: string
  /**
   * The stage card's Browse button, on by default.
   *
   * The Compare stage draws the same card with the button OFF: that tab loads
   * its hulls through the slots in its side panel, and a second Browse control
   * on the stage read as a second front door to a tab whose uploads all happen
   * in the panel. Dropping a file on the card still works either way - it
   * fills the first empty slot.
   */
  withBrowse?: boolean
  /**
   * The Settings page's models folder, handed to the native STL dialog as its
   * start folder. Empty means the system default, which is what the
   * no-argument `pickStl` gives.
   */
  modelsPath?: string
  ref?: Ref<UploadHandle>
  /**
   * What the component is doing, for a parent that cannot show the component
   * itself.
   *
   * Compare's "Replace STL" mounts the picker behind a `display:none`
   * wrapper, so the button's own "Parsing…" and error text are invisible: a
   * file that failed to parse would vanish without a word. A parent that
   * mounts the Upload out of sight reports its state here instead.
   */
  onStatus?: (status: { busy: boolean; error: string | null }) => void
}

export default function Upload({
  onLoaded,
  compact = false,
  variant,
  prompt,
  withBrowse = true,
  modelsPath = '',
  ref,
  onStatus,
}: UploadProps) {
  const mode = variant ?? (compact ? 'compact' : 'stage')
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * Report the component's state to a parent that cannot show the component.
   *
   * The report is guarded by the last one sent, so a parent whose callback is
   * rebuilt on every render is not called back on every render — which would
   * be a render loop for a parent that stores the report in state.
   */
  const reportedRef = useRef<{ busy: boolean; error: string | null } | null>(null)
  useEffect(() => {
    if (!onStatus) return
    const last = reportedRef.current
    if (last && last.busy === busy && last.error === error) return
    reportedRef.current = { busy, error }
    onStatus({ busy, error })
  }, [busy, error, onStatus])

  /**
   * The parse pipeline, taking BYTES.
   *
   * One path for both ways a file arrives: a browser tab's drop or `<input
   * type="file">` (below), and the desktop's native dialog plus the shell's
   * `read_stl_bytes`. Both hand it the same three facts — name, byte length,
   * bytes — so the hash, the orientation and the stats cannot behave
   * differently on the two shells, and there is only one copy of the parsing
   * to keep correct.
   */
  const handleStl = useCallback(
    async (name: string, sizeBytes: number, buffer: ArrayBuffer) => {
      if (!name.toLowerCase().endsWith('.stl')) {
        setError(`${name} is not an .stl file`)
        return
      }
      if (sizeBytes > MAX_UPLOAD_BYTES) {
        setError(tooLarge(name, sizeBytes))
        return
      }
      setError(null)
      setBusy(true)
      try {
        // Identity of the RAW bytes, before any pipeline step can rewrite
        // them. Best-effort: a page that cannot hash still loads its mesh -
        // the viewer, the solve and the form never read the hash - and
        // carries '' with an error line rather than failing the load over a
        // capability only the export needs. A different hashing failure still
        // aborts here, as before. An empty hash is refused by the run export,
        // which cannot describe a mesh it cannot identify.
        let hash = ''
        try {
          hash = await sha256Hex(buffer)
        } catch (err) {
          if (err instanceof Error && err.message !== SECURE_CONTEXT_ERROR) throw err
          setError(`Loaded without a model hash: ${SECURE_CONTEXT_ERROR}`)
        }
        const geometry = new STLLoader().parse(buffer) // non-indexed, mm units

        const positions = geometry.getAttribute('position').array as Float32Array

        // Auto-orient on load: longest → X (length), middle → Y (beam), shortest → Z (depth).
        // Detects keel-up and flips Z for deck-up. Rotates bow to +X via volume centroid.
        const orientNote = autoOrientToZUp(positions)

        // Center at origin so the model loads in view.
        const preCenter = computeBounds(positions).center
        centerToOrigin(positions)
        geometry.computeVertexNormals()

        const stats = analyzeMesh(positions)
        const scaleAdvice = scaleAdviceFor(stats.bounds.size)
        // The centring offsets are in the FILE's units. mm is the only one the
        // app can vouch for, and only when the bounds raise no flag; `metres`
        // names its own unit, and the rest are labelled unresolved instead of
        // quietly mislabelled mm.
        const unit =
          scaleAdvice === undefined ? 'mm' : scaleAdvice.kind === 'metres' ? 'm' : 'file units'
        const fullNote = `${orientNote} · centered by (${(-preCenter.x).toFixed(1)}, ${(-preCenter.y).toFixed(1)}, ${(-preCenter.z).toFixed(1)}) ${unit}`
        onLoaded({
          id: nextMeshId++,
          fileName: name,
          sizeBytes,
          geometry,
          stats,
          scaleAdvice,
          orientNote: fullNote,
          sha256Hex: hash,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : 'unknown error'
        // A secure-context refusal is about the page, not this file: "Could not
        // parse" would send the user hunting a corrupt STL that parses fine.
        setError(message === SECURE_CONTEXT_ERROR ? message : `Could not parse ${name}: ${message}`)
      } finally {
        setBusy(false)
      }
    },
    [onLoaded],
  )

  /**
   * The browser tab's own entry: read the chosen file's bytes, then hand them to
   * the one pipeline. Reading the bytes is the only step that differs between
   * the shells, so it lives here rather than in `handleStl`.
   */
  const handleFile = useCallback(
    async (file: File) => {
      try {
        await handleStl(file.name, file.size, await file.arrayBuffer())
      } catch (err) {
        const message = err instanceof Error ? err.message : 'unknown error'
        setError(
          message === SECURE_CONTEXT_ERROR ? message : `Could not parse ${file.name}: ${message}`,
        )
        setBusy(false)
      }
    },
    [handleStl],
  )

  const onDragOver = (e: DragEvent) => {
    e.preventDefault()
    setDragging(true)
  }
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void handleFile(file)
  }

  /**
   * The one picker entry point, shared by the button, the drop zone's click and
   * the imperative handle (Compare's "Replace STL").
   *
   * Inside the Tauri shell it opens the OS file dialog and reads the picked
   * file through the shell (`src/lib/host.ts`); in a browser tab it clicks the
   * hidden `<input type="file">` below, which is how the app has always opened
   * a file. A cancelled dialog is not an error: nothing happens, exactly as a
   * cancelled file input never did.
   */
  const openPicker = useCallback(async () => {
    if (!isDesktop()) {
      inputRef.current?.click()
      return
    }
    let name = 'the picked file'
    try {
      const pick = await pickStl(modelsPath)
      if (pick === null) return
      name = pick.name
      // The cap is tested BEFORE the bytes are read, so a 200 MB file in the
      // dialog is refused without being pulled across the bridge first.
      if (pick.sizeBytes > MAX_UPLOAD_BYTES) {
        setError(tooLarge(pick.name, pick.sizeBytes))
        return
      }
      const bytes = await readStlBytes(pick.path)
      // The size the pipeline records is the length of the buffer actually
      // parsed, not the `stl_meta` stat taken before the read: the two are
      // separate calls, and a file that changed in between must not be
      // described by a number no longer true of the bytes it handed over.
      await handleStl(pick.name, bytes.byteLength, bytes)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error'
      setError(message === SECURE_CONTEXT_ERROR ? message : `Could not parse ${name}: ${message}`)
      setBusy(false)
    }
  }, [handleStl, modelsPath])

  // The handle only opens the picker; the parse pipeline is shared by both
  // entry points, so neither can behave differently from the other.
  useImperativeHandle(ref, () => ({ open: openPicker }), [openPicker])

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".stl"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleFile(file)
          e.target.value = ''
        }}
      />

      {mode === 'hidden' ? null : mode === 'stage' ? (
        // The card is the drop target, but not a button: the Browse control
        // inside it is the one keyboard path, so a nested button is avoided.
        // It is a labelled region so the drag handlers have a role to hang on.
        <section
          aria-label="Upload an STL file"
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={`flex w-[min(480px,90%)] flex-col items-center rounded-2xl border-[1.5px] border-dashed px-8 pb-8 pt-12 text-center backdrop-blur-[4px] transition-colors ${
            dragging ? 'border-accent-500 bg-accent-500/8' : 'border-line-2 bg-panel/45'
          }`}
        >
          <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-xl border border-line-2 bg-panel text-accent-500">
            <svg
              aria-hidden="true"
              className="h-7 w-7"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
              <line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
          </div>

          {busy ? (
            <p className="text-base font-semibold text-ink">Parsing…</p>
          ) : (
            <>
              <h2 className="mb-2 text-base font-semibold tracking-tight text-ink">
                {prompt ?? 'Drop your kayak STL here'}
              </h2>
              {withBrowse && (
                <button
                  type="button"
                  onClick={openPicker}
                  className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg bg-accent-500 px-5 text-[13px] font-semibold text-accent-ink transition-colors hover:bg-accent-400 active:scale-[0.98]"
                >
                  <svg
                    aria-hidden="true"
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  Browse files
                </button>
              )}
            </>
          )}

          {error && <p className="mt-3 max-w-xs text-[11px] text-bad">{error}</p>}

          <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-line pt-4 text-[11px] text-ink-3">
            <span>STL in mm</span>
            <span aria-hidden="true">·</span>
            <span>Watertight closed deck</span>
            <span aria-hidden="true">·</span>
            <span>≤ 25 MB</span>
            <span aria-hidden="true">·</span>
            {/*
              The app's front door, so the privacy promise is made HERE rather
              than in a Compare slot's drop control, where it wrapped into a
              paragraph and made the whole target a billboard.
            */}
            <span>parsed in memory, nothing is uploaded</span>
          </div>
        </section>
      ) : compact ? (
        // The Compare slot's drop target: a CONTROL, not a billboard.
        //
        // The slot card is half a panel wide, so a tall dashed brick with a
        // wrapped microcopy paragraph dominated the card that exists to show
        // the comparison. This keeps the whole affordance - drop, click, and
        // the error a failed pick raises - in two short lines beside a small
        // icon, and it stays a single full-width button, so the drop zone is
        // the browse button rather than a region with a button inside it.
        <button
          type="button"
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={openPicker}
          className={[
            'group flex w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed px-3 py-2 text-center transition-colors',
            dragging
              ? 'border-accent-500 bg-accent-500/10'
              : 'border-line-2 bg-panel/40 hover:border-ink-3 hover:bg-panel',
          ].join(' ')}
        >
          {busy ? (
            <span className="text-[12px] text-ink-2">Parsing…</span>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <svg
                  aria-hidden="true"
                  className="h-3.5 w-3.5 flex-none text-ink-3 transition-colors group-hover:text-ink-2"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
                  />
                </svg>
                <span className="text-[12px] font-medium text-ink">
                  {prompt ?? 'Load another hull'}
                </span>
              </span>
              <span className="text-[11px] text-ink-3">or click to browse</span>
            </>
          )}
          {error && (
            <span className="block max-w-[30ch] text-[11px] leading-snug text-bad" title={error}>
              {error}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={openPicker}
          className={[
            'group flex w-full cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition-colors',
            dragging
              ? 'border-accent-500 bg-accent-500/10'
              : 'border-line-2 bg-panel/40 hover:border-ink-3 hover:bg-panel',
            'gap-2 px-6 py-14',
          ].join(' ')}
        >
          <svg
            aria-hidden="true"
            className="h-10 w-10 text-ink-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
            />
          </svg>

          {busy ? (
            <span className="block text-sm text-ink-2">Parsing…</span>
          ) : (
            <>
              <span className="block text-sm font-medium text-ink">Drop an STL hull here</span>
              <span className="block text-xs text-ink-3">or click to browse · ≤ 25 MB</span>
            </>
          )}
          {error && (
            <span className="block max-w-xs text-xs text-bad" title={error}>
              {error}
            </span>
          )}
        </button>
      )}
    </>
  )
}
