import type { ChangeEvent, ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isDesktop, pickModelsFolder, RUNS_FOLDER_NAME } from '../lib/host'
import type { WaterKind } from '../lib/hydrostatics'
import { WATER_DENSITY_KG_PER_M3 } from '../lib/hydrostatics'
import { type NumericInputs, parseInputs, respellInputFields, seedInputFields } from '../lib/inputs'
import type { AppSettings, UnitSystem } from '../lib/settings'
import { useUnits } from './UnitsProvider'

/**
 * The settings PANE: the four preferences the other two tabs read, and
 * nothing else. It used to be a page of its own; it is the body of the
 * settings window `SettingsOverlay.tsx` draws over the page now, so nothing
 * here knows about the frame.
 *
 * What this page is NOT: it is not a second place to solve anything. Every
 * control writes straight into the settings bag its parent owns (which writes
 * it through to storage), and the change is taken up by the NEXT solve — the
 * one on screen keeps the pose it was solved at, which is why nothing here
 * re-solves, re-draws or resets what the user is looking at.
 *
 * There is deliberately NO app-data row: where the settings file lives is a
 * path nobody should change, so it is not a preference and does not belong on
 * a preferences page (Richard's call, 2026-12-03). The storage location stays
 * where it is — shell-owned, derived inside the Rust `settings_file()` — and
 * no command exposes it.
 *
 * The three default-condition fields hold their RAW STRINGS locally, exactly
 * as App holds the home form's, and lift only a value the shared gate accepts
 * (`parseInputs`, the same function the home form and a Compare slot are
 * judged by). That is what outlaws a stored default the form would reject: a
 * 0 kg weight or a KG above the ceiling never enters the bag. The strings are
 * re-spelled on a units change through `respellInputFields` — the one place a
 * typed value changes unit — because a field left in the OLD spelling would
 * read as a mislabelled number (a metric `75` becoming a seventy-five-POUND
 * weight), which is the F6 the Task 5 review gate carried here.
 */

interface SettingsPanelProps {
  settings: AppSettings
  /** A patch into the settings bag; the parent owns the state and the write. */
  onChange: (patch: Partial<AppSettings>) => void
}

/** One titled card: the page's four groups, in the house panel style. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4 rounded-lg border border-line bg-panel p-3">
      <p className="mb-3 text-[11px] font-medium text-ink-3">{title}</p>
      {children}
    </section>
  )
}

/** A label, its control, and the muted note under it. */
function Row({
  id,
  label,
  children,
  note,
}: {
  id: string
  label: string
  children: ReactNode
  note?: ReactNode
}) {
  return (
    <div className="mt-3 first:mt-0">
      <label htmlFor={id} className="mb-1 block text-[11px] text-ink-2">
        {label}
      </label>
      {children}
      {note && <p className="mt-1 text-[11px] leading-snug text-ink-3">{note}</p>}
    </div>
  )
}

/** One numeric field: the label, the value, and its unit inside the box. */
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
  error: string | null
  onChange: (value: string) => void
}) {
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
          onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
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

const SELECT_CLASS =
  'h-8 w-full rounded-md border border-line-2 bg-panel px-2 text-[13px] text-ink outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/15'

/** The waters the dropdown offers, in the order the solver would list them. */
const WATERS: ReadonlyArray<{ value: WaterKind; label: string }> = [
  { value: 'fresh', label: 'Fresh water' },
  { value: 'salt', label: 'Salt water' },
]

export default function SettingsPanel({ settings, onChange }: SettingsPanelProps) {
  const { units } = useUnits()
  const massUnit = units === 'imperial' ? 'lb' : 'kg'
  const lengthUnit = units === 'imperial' ? 'in' : 'mm'

  // The three default conditions as RAW STRINGS, seeded from the stored
  // kg/mm and spelled in the session's own unit — the same spelling
  // `defaultInputFields` gives the home form, so the two pages open alike, and
  // the same checked one: a default on a band edge seeds a string the form
  // accepts rather than one it reports as out of range.
  const [numeric, setNumeric] = useState<NumericInputs>(() =>
    seedInputFields(settings.defaults, units),
  )
  // Re-spelled on a units change. An IDENTITY check, not a counter: React
  // StrictMode double-invokes mount effects, and a counter would re-spell
  // twice (the Task 2 M1 lesson).
  const lastUnits = useRef(units)
  useEffect(() => {
    const from = lastUnits.current
    if (from === units) return
    lastUnits.current = units
    setNumeric((prev) => respellInputFields(prev, from, units))
  }, [units])

  /**
   * One field committed. The WHOLE set is re-parsed through the shared gate,
   * and only the changed field's number — when that one is usable — is lifted.
   * An intermediate "9", an empty field or an out-of-range value stays in the
   * box with its own message and reaches nothing.
   */
  const commit = (field: keyof NumericInputs, raw: string) => {
    const next = { ...numeric, [field]: raw }
    setNumeric(next)
    const parsed = parseInputs(next, units)
    if (field === 'weightInput' && parsed.weightKg !== null) {
      onChange({ defaults: { ...settings.defaults, weightKg: parsed.weightKg } })
    }
    if (field === 'lcgInput' && parsed.lcgPercent !== null) {
      onChange({ defaults: { ...settings.defaults, lcgPctLwl: parsed.lcgPercent } })
    }
    if (field === 'kgInput' && parsed.kgMm !== null) {
      onChange({ defaults: { ...settings.defaults, kgMm: parsed.kgMm } })
    }
  }

  // The messages are `parseInputs`'s own — its "enter a number" text and its
  // range clause, spelled by the one function the home form and a Compare slot
  // use — so this page cannot quote a band the form does not, or quote it in
  // another unit.
  const parsed = parseInputs(numeric, units)

  const browse = useCallback(async () => {
    const folder = await pickModelsFolder()
    // A cancelled dialog is not a new setting, exactly as a cancelled STL
    // dialog is not a new hull.
    if (folder !== null) onChange({ modelsPath: folder })
  }, [onChange])

  const desktop = isDesktop()

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      <div className="mx-auto max-w-[560px]">
        <p className="mb-1 text-[13px] text-ink">Settings</p>
        <p className="mb-1 text-[11px] leading-snug text-ink-3">
          The preferences the Analyze and Compare tabs read. Nothing here re-solves anything by
          itself — a change is taken up by the next solve.
        </p>

        <Group title="Water">
          <Row
            id="settings-water"
            label="Water"
            note={
              <>
                {settings.water === 'fresh'
                  ? `Fresh water, ρ ${WATER_DENSITY_KG_PER_M3.fresh} kg/m³`
                  : `Salt water, ρ ${WATER_DENSITY_KG_PER_M3.salt} kg/m³`}{' '}
                — the next solve uses it, so a heavier hull floats slightly higher in salt.
              </>
            }
          >
            <select
              id="settings-water"
              value={settings.water}
              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                onChange({ water: e.target.value as WaterKind })
              }
              className={SELECT_CLASS}
            >
              {WATERS.map((water) => (
                <option key={water.value} value={water.value}>
                  {water.label}
                </option>
              ))}
            </select>
          </Row>
        </Group>

        <Group title="Units">
          <Row
            id="settings-units"
            label="Units"
            note="Changes how the app reads out and what it may type. It does not change a solved result — only the spelling of its numbers."
          >
            <select
              id="settings-units"
              value={units}
              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                onChange({ units: e.target.value as UnitSystem })
              }
              className={SELECT_CLASS}
            >
              <option value="metric">Metric (kg, mm)</option>
              <option value="imperial">Imperial (lb, in)</option>
            </select>
          </Row>
        </Group>

        <Group title="Default conditions">
          <div className="grid grid-cols-3 gap-2">
            <Field
              id="settings-weight"
              label="Target weight"
              unit={massUnit}
              value={numeric.weightInput}
              error={parsed.weightError}
              onChange={(weightInput) => commit('weightInput', weightInput)}
            />
            <Field
              id="settings-lcg"
              label="LCG from bow"
              unit="%"
              value={numeric.lcgInput}
              error={parsed.lcgError}
              onChange={(lcgInput) => commit('lcgInput', lcgInput)}
            />
            <Field
              id="settings-kg"
              label="KG above keel"
              unit={lengthUnit}
              value={numeric.kgInput}
              error={parsed.kgError}
              onChange={(kgInput) => commit('kgInput', kgInput)}
            />
          </div>
          <p className="mt-3 text-[11px] leading-snug text-ink-3">
            Starting values for a new session and each empty Compare slot — every launch starts from
            them, and editing them does not change the conditions now on screen.
          </p>
        </Group>

        <Group title="Models folder">
          <Row
            id="settings-models-path"
            label="STL dialog start folder"
            note={`The folder the desktop app's STL dialog starts in, and the one saved runs are written into (its ${RUNS_FOLDER_NAME} sub-folder). Empty means the system default in the dialog — the desktop save is refused until one is set.`}
          >
            <div className="flex items-center gap-2">
              <input
                id="settings-models-path"
                type="text"
                value={settings.modelsPath}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  onChange({ modelsPath: e.target.value })
                }
                placeholder="Not set — the dialog opens where it last did"
                className="h-8 min-w-0 flex-1 rounded-md border border-line-2 bg-panel px-2 font-mono text-[12px] text-ink outline-none transition-colors focus:border-accent-500 focus:ring-2 focus:ring-accent-500/15"
              />
              <button
                type="button"
                onClick={() => void browse()}
                disabled={!desktop}
                title={
                  desktop
                    ? 'Choose the folder the STL dialog opens in'
                    : 'Desktop app only — the browser cannot see folders'
                }
                className="h-8 shrink-0 rounded-md border border-line-2 px-3 text-[11px] text-ink-2 transition-colors hover:bg-panel-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              >
                Browse
              </button>
            </div>
          </Row>
          {!desktop && (
            <p className="mt-2 text-[11px] leading-snug text-ink-3">
              Desktop app only — the browser cannot see folders, so Browse is disabled here.
            </p>
          )}
        </Group>
      </div>
    </div>
  )
}
