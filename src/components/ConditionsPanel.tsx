import type { ReactNode } from 'react'
import type { CalculateLook } from '../lib/analysis-currency'
import { fmt } from '../lib/format'
import type { ScaleAdvice } from '../lib/geometry'
import { HEEL_MAX, HEEL_MIN, type InputFields, type ParsedInputs, scaleNotice } from '../lib/inputs'
import { MAX_TRIM_DEG, TRIM_STEP_DEG } from '../lib/solve-params'
import Switch from './Switch'
import { useUnits } from './UnitsProvider'

/**
 * The bright accent look the Calculate button has always worn, with today's
 * `disabled:` variants left in place so a genuinely-unavailable button still
 * paints itself quiet.
 */
const BRIGHT_LOOK =
  'ml-auto h-8 rounded-md bg-accent-500 px-4 text-[13px] font-semibold text-accent-ink transition-colors hover:bg-accent-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:border disabled:border-line-2 disabled:bg-panel-2 disabled:text-ink-3'

/**
 * The quiet look: the palette today's `disabled:` variants spell, promoted to
 * BASE classes. The variants stay too — while a solve is in flight the button is
 * disabled and must keep today's look exactly — but an enabled button now wears
 * them on its own.
 *
 * The hover is deliberately NOT the bright look's `hover:bg-accent-400`: the
 * label here is `text-ink-3`, and #8b97a3 on #6fb2e8 is about 1.3:1 — the words
 * vanish under the pointer. An accent hover would also paint the quiet button
 * the same hue as a stale one exactly when the pointer is on it, destroying the
 * signal this look carries. So the hover steps one quiet token along
 * (`bg-line-2` + `text-ink-2`), which keeps the control visibly clickable
 * without borrowing the accent.
 */
const QUIET_LOOK =
  'ml-auto h-8 rounded-md border border-line-2 bg-panel-2 px-4 text-[13px] font-semibold text-ink-3 transition-colors hover:bg-line-2 hover:text-ink-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:border disabled:border-line-2 disabled:bg-panel-2 disabled:text-ink-3'

/**
 * The three looks, all of them styles that already exist — no new colour, no
 * new size, no text or label change.
 *
 * 'off' and 'stale' share one string on purpose — a decision recorded in the
 * plan and the design spec, not an implementation detail. The QUIET look means
 * "the answer on screen is current, nothing to do" and the BRIGHT look means
 * "press Calculate". So 'off' — nothing solved yet, or a result just cleared by
 * a mesh load, an error or a cancel — keeps the bright primary look: greying the
 * primary call to action before the first solve, and again after every mesh
 * load, reads as a broken app, which is the same argument that keeps 'current'
 * clickable. An out-of-date stamp paints the SAME bright look, because the
 * button is both the signal and the fix; what an edit changes is
 * solved-quiet into stale-bright.
 *
 * `disabled` is a separate axis and stays exactly `!canCalculate`: open edges, a
 * bad number, a missing hull and a solve in flight are about the app's ability
 * to run, never about whether the answer on screen is current. In flight the
 * button is disabled, so the `disabled:` variants outrank whichever base look
 * the comparison picked — 'stale' when the press followed an edit, otherwise
 * 'current' — and it renders exactly like today.
 */
const LOOK_CLASSES: Record<CalculateLook, string> = {
  off: BRIGHT_LOOK,
  stale: BRIGHT_LOOK,
  current: QUIET_LOOK,
}

interface ConditionsPanelProps {
  inputs: InputFields
  parsed: ParsedInputs
  onChange: (patch: Partial<InputFields>) => void
  onCalculate: () => void
  onCancel: () => void
  isCalculating: boolean
  progress: { done: number; total: number } | null
  canCalculate: boolean
  /** What the button says about the answer on screen — the OTHER axis from `canCalculate`. */
  look: CalculateLook
  hasMesh: boolean
  watertight: boolean
  openEdgeCount: number
  draftError: string | null
  weightOverCapacity: string | null
  kgAboveDeck: string | null
  scaleAdvice: ScaleAdvice | undefined
  maxDim: number
  onApplyScale: () => void
  children: ReactNode
}

interface FieldProps {
  id: string
  label: string
  unit: string
  value: string
  error: string | null
  onChange: (value: string) => void
}

function Field({ id, label, unit, value, error, onChange }: FieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] text-ink-2">
        {label}
      </label>
      <div
        className={`flex h-8 items-center gap-1 rounded-md border bg-panel px-2 transition-colors ${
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
          className="w-full min-w-0 bg-transparent p-0 font-mono text-[13px] tabular-nums text-ink outline-none"
        />
        <span className="text-[11px] text-ink-3">{unit}</span>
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
  children: ReactNode
}) {
  const color = tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : 'text-ink-3'
  return (
    <p className={`mt-2 flex items-start gap-2 text-[11px] leading-snug ${color}`}>
      <i className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-current" />
      <span>{children}</span>
    </p>
  )
}

/**
 * The right-hand column: the three conditions, the one action that solves
 * them, and — through `children` — the results the solve produced.
 *
 * The column itself does not scroll. The conditions sit in a fixed band at the
 * top and the results own their own scroll area, so the "All values" control
 * can be a real footer: pinned to the bottom edge of the panel, with nothing
 * able to slide underneath it.
 */
export default function ConditionsPanel({
  inputs,
  parsed,
  onChange,
  onCalculate,
  onCancel,
  isCalculating,
  progress,
  canCalculate,
  look,
  hasMesh,
  watertight,
  openEdgeCount,
  draftError,
  weightOverCapacity,
  kgAboveDeck,
  scaleAdvice,
  maxDim,
  onApplyScale,
  children,
}: ConditionsPanelProps) {
  const { units } = useUnits()
  // The two fields that carry a magnitude. These are LABELS for what the user
  // is typing, so they follow the session exactly as the field strings do: a
  // weight spelled "165" beside a "kg" label is a mislabelled number.
  const massUnit = units === 'imperial' ? 'lb' : 'kg'
  const lengthUnit = units === 'imperial' ? 'in' : 'mm'

  return (
    <aside className="flex min-h-0 w-full flex-1 flex-col border-line bg-page lg:w-[420px] lg:flex-none lg:border-l">
      <div className="max-h-[55%] shrink-0 overflow-y-auto px-5 pb-4 pt-4">
        <p className="mb-2 text-[11px] font-medium text-ink-3">Conditions</p>

        <div className="grid grid-cols-3 gap-2">
          <Field
            id="target-weight"
            label="Target weight"
            unit={massUnit}
            value={inputs.weightInput}
            error={parsed.weightError}
            onChange={(weightInput) => onChange({ weightInput })}
          />
          <Field
            id="target-lcg"
            label="LCG from bow"
            unit="%"
            value={inputs.lcgInput}
            error={parsed.lcgError}
            onChange={(lcgInput) => onChange({ lcgInput })}
          />
          <Field
            id="target-kg"
            label="KG above keel"
            unit={lengthUnit}
            value={inputs.kgInput}
            error={parsed.kgError}
            onChange={(kgInput) => onChange({ kgInput })}
          />
        </div>

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={inputs.showHeelInput}
            onClick={() => onChange({ showHeelInput: !inputs.showHeelInput })}
            className="flex items-center gap-2 text-[13px] text-ink-2 transition-colors hover:text-ink"
          >
            <Switch checked={inputs.showHeelInput} />
            <span>Fixed heel</span>
          </button>

          <button
            type="button"
            onClick={onCalculate}
            disabled={!canCalculate}
            className={LOOK_CLASSES[look]}
          >
            {isCalculating ? 'Calculating…' : 'Calculate'}
          </button>
        </div>

        {inputs.showHeelInput && (
          <div className="mt-3">
            <div className="flex items-center gap-2">
              <input
                id="heel-input"
                type="range"
                min={HEEL_MIN}
                max={HEEL_MAX}
                step={1}
                value={inputs.heelDeg}
                onChange={(e) => onChange({ heelDeg: Number(e.target.value) })}
                aria-label="Fixed heel angle in degrees"
                className="h-4 flex-1 accent-accent-500"
              />
              <output
                htmlFor="heel-input"
                className="min-w-8 text-right font-mono text-[13px] tabular-nums text-ink-2"
                title="+ = the −Y side goes down"
              >
                {inputs.heelDeg > 0 ? `+${inputs.heelDeg}` : inputs.heelDeg}°
              </output>
            </div>
          </div>
        )}

        {!hasMesh && <Note>Load an STL hull to enable the solve.</Note>}
        {hasMesh && !watertight && (
          <Note tone="warn">
            {openEdgeCount} open edges — the solver needs a closed hull, so Calculate is disabled.
          </Note>
        )}
        {scaleAdvice && (
          <Note tone="warn">
            {scaleNotice(scaleAdvice, maxDim, units)}
            {scaleAdvice.kind === 'metres' && (
              <button
                type="button"
                onClick={onApplyScale}
                className="ml-2 rounded border border-warn/60 px-2 py-0.5 text-[11px] text-warn transition-colors hover:bg-warn/10"
              >
                Apply ×1000
              </button>
            )}
          </Note>
        )}
        {weightOverCapacity && <Note tone="warn">{weightOverCapacity}</Note>}
        {kgAboveDeck && <Note tone="warn">{kgAboveDeck}</Note>}
        {draftError && <Note tone="bad">{draftError}</Note>}

        {isCalculating && (
          <div className="mt-3">
            <div className="h-1 overflow-hidden rounded-full bg-panel-2">
              <div
                className="h-full rounded-full bg-accent-500 transition-[width] duration-150"
                style={{
                  width:
                    progress && progress.total > 0
                      ? `${Math.min(100, Math.round((progress.done / progress.total) * 100))}%`
                      : '4%',
                }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ink-3">
              <span role="status" aria-live="polite" className="font-mono tabular-nums">
                {progress ? `angle ${progress.done} / ${progress.total}` : 'starting solver…'}
              </span>
              <span className="hidden font-mono tabular-nums sm:inline">
                sweeping ±{fmt(MAX_TRIM_DEG)}° at {fmt(TRIM_STEP_DEG)}°
              </span>
              <button
                type="button"
                onClick={onCancel}
                className="rounded border border-line-2 px-2 py-0.5 text-[11px] text-ink-2 transition-colors hover:bg-panel hover:text-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mx-5 h-px shrink-0 bg-line" />

      {/*
        The results own their own scroll area and their own footer, so this
        column does not scroll as a whole: the conditions stay put at the top
        and the "All values" bar stays put at the bottom.
      */}
      {children}
    </aside>
  )
}
