import { avsCellText, type SlotInputs } from '../lib/compare'
import { fmt, signed } from '../lib/format'
import { type GzMarks, gzMarks } from '../lib/gz-marks'
import type { TrimSolveResult } from '../lib/hydrostatics'
import type { UnitSystem } from '../lib/settings'
import { lengthMmTo, massKgTo } from '../lib/units'
import { useUnits } from './UnitsProvider'
import { SLOT_COLORS } from './Viewer3D'

/**
 * One column of the comparison: the record a slot shows, what it displays
 * (`live ?? record.result`), and the conditions THAT PAIR was produced at.
 *
 * `inputs` is deliberately not the slot's editable conditions: an edit moves
 * those without invalidating the answer on screen, so the note - and anything
 * else that puts numbers next to conditions - must read the ones the
 * DISPLAYED result answers to, never the ones being typed into the fields.
 */
export interface CompareColumn {
  /**
   * What the header calls this column: the record's name, or a fresh hull's
   * file name when the slot was loaded straight from an STL. null = the slot
   * is empty.
   */
  name: string | null
  result: TrimSolveResult | null
  /**
   * The conditions the displayed result was produced at; null when the slot
   * is empty.
   */
  inputs: SlotInputs | null
  /**
   * This column's answer is out of date with its own conditions: a re-solve
   * is in flight, or the conditions have moved on and the new solve has not
   * answered yet (the ~300 ms debounce, and the frame before the solver even
   * starts). Either way the numbers on screen still answer to the PREVIOUS
   * conditions, and the header says so rather than letting the delta imply
   * they are the current ones.
   */
  stale: boolean
}

interface CompareTableProps {
  a: CompareColumn
  b: CompareColumn
}

/** One metric row: the same number read off each result, plus A − B. */
interface MetricRow {
  label: string
  a: string
  b: string
  /** Formatted `A − B` in that row's own units; null when a delta means nothing. */
  delta: string | null
}

interface Section {
  title: string
  rows: MetricRow[]
}

/**
 * What the rows need from the session: the two formatters that convert, the
 * system they are bound to, and the two labels the signed deltas append.
 *
 * Passed into `buildSections` rather than read off a hook there, so the rows
 * stay a pure function of their arguments — and so a row's number and its
 * label are spelled by one source, exactly as `useUnits` guarantees above it.
 */
interface RowUnits {
  units: UnitSystem
  lengthMm: (v: number, digits?: number) => string
  massKg: (v: number, digits?: number) => string
  lengthUnit: string
  massUnit: string
}

/**
 * The rows of the table, in the order `ResultsPanel` reads a single result:
 * equilibrium, form, stability.
 *
 * Deliberately NOT every row of that panel. Five diagnostics (waterplane area,
 * midship area, wetted surface, waterplane second moment, loop count) are not
 * shown: they are derived quantities the comparison does not need, and leaving
 * them out keeps one row set that fits on a phone-width screen without
 * collapsing the table into a scroll.
 *
 * `LCG X` and `LCB X` are IN, and `Waterline Z` stays out: both meshes are
 * centred on their own bounding box at upload (`Upload.tsx`), so each X is
 * that centre's distance from the hull's own midpoint - the same datum
 * `ResultsPanel` documents for the single hull, and comparable the way the
 * draft row is. `Waterline Z` is a height above each hull's own keel, and two
 * keels are not one datum.
 *
 * One row is NOT a reading of a result: `Water` states the conditions each
 * column's DISPLAYED answer was solved in, read from that column's `inputs`.
 * Two runs of one hull in two waters are two different answers - a denser
 * water floats the same mass shallower - so the draft beside a "Fresh" cell
 * is a fresh-water draft, and beside a "Salt" one it is not.
 *
 * A slot with no run yet is a NULL column, not a missing section: the Compare
 * slots compute on their own (a hull that is loaded solves itself), so a single
 * hull's numbers are worth reading while the other slot is still empty - its
 * column and every delta wait for the second run. The caller only asks for
 * sections when at least one of the two has one.
 */
function buildSections(
  a: TrimSolveResult | null,
  b: TrimSolveResult | null,
  aMarks: GzMarks | null,
  bMarks: GzMarks | null,
  aInputs: SlotInputs | null,
  bInputs: SlotInputs | null,
  u: RowUnits,
) {
  const EMPTY = '—'
  // A row whose unit NEVER converts: degrees, and the dimensionless
  // coefficients. These are spelled straight from `fmt`, exactly as before.
  const metric = (label: string, pick: (r: TrimSolveResult) => number, unit = '', digits = 1) => ({
    label,
    a: a === null ? EMPTY : `${fmt(pick(a), digits)}${unit}`,
    b: b === null ? EMPTY : `${fmt(pick(b), digits)}${unit}`,
    delta: a === null || b === null ? null : `${signed(pick(a) - pick(b), digits)}${unit}`,
  })

  // A row whose unit follows the session. The number and its label are spelled
  // by the session's own formatter, so a row cannot print a metric figure under
  // an imperial label; the delta's sign is `signed`'s over the CONVERTED
  // difference, so a direction never depends on the unit system.
  const lengthRow = (label: string, pick: (r: TrimSolveResult) => number, digits = 1) => ({
    label,
    a: a === null ? EMPTY : u.lengthMm(pick(a), digits),
    b: b === null ? EMPTY : u.lengthMm(pick(b), digits),
    delta:
      a === null || b === null
        ? null
        : `${signed(lengthMmTo(pick(a) - pick(b), u.units), digits)} ${u.lengthUnit}`,
  })
  const massRow = (label: string, pick: (r: TrimSolveResult) => number, digits = 1) => ({
    label,
    a: a === null ? EMPTY : u.massKg(pick(a), digits),
    b: b === null ? EMPTY : u.massKg(pick(b), digits),
    delta:
      a === null || b === null
        ? null
        : `${signed(massKgTo(pick(a) - pick(b), u.units), digits)} ${u.massUnit}`,
  })

  const gzRow: MetricRow = {
    label: 'GZ peak',
    a: aMarks?.gzMax ? `${u.lengthMm(aMarks.gzMax.GZ)} @ ${fmt(aMarks.gzMax.heelDeg)}°` : EMPTY,
    b: bMarks?.gzMax ? `${u.lengthMm(bMarks.gzMax.GZ)} @ ${fmt(bMarks.gzMax.heelDeg)}°` : EMPTY,
    delta:
      aMarks?.gzMax && bMarks?.gzMax
        ? `${signed(lengthMmTo(aMarks.gzMax.GZ - bMarks.gzMax.GZ, u.units))} ${u.lengthUnit}`
        : null,
  }

  const avsRow: MetricRow = {
    label: 'Angle of vanishing stability',
    a: aMarks === null ? EMPTY : avsCellText(aMarks),
    b: bMarks === null ? EMPTY : avsCellText(bMarks),
    delta:
      aMarks !== null && bMarks !== null && aMarks.avsDeg !== null && bMarks.avsDeg !== null
        ? `${signed(aMarks.avsDeg - bMarks.avsDeg)}°`
        : null,
  }

  // A non-converged sweep's numbers are a best estimate. The row marks them
  // as such instead of letting them sit beside a settled run's in every other
  // row and in the delta.
  const convergedCell = (r: TrimSolveResult | null): string =>
    r === null
      ? EMPTY
      : r.converged
        ? `yes (${r.planesEvaluated} planes)`
        : `approx (${r.planesEvaluated} planes)`

  const convergedRow: MetricRow = {
    label: 'Converged',
    a: convergedCell(a),
    b: convergedCell(b),
    delta: null,
  }

  // The one CONDITIONS row: the water each column's displayed answer was
  // solved in. It reads the column's `inputs` — the conditions the DISPLAYED
  // result answers to, exactly as `CompareColumn` documents — so a live slot
  // and a picked record both state the water their own numbers float in. It
  // never converts: fresh/salt is a KIND, spelled the same in every system,
  // and a denser water floats the same mass shallower, so a delta is the word
  // "differs" rather than a signed number.
  const waterCell = (inputs: SlotInputs | null): string =>
    inputs === null ? EMPTY : inputs.water === 'salt' ? 'Salt' : 'Fresh'
  const waterRow: MetricRow = {
    label: 'Water',
    a: waterCell(aInputs),
    b: waterCell(bInputs),
    delta:
      aInputs === null || bInputs === null || aInputs.water === bInputs.water ? null : 'differs',
  }

  const sections: Section[] = [
    {
      title: 'Equilibrium',
      rows: [
        lengthRow('Draft (center)', (r) => r.draftMm),
        // Trim is an angle in both systems: never converted.
        metric('Trim', (r) => r.trimDeg, '°', 2),
        massRow('Displacement', (r) => r.displacementKg),
        waterRow,
        lengthRow('Waterline length (LWL)', (r) => r.LWL),
        lengthRow('Waterline beam (BWL)', (r) => r.BWL),
        lengthRow('LCG X', (r) => r.lcg.x),
        lengthRow('LCB X', (r) => r.lcb.x),
        lengthRow('LCB–LCG offset', (r) => r.lcbLcgOffsetMm),
        lengthRow('Bow freeboard', (r) => r.bowFreeboardMm),
        lengthRow('Stern freeboard', (r) => r.sternFreeboardMm),
        convergedRow,
      ],
    },
    {
      title: 'Form Coefficients',
      rows: [
        // Dimensionless ratios, and tonnes per centimetre immersion is not a
        // US-customary figure: none of these converts.
        metric('Block Coeff (Cb)', (r) => r.Cb, '', 4),
        metric('Prismatic Coeff (Cp)', (r) => r.Cp, '', 4),
        metric('Midship Coeff (Cm)', (r) => r.Cm, '', 4),
        metric('Waterplane Coeff (Cwp)', (r) => r.Cwp, '', 4),
        metric('Tonnes per cm immersion', (r) => r.tpcTonnesPerCm, '', 4),
      ],
    },
    {
      title: 'Stability',
      rows: [
        lengthRow('KB (Keel→Buoyancy)', (r) => r.KB),
        lengthRow('BM (Metacentric radius)', (r) => r.BM),
        lengthRow('KM (Keel→Metacenter)', (r) => r.KM),
        lengthRow('KG (Keel→Gravity)', (r) => r.kgMm),
        lengthRow('Initial stability (GM)', (r) => r.GM),
        gzRow,
        avsRow,
      ],
    },
  ]
  return sections
}

const columnStyle = (index: 0 | 1) => ({
  color: `#${SLOT_COLORS[index].toString(16).padStart(6, '0')}`,
})

/**
 * The full table - every metric the format carries, behind the panel's footer.
 *
 * The Compare tab LEADS with the six metrics that decide a comparison; this is
 * the receipt behind "All metrics", and it is here rather than in the lead
 * because a 23-row table read as the page's headline makes the comparison
 * unreadable.
 */
export default function CompareTable({ a, b }: CompareTableProps) {
  const aMarks = a.result ? gzMarks(a.result.gzCurve) : null
  const bMarks = b.result ? gzMarks(b.result.gzCurve) : null
  const any = a.result !== null || b.result !== null
  const { units, lengthMm, massKg } = useUnits()
  // The two labels the signed deltas need, beside the numbers they belong to.
  const u: RowUnits = {
    units,
    lengthMm,
    massKg,
    lengthUnit: units === 'imperial' ? 'in' : 'mm',
    massUnit: units === 'imperial' ? 'lb' : 'kg',
  }
  const sections = any
    ? buildSections(a.result, b.result, aMarks, bMarks, a.inputs, b.inputs, u)
    : []

  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="text-[11px] text-ink-3">
          <th scope="col" className="pb-1 text-left font-medium">
            Metric
          </th>
          <th scope="col" className="pb-1 text-right font-medium" style={columnStyle(0)}>
            A ·{' '}
            <span className="font-normal text-ink-3">
              {a.name ?? 'empty'}
              {a.stale ? ' (re-solving)' : ''}
            </span>
          </th>
          <th scope="col" className="pb-1 text-right font-medium" style={columnStyle(1)}>
            B ·{' '}
            <span className="font-normal text-ink-3">
              {b.name ?? 'empty'}
              {b.stale ? ' (re-solving)' : ''}
            </span>
          </th>
          <th scope="col" className="pb-1 text-right font-medium text-ink-3">
            Δ (A − B)
          </th>
        </tr>
      </thead>
      {sections.map((section) => (
        <tbody key={section.title}>
          <tr>
            <th
              scope="colgroup"
              colSpan={4}
              className="pt-3 pb-1 text-left text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase"
            >
              {section.title}
            </th>
          </tr>
          {section.rows.map((row) => (
            <tr key={row.label} className="border-t border-line">
              <th scope="row" className="py-1 pr-2 text-left text-[11px] font-normal text-ink-2">
                {row.label}
              </th>
              <td className="py-1 text-right font-mono text-[11px] tabular-nums text-ink">
                {row.a}
              </td>
              <td className="py-1 text-right font-mono text-[11px] tabular-nums text-ink">
                {row.b}
              </td>
              <td className="py-1 text-right font-mono text-[11px] tabular-nums text-accent-300">
                {row.delta ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  )
}
