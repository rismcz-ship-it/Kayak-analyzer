import { useCallback, useRef, useState } from 'react'
import { liveAnswerIsCurrent, type SlotInputs, slotConditions } from '../lib/compare'
import {
  HEEL_MAX,
  HEEL_MIN,
  type NumericInputs,
  parseInputs,
  scaleNotice,
  seedInputFields,
} from '../lib/inputs'
import type { UnitSystem } from '../lib/settings'
import type { SlotState } from './CompareView'
import Switch from './Switch'
import { useUnits } from './UnitsProvider'
import Upload, { type LoadedMesh, rescaleMesh, type UploadHandle } from './Upload'
import { SLOT_COLORS } from './Viewer3D'

/**
 * One Compare slot's controls: the conditions it solves at, its solve status,
 * and its re-pick path.
 *
 * The panel owns the four fields as RAW STRINGS the way App owns its form
 * (`lib/inputs.ts` — `Number('')` is 0, the historic bug), and reuses
 * `parseInputs` itself, so a slot is gated by exactly the predicate the home
 * form is. CompareView keys it on the slot label, the session's units and a
 * per-pick counter, so a re-pick remounts it and the strings fall back to the
 * slot's own conditions without a sync effect.
 *
 * There is nothing a slot can be showing except its OWN solve: the roster this
 * tab used to have is gone, so a slot's hull is the file it was loaded from,
 * its numbers are the numbers it solved at, and the header names the file
 * itself.
 */
interface SlotPanelProps {
  /** Which slot this is: the badge, its overlay colour, and its input ids. */
  label: 'A' | 'B'
  slot: SlotState
  /**
   * The red line's text: why this slot is not solving right now — a condition
   * outside the form's gate, or a hull the clipper could not close. Null while
   * the slot may solve.
   *
   * Derived per RENDER by CompareView from the conditions now on screen, never
   * stored in the slot: a band quotes its range in the session's own unit, and
   * a stored copy kept the spelling it was written in until the next solve ran
   * — the one deliberately stale line in the tab, while the fields beside it
   * re-spelled on the spot.
   */
  band: string | null
  onInputs: (inputs: SlotInputs) => void
  /** A re-picked (or rescaled) STL for this slot. */
  onMesh: (mesh: LoadedMesh) => void
  /**
   * Unload this slot's STL: the mesh and the live answer it produced go, while
   * the typed conditions stay. The explicit inverse of a re-pick - the panel
   * returns to asking for the file.
   */
  onClearMesh: () => void
  /** Empty the slot completely: its STL, its answer and its numbers all go. */
  onClearSlot: () => void
  /**
   * The Settings page's models folder, handed to the native STL dialog as its
   * start folder. Empty means the system default.
   */
  modelsPath?: string
}

/**
 * The three field strings a slot opens with, in the session's own unit.
 *
 * The SLOT is the source: its conditions are the ones being solved, they are
 * already kg/mm in CompareView, and they are never frozen anywhere - a slot
 * has no second copy of them to disagree with.
 *
 * The spelling is `seedInputFields`'s — the one the home tab and the Settings
 * page read their defaults with — so a fresh slot opens on exactly the numbers
 * that page describes. CompareView keys this panel on the session's units too,
 * so switching units remounts it and these are read again: no effect rewrites
 * a string under someone's cursor.
 */
function fieldStrings(inputs: SlotInputs, units: UnitSystem): NumericInputs {
  return seedInputFields(inputs, units)
}

/**
 * One condition: a label, the value, and its unit inside the field.
 *
 * The label sits BESIDE the field, not above it: the card is half a panel wide,
 * and three stacked fields cost 180 px - more than the whole comparison the
 * panel exists to show.
 */
function Field({
  id,
  label,
  unit,
  value,
  error,
  onChange,
}: {
  id: string
  label: string
  unit: string
  value: string
  error?: string | null
  onChange: (value: string) => void
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="w-[64px] flex-none truncate text-[11px] text-ink-2">
          {label}
        </label>
        <div
          className={`flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md border bg-panel-2 px-2 transition-colors ${
            error
              ? 'border-bad'
              : 'border-line-2 focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-accent-500/15'
          }`}
        >
          <input
            id={id}
            type="text"
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className="w-full min-w-0 bg-transparent p-0 font-mono text-[12px] tabular-nums text-ink outline-none"
          />
          <span className="flex-none text-[11px] text-ink-3">{unit}</span>
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-[11px] leading-snug text-bad" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function Note({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'warn' | 'bad'
  children: React.ReactNode
}) {
  const color = tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : 'text-ink-3'
  return (
    <p className={`mt-2 flex items-start gap-2 text-[11px] leading-snug ${color}`}>
      <i className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-current" />
      <span>{children}</span>
    </p>
  )
}

export default function SlotPanel({
  label,
  slot,
  band,
  onInputs,
  onMesh,
  onClearMesh,
  onClearSlot,
  modelsPath = '',
}: SlotPanelProps) {
  const colorIndex = label === 'A' ? 0 : 1
  const { units } = useUnits()
  // The field labels follow the session exactly as the field strings do: a
  // weight spelled "165" beside a "kg" is a mislabelled number.
  const massUnit = units === 'imperial' ? 'lb' : 'kg'
  const lengthUnit = units === 'imperial' ? 'in' : 'mm'
  const [numeric, setNumeric] = useState<NumericInputs>(() => fieldStrings(slot.inputs, units))
  // The same source for the heel, and it matters: `slot.inputs.heelDeg` IS the
  // angle the slot is ACTUALLY solving at (0 while the toggle is off, the
  // slider's value while it is on). Reading anything else here showed a heel the
  // slot was not solving at on every remount - and CompareView keys this panel
  // on the session's units, so a units switch remounts it - while the next
  // field commit emitted 0, silently dropping an applied heel.
  const [heelDeg, setHeelDeg] = useState(() => slot.inputs.heelDeg)
  // The Analyze tab's fixed-heel toggle: heel is an APPLIED angle, so with the
  // toggle off the slot solves at 0 whatever the slider last read. The toggle
  // opens the way the SLOT's heel says: a non-zero one could only have been
  // carried in with the toggle on, which is the same rule a non-zero restored
  // heel used to boot the home form with.
  const [showHeel, setShowHeel] = useState(() => slot.inputs.heelDeg !== 0)
  /**
   * What the HIDDEN picker is doing.
   *
   * With a hull in memory the picker is mounted behind a `display:none`
   * wrapper (the "Replace STL" button opens it), so its own "Parsing…" and
   * error text are invisible: a file that failed to parse would vanish
   * without a word. The Upload reports its state here instead.
   */
  const [pickStatus, setPickStatus] = useState<{ busy: boolean; error: string | null } | null>(null)
  const reportPickStatus = useCallback((status: { busy: boolean; error: string | null }) => {
    setPickStatus(status)
  }, [])
  // All three panel states mount exactly one Upload, so this one ref always
  // has a mounted input behind it: with a hull in memory that mount is hidden
  // behind the "Replace STL" button, which opens its picker on its own click.
  const uploadRef = useRef<UploadHandle | null>(null)

  // Parsed in the session's own unit, so the shared kg/mm bounds stay one gate.
  const parsed = parseInputs(numeric, units)
  /**
   * The conditions the panel is showing RIGHT NOW: the typed numbers (or the
   * slot's own last valid triple while a field is momentarily invalid) and the
   * APPLIED heel.
   */
  const shownConditions = slotConditions(
    parsed.weightKg !== null && parsed.lcgPercent !== null && parsed.kgMm !== null
      ? { weightKg: parsed.weightKg, lcgPctLwl: parsed.lcgPercent, kgMm: parsed.kgMm }
      : slot.inputs,
    showHeel,
    heelDeg,
    // Water is not a text field, so it never travels through this form: it is
    // the slot's own, carried untouched from the global setting the empty slot
    // followed.
    slot.inputs.water,
  )
  /**
   * Is the live answer an answer to THESE conditions? A live result belongs to
   * the conditions it was solved at, so the claim below may only be made while
   * the two agree: after an edit the panel re-renders once with the new
   * conditions and the old answer, and "Live - solved at the conditions above"
   * would be a lie for that frame.
   */
  const liveIsCurrent = liveAnswerIsCurrent(slot.liveInputs, shownConditions)

  /**
   * Commit the three text fields and emit the set only when the whole set is
   * one the form's gate accepts — an intermediate "9" in the weight field must
   * never reach a solver, exactly as the home form never lets it reach its
   * Calculate button.
   *
   * The heel travels with the set under the toggle's rule (`slotConditions`):
   * the slider's value is applied only while the toggle is on, so editing the
   * weight with the toggle off must not quietly re-apply a leftover angle the
   * panel says is not applied.
   */
  const commitNumeric = (patch: Partial<NumericInputs>) => {
    const next = { ...numeric, ...patch }
    setNumeric(next)
    const p = parseInputs(next, units)
    if (p.weightKg !== null && p.lcgPercent !== null && p.kgMm !== null) {
      onInputs(
        slotConditions(
          { weightKg: p.weightKg, lcgPctLwl: p.lcgPercent, kgMm: p.kgMm },
          showHeel,
          heelDeg,
          slot.inputs.water,
        ),
      )
    }
  }

  /**
   * Push one condition set into the slot: the numeric triple as typed (or the
   * slot's own last valid triple while a text field is momentarily invalid) and
   * the heel under the toggle's rule.
   */
  const emitConditions = (showHeelNow: boolean, heelNow: number) => {
    const p = parseInputs(numeric, units)
    const parsedTriple =
      p.weightKg !== null && p.lcgPercent !== null && p.kgMm !== null
        ? { weightKg: p.weightKg, lcgPctLwl: p.lcgPercent, kgMm: p.kgMm }
        : slot.inputs
    onInputs(slotConditions(parsedTriple, showHeelNow, heelNow, slot.inputs.water))
  }

  /**
   * Moving the slider REPLACES the applied angle outright - it is already
   * revealed, so there is no leftover to preserve. `emitConditions` carries the
   * value past a momentarily invalid text field, so a slider move is never
   * dropped by an unrelated keystroke.
   */
  const commitHeel = (value: number) => {
    setHeelDeg(value)
    emitConditions(showHeel, value)
  }

  /**
   * The fixed-heel toggle. Turning it OFF solves at 0 - the slider's value is
   * kept as the leftover exactly as the home form does, so turning it back on
   * re-applies the same angle rather than jumping to 0.
   */
  const toggleHeel = (on: boolean) => {
    setShowHeel(on)
    emitConditions(on, heelDeg)
  }

  /**
   * A picked file becomes this slot's own mesh, whatever it is.
   *
   * There is no hash gate here any more: the gate used to protect a saved run's
   * numbers from being posed on a different hull, and a slot holds no other
   * hull's numbers now — whatever arrives replaces the mesh and invalidates the
   * live answer (CompareView's `attachMesh` drops it), so what stays on screen
   * can only ever describe the file it was solved from.
   */
  const handlePick = (loaded: LoadedMesh) => {
    onMesh(loaded)
  }

  /**
   * The metres advice's Apply path, identical to the home tab's: a copy into a
   * new buffer (`rescaleMesh`), adopted as a fresh mesh whose hash is the
   * SAME file's — the hash describes the bytes, not the units.
   */
  const applyScale = () => {
    const advice = slot.mesh?.scaleAdvice
    if (!slot.mesh || !advice || advice.kind !== 'metres') return
    onMesh(rescaleMesh(slot.mesh, advice.factor))
  }

  const maxDim = slot.mesh
    ? Math.max(
        slot.mesh.stats.bounds.size.x,
        slot.mesh.stats.bounds.size.y,
        slot.mesh.stats.bounds.size.z,
      )
    : 0

  // Named by the file the slot holds: a slot has no second hull to describe,
  // so the header is the STL's own name and hash, or an empty slot while it is
  // waiting for one.
  const shownName = slot.mesh?.fileName ?? 'empty slot'
  const shownHash = slot.mesh?.sha256Hex ?? null
  const colour = `#${SLOT_COLORS[colorIndex].toString(16).padStart(6, '0')}`
  // The red line: the view's band while it has one, else the single message a
  // solve can raise at run time. They are mutually exclusive in practice - the
  // stop path clears `error`, and a solve is only ever started once both gates
  // pass - so the band is the one that may name the rules.
  const bandText = band ?? slot.error

  return (
    <section className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 flex items-center gap-2">
        <span
          className="rounded px-2 py-1 text-[11px] font-bold text-accent-ink"
          style={{ backgroundColor: colour }}
        >
          {label}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-[12px] text-ink"
          title={shownHash !== null ? `${shownName} · ${shownHash}` : undefined}
        >
          {shownName}
        </span>
        <button
          type="button"
          onClick={onClearSlot}
          title={`Clear slot ${label} — its hull, its numbers and its answer`}
          aria-label={`Clear slot ${label}`}
          className="flex-none rounded px-1 text-[12px] text-ink-3 transition-colors hover:text-bad active:scale-[0.98]"
        >
          ✕
        </button>
      </div>

      <div className="grid gap-2">
        <Field
          id={`${label}-weight`}
          label="Weight"
          unit={massUnit}
          value={numeric.weightInput}
          error={parsed.weightError}
          onChange={(weightInput) => commitNumeric({ weightInput })}
        />
        <Field
          id={`${label}-lcg`}
          label="LCG from bow"
          unit="%"
          value={numeric.lcgInput}
          error={parsed.lcgError}
          onChange={(lcgInput) => commitNumeric({ lcgInput })}
        />
        <Field
          id={`${label}-kg`}
          label="KG above keel"
          unit={lengthUnit}
          value={numeric.kgInput}
          error={parsed.kgError}
          onChange={(kgInput) => commitNumeric({ kgInput })}
        />
      </div>

      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={showHeel}
          onClick={() => toggleHeel(!showHeel)}
          className="flex items-center gap-2 text-[12px] text-ink-2 transition-colors hover:text-ink active:scale-[0.98]"
        >
          <Switch checked={showHeel} />
          <span>Fixed heel</span>
        </button>
      </div>

      {showHeel && (
        <div className="mt-2 flex items-center gap-2">
          <input
            id={`${label}-heel`}
            type="range"
            min={HEEL_MIN}
            max={HEEL_MAX}
            step={1}
            value={heelDeg}
            onChange={(e) => commitHeel(Number(e.target.value))}
            aria-label="Fixed heel angle in degrees"
            className="h-4 flex-1 accent-accent-500"
          />
          <output
            htmlFor={`${label}-heel`}
            className="min-w-8 text-right font-mono text-[12px] tabular-nums text-ink-2"
            title="+ = the −Y side goes down"
          >
            {heelDeg > 0 ? `+${heelDeg}` : heelDeg}°
          </output>
        </div>
      )}
      {/* The leftover is kept while the toggle is off, so it is SAYING so
          too: the slider is out of sight, and a hidden angle that silently
          comes back when the toggle is switched on is a trap. */}
      {!showHeel && heelDeg !== 0 && (
        <Note>
          Heel {heelDeg}° is kept as a leftover — this slot solves upright until the toggle is on.
        </Note>
      )}

      {slot.solving && (
        <div className="mt-2">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-2">
            <div
              className="h-full rounded-full bg-accent-500 transition-[width] duration-150"
              style={{
                width:
                  slot.progress && slot.progress.total > 0
                    ? `${Math.min(100, Math.round((slot.progress.done / slot.progress.total) * 100))}%`
                    : '4%',
              }}
            />
          </div>
          <p className="mt-1 text-[11px] text-ink-2" role="status" aria-live="polite">
            {slot.progress
              ? `Solving… angle ${slot.progress.done}/${slot.progress.total}`
              : 'Starting solver…'}
          </p>
        </div>
      )}
      {bandText !== null && (
        <p
          className="mt-2 rounded-md border border-bad/40 bg-bad/10 px-2 py-1 text-[11px] text-bad"
          role="alert"
        >
          {bandText}
        </p>
      )}
      {/* Honest prose: the claim "at the conditions above" only holds while
          every field parses AND the live answer belongs to those conditions -
          a field holding garbage leaves slot.inputs at the last valid values,
          and its own error message says so instead; and an edited condition
          makes the answer on screen the PREVIOUS solve's, which the solver
          status says instead. */}
      {!slot.solving &&
        !bandText &&
        liveIsCurrent &&
        !parsed.weightError &&
        !parsed.lcgError &&
        !parsed.kgError && (
          <span
            className="mt-2 block text-[11px] leading-snug text-ink-3"
            title="These numbers are a live solve at the conditions above."
          >
            Live — solved above.
          </span>
        )}
      {/* With a mesh in memory the slot's solve effect re-runs on every edit, so
          "edit a condition" really does re-solve. With no mesh it returns at the
          top (`useSlotSolve`), no solve is ever scheduled, and the typed
          conditions only take effect once an STL is loaded. */}

      {slot.mesh ? (
        <div className="mt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => uploadRef.current?.open()}
              title={`Choose another STL for this slot (${slot.mesh.fileName}) - the picker opens right here, and cancelling leaves the loaded hull in place.`}
              className="rounded-md border border-line-2 px-2 py-1 text-[11px] text-ink-2 transition-colors hover:bg-panel-2 active:scale-[0.98]"
            >
              Replace STL
            </button>
            <button
              type="button"
              onClick={onClearMesh}
              title="Unload this slot's STL and its live answer — the typed conditions stay."
              className="rounded-md border border-line-2 px-2 py-1 text-[11px] text-ink-2 transition-colors hover:bg-panel-2 active:scale-[0.98]"
            >
              Clear model
            </button>
          </div>
          {!slot.mesh.stats.watertight.watertight && (
            <Note tone="warn">
              {slot.mesh.stats.watertight.openEdgeCount} open edges — the solver needs a closed
              hull, so this slot is not solved.
            </Note>
          )}
          {slot.mesh.scaleAdvice && (
            <Note tone="warn">
              {scaleNotice(slot.mesh.scaleAdvice, maxDim, units)}
              {slot.mesh.scaleAdvice.kind === 'metres' && (
                <button
                  type="button"
                  onClick={applyScale}
                  className="ml-2 rounded border border-warn/60 px-2 py-1 text-[11px] text-warn transition-colors hover:bg-warn/10 active:scale-[0.98]"
                >
                  Apply ×1000
                </button>
              )}
            </Note>
          )}
          {/* The picker behind "Replace STL": hidden, because the button above
              is this state's whole loading affordance. Mounted here so
              `uploadRef` always has an input to open, whichever state the slot
              is in - a pick in any state reaches the same `handlePick`.
              Its own "Parsing…" and error text live inside its button, so it
              REPORTS them here instead - otherwise a file that failed to parse
              would disappear without a word. */}
          <div className="hidden">
            <Upload
              ref={uploadRef}
              onLoaded={handlePick}
              modelsPath={modelsPath}
              compact
              onStatus={reportPickStatus}
            />
          </div>
          {pickStatus?.busy && <Note>Parsing the picked file…</Note>}
          {pickStatus?.error && (
            <p className="mt-2 text-[11px] text-bad" role="alert">
              {pickStatus.error}
            </p>
          )}
        </div>
      ) : (
        <div className="mt-2">
          <Upload
            ref={uploadRef}
            onLoaded={handlePick}
            modelsPath={modelsPath}
            compact
            prompt="Drop a hull here"
          />
        </div>
      )}
    </section>
  )
}
