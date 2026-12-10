import { type ReactNode, useEffect, useRef, useState } from 'react'
import { waterStampLine } from '../lib/analysis-currency'
import type { SlotInputs } from '../lib/compare'
import {
  exportBlockedReason,
  exportFileName,
  type RunExportKind,
  runExportCsv,
  runExportJson,
} from '../lib/export-run'
import { fmt, signed } from '../lib/format'
import { endTipWetsBeforeVanishing, gzMarks } from '../lib/gz-marks'
import { saveRunExport } from '../lib/host'
import type { TrimSolveResult, WaterKind } from '../lib/hydrostatics'
import { lengthMmTo } from '../lib/units'
import GzChart from './GzChart'
import { useUnits } from './UnitsProvider'
import type { LoadedMesh } from './Upload'

interface ResultsPanelProps {
  result: TrimSolveResult | null
  /**
   * The water the result was solved in — the stamp beside the result state,
   * which the out-of-date flag reads too. Null exactly when there is no result
   * to describe, so this line can never outlive the numbers under it.
   */
  solvedWater: WaterKind | null
  mesh: LoadedMesh | null
  /** A solve is in flight: the numbers on screen would be stale, so show dashes. */
  solving: boolean
  /**
   * The conditions the result on screen was solved at — a run export's
   * `targets` block. Null until a solve has finished, so nothing is offered
   * while the panel is empty or holding dashes.
   */
  solvedInputs: SlotInputs | null
  /**
   * The Settings page's models folder, where the desktop shell writes saved
   * runs. A browser tab ignores it and downloads the file instead, so an empty
   * string is not an error there.
   */
  modelsPath?: string
}

/**
 * A big magnitude in readable scientific form: 2.7896e11 reads as "2.79e11"
 * rather than the twelve-digit integer `fmt` would print. A waterplane moment
 * off a decimated mesh has nowhere near mm⁴ resolution, so those digits would
 * be noise pretending to be precision.
 */
function sci(value: number, digits = 3) {
  if (!Number.isFinite(value) || value === 0) return '0'
  const exp = Math.floor(Math.log10(Math.abs(value)))
  return `${(value / 10 ** exp).toFixed(digits - 1)}e${exp}`
}

interface KeyProps {
  label: string
  value: string
  unit?: string
  note?: string
  noteTone?: 'good' | 'warn' | 'bad'
  size?: 'lead' | 'sub'
  /** Hover text for a label whose name is not self-explanatory. */
  title?: string
}

function Key({ label, value, unit, note, noteTone = 'good', size = 'lead', title }: KeyProps) {
  const tone = noteTone === 'warn' ? 'text-warn' : noteTone === 'bad' ? 'text-bad' : 'text-good'
  return (
    <div className="min-w-0">
      <span className="block text-[11px] text-ink-3" title={title}>
        {label}
      </span>
      <span
        className={`mt-1 block whitespace-nowrap font-mono font-medium tabular-nums ${
          size === 'lead'
            ? 'text-2xl leading-[1.15] tracking-[-0.02em]'
            : 'text-base leading-tight tracking-[-0.01em]'
        } ${value === '—' ? 'text-ink-3' : ''}`}
      >
        {value}
        {unit && (
          <small className="ml-1 text-[11px] font-normal tracking-normal text-ink-3">{unit}</small>
        )}
      </span>
      {note && <span className={`mt-1 block text-[11px] ${tone}`}>{note}</span>}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-[11px] font-medium text-ink-3">{title}</p>
      <dl className="grid gap-1">{children}</dl>
    </div>
  )
}

function Row({
  label,
  value,
  accent = false,
}: {
  label: string
  value: ReactNode
  accent?: boolean
}) {
  return (
    <div className="flex items-baseline gap-3 text-[13px]">
      <dt className="text-ink-2">{label}</dt>
      <dd className={`ml-auto font-mono tabular-nums ${accent ? 'text-accent-300' : 'text-ink'}`}>
        {value}
      </dd>
    </div>
  )
}

function Note({ tone = 'warn', children }: { tone?: 'warn' | 'bad'; children: ReactNode }) {
  return (
    <p
      className={`mt-2 flex items-start gap-2 text-[11px] leading-snug ${
        tone === 'bad' ? 'text-bad' : 'text-warn'
      }`}
    >
      <i className="mt-1 h-1.5 w-1.5 flex-none rounded-full bg-current" />
      <span>{children}</span>
    </p>
  )
}

/**
 * The empty chart keeps the panel's shape stable before a solve: axes, no
 * curve. It is a placeholder, not a result, so it carries no numbers.
 */
function EmptyChart() {
  const { units } = useUnits()
  return (
    <div className="relative h-[150px] rounded-lg border border-dashed border-line-2 bg-white/[0.01]">
      <span className="absolute left-3 top-2 text-[11px] text-ink-3">
        GZ ({units === 'imperial' ? 'in' : 'mm'})
      </span>
      <div className="absolute inset-x-3 bottom-2 flex justify-between border-t border-line-2 pt-1 text-[11px] text-ink-3">
        <span>0</span>
        <span>15°</span>
        <span>30°</span>
        <span>45°</span>
      </div>
    </div>
  )
}

/**
 * The readout: three numbers a reader wants first, three that qualify them,
 * then the righting-arm curve. The full solve is one toggle away, grouped as
 * a receipt.
 *
 * Every number is `—` when there is no current result. While a solve is in
 * flight the previous numbers are withheld rather than shown as if they
 * answered the conditions now on screen.
 */
export default function ResultsPanel({
  result,
  solvedWater,
  mesh,
  solving,
  solvedInputs,
  modelsPath = '',
}: ResultsPanelProps) {
  const shown = solving ? null : result
  const [showAll, setShowAll] = useState(false)
  const [saving, setSaving] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const receiptRef = useRef<HTMLDivElement | null>(null)

  // A new hull clears the result; an open receipt with nothing to receipt
  // would be an empty state pretending to be a panel.
  useEffect(() => {
    if (!result) setShowAll(false)
    // And a note about a save belongs to the run it was written from: leaving
    // "Saved …" under the NEXT run's numbers would claim a file that holds the
    // previous answer.
    setExportNote(null)
  }, [result])

  // Opening the receipt reveals it BELOW the fold — the panel body scrolls and
  // the receipt is the last thing in it. Scroll its top into view, or the click
  // looks like it did nothing.
  useEffect(() => {
    if (!showAll) return
    const body = bodyRef.current
    const receipt = receiptRef.current
    if (!body || !receipt) return
    const top = receipt.getBoundingClientRect().top - body.getBoundingClientRect().top
    body.scrollTo({ top: body.scrollTop + top, behavior: 'smooth' })
  }, [showAll])

  const marks = shown ? gzMarks(shown.gzCurve) : null
  const { units, lengthMm, massKg, volumeLiters, areaSpec } = useUnits()
  // Two labels and one area spelling, written once for the whole panel. They
  // are LAYOUT, not arithmetic: every conversion below goes through the bound
  // helpers above, and these name the suffix those helpers append so a `Key`
  // row's number and its unit are spelled by one source rather than two.
  const lengthUnit = units === 'imperial' ? 'in' : 'mm'
  // The two area rows: m² in a metric session, square inches in an imperial
  // one, from the bound `areaSpec` — which is why no division is typed here.
  const area = areaSpec
  const endTip = shown?.endTipImmersionDeg ?? null
  const endTipFirst =
    shown && marks ? endTipWetsBeforeVanishing(shown.endTipImmersionDeg, marks) : null
  // Which water these numbers were solved in. Read from the SAME stamp the
  // out-of-date flag on the Calculate button reads, so there is no second place
  // the water can be read from and no new field on the result; gated on `shown`
  // like every number below it — no line while a solve is in flight, and none
  // when there is no result to describe.
  const waterLine = shown && solvedWater !== null ? waterStampLine(solvedWater) : null

  const trimNote = shown
    ? Math.abs(shown.trimDeg) < 0.05
      ? 'level'
      : shown.trimDeg > 0
        ? 'bow up'
        : 'bow down'
    : undefined
  const gmNote = shown
    ? shown.GM >= 100
      ? 'stable'
      : shown.GM >= 0
        ? 'low'
        : 'negative'
    : undefined
  const gmTone = shown ? (shown.GM >= 100 ? 'good' : shown.GM >= 0 ? 'warn' : 'bad') : 'good'

  // Everything a run export needs, narrowed into one value so the row below
  // and its handler cannot disagree about whether there is a run to save: a
  // mesh, the answer on screen (NOT the previous one while a solve is in
  // flight - those dashes are the whole point of withholding it), and the
  // conditions that answer was solved at.
  const exportRun =
    mesh !== null && shown !== null && solvedInputs !== null
      ? { mesh, result: shown, targets: solvedInputs }
      : null
  const exportBlocked = exportRun
    ? exportBlockedReason(exportRun.mesh, exportRun.result, exportRun.targets)
    : null

  /**
   * One save. The whole body is inside the try, including the record's
   * construction: a refusal there (a page that could not hash the model) is a
   * message on a status line, not an uncaught throw out of a click handler.
   */
  const saveExport = async (kind: RunExportKind): Promise<void> => {
    if (!exportRun || exportBlocked !== null) return
    setSaving(true)
    setExportNote(null)
    try {
      const fileName = exportFileName(kind, exportRun.mesh.sha256Hex)
      const contents =
        kind === 'json'
          ? runExportJson(
              exportRun.targets,
              exportRun.result,
              exportRun.mesh.sha256Hex,
              exportRun.mesh.fileName,
            )
          : runExportCsv(
              exportRun.targets,
              exportRun.result,
              exportRun.mesh.sha256Hex,
              exportRun.mesh.fileName,
            )
      const written = await saveRunExport({ modelsFolder: modelsPath, fileName, contents })
      setExportNote(written === null ? `Downloaded ${fileName}` : `Saved ${written}`)
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error)
      setExportNote(`Could not save the run: ${cause}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/*
        The body scrolls; the "All values" control is a footer below it. It
        used to be a `sticky bottom-0` row inside the scroll area, which put a
        second bar over the panel's bottom edge — the content scrolled under it
        and a strip of text showed through beneath the button's own baseline.
        A footer outside the scrollport cannot have anything under it.
      */}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-4">
        {waterLine !== null && <p className="mb-3 text-[11px] text-ink-3">{waterLine}</p>}
        <div className="grid grid-cols-3 gap-3 border-b border-line pb-4">
          {/* Every mm in the Keys is a length readout, and the thresholds the
              notes compare against (100 mm, and the GM tone band) stay
              metric-native so a units change cannot move a verdict. */}
          <Key
            label="Draft"
            value={shown ? fmt(lengthMmTo(shown.draftMm, units)) : '—'}
            unit={lengthUnit}
            note={shown ? 'at midship' : undefined}
          />
          {/* Trim is an angle in both systems: never converted. */}
          <Key label="Trim" value={shown ? signed(shown.trimDeg) : '—'} unit="°" note={trimNote} />
          <Key
            label="Initial stability"
            title="Metacentric height (GM) — how strongly the hull rights itself when you tilt it"
            value={shown ? fmt(lengthMmTo(shown.GM, units)) : '—'}
            unit={lengthUnit}
            note={gmNote}
            noteTone={gmTone}
          />
        </div>

        <div className="grid grid-cols-3 gap-3 pt-4">
          <Key
            label="Waterline length"
            value={shown ? fmt(lengthMmTo(shown.LWL, units)) : '—'}
            unit={lengthUnit}
            size="sub"
          />
          <Key
            label="Bow freeboard"
            value={shown ? fmt(lengthMmTo(shown.bowFreeboardMm, units)) : '—'}
            unit={lengthUnit}
            size="sub"
          />
          <Key
            label="Stern freeboard"
            value={shown ? fmt(lengthMmTo(shown.sternFreeboardMm, units)) : '—'}
            unit={lengthUnit}
            size="sub"
          />
        </div>

        {shown && (
          <>
            {/* The 100 mm ceiling is metric-native, the way TPC and the mm⁴
                moments keep their metric spelling: it is a hull-class
                criterion, not a measurement of this hull. Spelling it in the
                session's unit rounds a 99.5 mm GM and the ceiling itself to
                the same "3.9 in", and the note then says a value is under
                itself. */}
            {shown.GM < 100 && (
              <Note tone={shown.GM < 0 ? 'bad' : 'warn'}>
                {shown.GM < 0
                  ? `Negative stability — the hull does not right itself from upright.`
                  : shown.GM === 0
                    ? 'Zero stability — the hull holds upright but has no righting arm to return to.'
                    : `Low initial stability — ${lengthMm(shown.GM)} is under 100 mm.`}
              </Note>
            )}
            {endTipFirst !== null && (
              <Note>
                An end immerses at {fmt(endTipFirst.endTipDeg)}°, before the{' '}
                {fmt(endTipFirst.avsDeg)}° vanishing angle — the stem tip is at the waterline while
                the hull still has a righting arm to lose.
              </Note>
            )}
            {shown.waterplaneLoopCount !== 1 && (
              <Note>
                {shown.waterplaneLoopCount === 0
                  ? 'no closed waterplane contour at this waterline — its area and Ix are 0, so the stability figure reads KB − KG.'
                  : `waterplane contour split into ${shown.waterplaneLoopCount} loops — the stability figures assume a single closed waterplane, so treat them as unreliable. A genuinely two-lobed waterplane (twin hull, tunnel) does this legitimately.`}
              </Note>
            )}
          </>
        )}

        <div className="mt-4">
          <div className="mb-2 flex items-baseline gap-2">
            <p className="text-[11px] font-medium text-ink-3">Righting arm (GZ)</p>
            {marks && (
              <span className="ml-auto font-mono text-[11px] tabular-nums text-ink-3">
                {marks.avsDeg !== null
                  ? `AVS ${fmt(marks.avsDeg)}°`
                  : `no AVS within ${fmt(marks.maxHeelDeg)}°`}
              </span>
            )}
          </div>
          {shown && marks ? (
            <GzChart
              curve={shown.gzCurve}
              marks={marks}
              currentHeelDeg={shown.heelDeg}
              endTipImmersionDeg={shown.endTipImmersionDeg}
            />
          ) : (
            <EmptyChart />
          )}
        </div>

        {showAll && shown && (
          <div ref={receiptRef} className="mt-4">
            {mesh && (
              <>
                <Group title="Hull">
                  <Row label="Length (X)" value={lengthMm(mesh.stats.bounds.size.x)} />
                  <Row label="Beam (Y)" value={lengthMm(mesh.stats.bounds.size.y)} />
                  <Row label="Depth (Z)" value={lengthMm(mesh.stats.bounds.size.z)} />
                  <Row label="Volume" value={volumeLiters(mesh.stats.volumeLiters)} accent />
                  <Row
                    label="Watertight"
                    value={
                      mesh.stats.watertight.watertight
                        ? 'yes'
                        : `${mesh.stats.watertight.openEdgeCount} open edges`
                    }
                  />
                </Group>
                <p className="mt-2 text-[11px] leading-snug text-ink-3" title={mesh.orientNote}>
                  {mesh.orientNote}
                </p>
              </>
            )}

            <Group title="Equilibrium">
              <Row label="Displacement" value={massKg(shown.displacementKg)} />
              <Row label="Target" value={massKg(shown.targetKg)} />
              <Row label="Waterplane area" value={area(shown.waterplaneAreaMm2)} />
              <Row label="Waterline length (LWL)" value={lengthMm(shown.LWL)} />
              <Row label="Waterline beam (BWL)" value={lengthMm(shown.BWL)} />
              <Row label="Waterline Z" value={lengthMm(shown.waterlineZ)} />
              {/* Signed lengths: the sign is `signed`'s and the number is
                  converted first, so a direction never depends on the unit
                  system — a starboard bow that reads "-3 in" in an imperial
                  session is the same "-3 mm" in a metric one. */}
              <Row
                label="LCG X"
                value={`${signed(lengthMmTo(shown.lcg.x, units))} ${lengthUnit}`}
              />
              <Row
                label="LCB X"
                value={`${signed(lengthMmTo(shown.lcb.x, units))} ${lengthUnit}`}
              />
              <Row label="LCB − LCG offset" value={lengthMm(shown.lcbLcgOffsetMm)} accent />
              <Row
                label="LCF X"
                value={`${signed(lengthMmTo(shown.waterplaneCentroidX, units))} ${lengthUnit}`}
              />
              {/* Tonnes per centimetre immersion is not a US-customary figure:
                  it keeps its metric spelling in an imperial session. */}
              <Row label="Tonnes per cm immersion" value={fmt(shown.tpcTonnesPerCm, 4)} />
              <Row
                label="Converged"
                value={
                  shown.converged
                    ? `yes (${shown.planesEvaluated} planes)`
                    : `approx (${shown.planesEvaluated} planes)`
                }
              />
              {shown.heelDeg !== 0 && (
                <Row label="Fixed heel angle" value={`${signed(shown.heelDeg)}°`} accent />
              )}
            </Group>

            <Group title="Form coefficients">
              {/* Dimensionless: the same ratio in every unit system. */}
              <Row label="Block (Cb)" value={fmt(shown.Cb, 4)} />
              <Row label="Prismatic (Cp)" value={fmt(shown.Cp, 4)} />
              <Row label="Midship (Cm)" value={fmt(shown.Cm, 4)} />
              <Row label="Waterplane (Cwp)" value={fmt(shown.Cwp, 4)} />
              <Row label="Wetted surface area" value={area(shown.wettedSurfaceAreaMm2)} />
            </Group>

            <Group title="Stability">
              <Row label="KB (keel→buoyancy)" value={lengthMm(shown.KB)} />
              <Row label="BM (metacentric radius)" value={lengthMm(shown.BM)} />
              <Row label="KM (keel→metacenter)" value={lengthMm(shown.KM)} />
              <Row label="KG (keel→gravity)" value={lengthMm(shown.kgMm)} />
              <Row label="Initial stability (GM)" value={lengthMm(shown.GM)} accent />
              {/* A second moment of area is not a US-customary figure, and
                  `areaSpec` applied to it would be plain wrong (it is an area
                  SQUARED, an L⁴): it keeps `sci` and its mm⁴ label. */}
              <Row
                label="Waterplane I_y (longitudinal)"
                value={`${sci(shown.waterplaneIyyMm4)} mm⁴`}
              />
              <Row
                label="End-tip immersion ≈"
                value={
                  endTip === null
                    ? `not reached within ${fmt(marks?.maxHeelDeg ?? 0)}°`
                    : `${fmt(endTip)}°`
                }
              />
            </Group>
            <p className="mt-2 text-[11px] leading-snug text-ink-3">
              The stem tip on the upright, untrimmed hull, interpolated between the curve's 5°
              samples.
            </p>
            <p className="mt-2 text-[11px] leading-snug text-ink-3">
              X values are from the mesh centre; the LCB−LCG offset is the trim solve's residual, in
              the posed frame.
            </p>
          </div>
        )}

        {/*
          Saving a run. It is NOT part of the receipt and not part of the
          footer: the receipt is the numbers themselves, the footer is one
          toggle, and this is the one thing here that leaves the app. It sits
          at the end of the body so the footer button keeps the panel's bottom
          edge.

          The buttons are disabled with a stated reason rather than hidden when
          the record cannot be written: a plain-HTTP page produces a mesh with
          no hash, and a user who cannot save must be told why instead of
          finding no button where they expected one.
        */}
        {exportRun && (
          <div className="mt-4 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void saveExport('json')}
                disabled={saving || exportBlocked !== null}
                className="rounded-md border border-line-2 px-2.5 py-1 text-[12px] text-ink-2 transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                Save JSON
              </button>
              <button
                type="button"
                onClick={() => void saveExport('csv')}
                disabled={saving || exportBlocked !== null}
                className="rounded-md border border-line-2 px-2.5 py-1 text-[12px] text-ink-2 transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                Save CSV
              </button>
            </div>
            {exportBlocked !== null && (
              <p className="mt-2 text-[11px] leading-snug text-warn">{exportBlocked}</p>
            )}
            {exportNote !== null && (
              <p className="mt-2 break-all text-[11px] leading-snug text-ink-3">{exportNote}</p>
            )}
          </div>
        )}
      </div>

      {/*
        A button, not a switch. The switch used to sit flush against the panel's
        right edge, where the panel's own border and the scrollbar lane clip it —
        the control was visible but its hit area fell outside the panel, so the
        second click (to close the receipt) never landed. A plain text button
        carries the whole label as its target and states its own state, so it
        cannot be half-out of reach.

        It is a footer, not a sticky row inside the scroll area: the panel's
        bottom edge belongs to this bar, so no scrolled content can appear
        under it or peek through beside it.
      */}
      <button
        type="button"
        onClick={() => setShowAll((open) => !open)}
        disabled={!shown}
        aria-expanded={showAll}
        className="flex h-11 w-full shrink-0 items-center gap-2 border-t border-line bg-page px-5 text-left text-[13px] text-ink-2 transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="font-medium text-ink">{showAll ? 'Hide values' : 'All values'}</span>
        <span
          aria-hidden="true"
          className={`ml-auto text-[11px] transition-transform ${showAll ? 'rotate-180' : ''}`}
        >
          ▾
        </span>
      </button>
    </div>
  )
}
