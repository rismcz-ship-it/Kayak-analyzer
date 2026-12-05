/**
 * The app's input layer: what counts as a number, what range each input is
 * allowed, how the form validates itself and how the browser remembers a set
 * of inputs. It lives in its own module, out of the component, for one reason:
 * `App.tsx` held all of it privately and nothing in `tests/` could import it,
 * so the whole path from a keystroke to a solve ran with no assertions. That is
 * the defect class that produced Task 6's untested gates and Task 9's
 * unreachable JSX condition, and the fix here is the repo's own seam — the same
 * one `gz-marks.ts` uses — pulled over to the inputs.
 *
 * One rule holds the module together: the FORM and the RESTORE share one gate.
 * `parseInputs` and `readStoredInputs` judge every value with the same
 * `*Usable` predicate below, so a value the form rejects can never be one the
 * restore offers — that sharing is what stops a stored `kgMm: 0` booting the
 * app with Calculate permanently disabled. Every bound is therefore exported
 * once and read by both paths, and `verify-inputs.ts` drives each of them
 * through both.
 *
 * Layering, stated so it is not a surprise: the imports are `fmt` for the
 * scale notices, the *type* `ScaleAdvice` (erased at compile time) and one
 * value, `DEFAULT_KG_MM`, from the solver — so loading this module loads the
 * solver graph. Both modules are framework-free, so the suite still runs in
 * Node with no browser shims. The constant stays in `hydrostatics.ts` because
 * that is where `AGENTS.md` puts the KG default, and the alternative is a
 * second copy of it free to drift from the one the solver uses.
 *
 * Units enter here, at the parse edge, and only here: the FORM may be typed in
 * kilograms or pounds and the STORAGE is always kg/mm, so the conversion lives
 * between the field string and the shared predicate rather than beside it. The
 * predicates keep judging kg and mm — one gate, one set of bounds — and
 * `respellInputFields` is the single place a typed value changes unit, which
 * is why switching units can never move a stored number or fire the Compare
 * tab's out-of-date flag: a re-spelled field parses to the same value it
 * parsed to before, to within the display digit the spelling rounds to.
 * "75" respelled as "165.3 lb" parses back to 74.98 kg, not to 75.000 —
 * lossy by design, because the display rounding is not the stored value.
 */
import { fmt } from './format'
import type { ScaleAdvice } from './geometry'
import { DEFAULT_KG_MM } from './hydrostatics'
import type { DefaultConditions, UnitSystem } from './settings'
import { lengthMm, lengthMmFrom, lengthMmTo, MM_PER_INCH, massKgFrom, massKgTo } from './units'

/**
 * Bounds for the three numeric inputs. Outside them there is no honest answer
 * to give: under 20 kg is not a paddler plus gear plus boat, over 200 kg is,
 * and a KG above 1000 mm puts the centre of gravity above the deck of any
 * kayak, where GM stops describing anything real.
 */
export const WEIGHT_MIN = 20
export const WEIGHT_MAX = 200
export const LCG_MIN = 0
export const LCG_MAX = 100
export const KG_MIN = 0
export const KG_MAX = 1000
/**
 * The heel slider's own range, enforced on the restored value too.
 *
 * Deliberately narrower than the solver's `DEFAULT_GZ_HEEL_ANGLES_DEG` (which
 * runs to 45°): the curve is plotted that far for completeness, but asking for
 * a heel to be *solved* past ~30° leaves the range where wall-sided GM/BM says
 * anything real about a hull this small.
 */
export const HEEL_MIN = -30
export const HEEL_MAX = 30

/** Versioned so a future schema change can tell its own entries apart. */
export const INPUTS_STORAGE_KEY = 'kayak-analyzer.inputs.v1'

/** The three text fields; the numbers are derived from these, never the reverse. */
export type NumericInputs = {
  weightInput: string
  lcgInput: string
  kgInput: string
}

/** All input state, raw strings plus the fixed-heel toggle behind them. */
export type InputFields = NumericInputs & {
  heelDeg: number
  showHeelInput: boolean
}

export type ParsedInputs = {
  /** Each field's number — null only when THAT field alone is unusable. */
  weightKg: number | null
  lcgPercent: number | null
  kgMm: number | null
  /** Each field's own reason, so it can sit under the control it names. */
  weightError: string | null
  lcgError: string | null
  kgError: string | null
  /** The first failure in weight → LCG → KG order; null only when all three are usable. */
  inputError: string | null
}

/** The state the app persists when it has a complete, valid form. */
export type PersistableInputs = {
  weightKg: number | null
  lcgPercent: number | null
  kgMm: number | null
  heelDeg: number
  showHeelInput: boolean
}

/**
 * The storage read the module needs, and no more. It is a function rather than
 * `Storage` so a test can hand it a bag of strings, a throwing stub or nothing
 * at all, and so the browser's storage can throw on *access* (private mode)
 * with the throw still happening inside this module's try/catch.
 */
export type StorageReader = (key: string) => string | null

/**
 * The storage WRITE the modules need, and no more - the mirror of
 * {@link StorageReader}. It is a function for the same reasons: a test can hand
 * it a bag that records, a module never reaches for the storage global itself,
 * and a browser whose storage throws on access (private mode, quota) throws
 * inside the caller's catch rather than inside an unrelated render path.
 */
export type StorageWriter = (key: string, value: string) => void

/**
 * `Number('')` is 0 — the historic defect that produced this rule, fixed in
 * `4b6ba2a` when the state moved from numeric setters to raw strings: clearing
 * a field must never hand the solver a 0 kg kayak. Empty, whitespace and
 * anything non-finite are "no number", never 0.
 */
export function toNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max
}

/**
 * One named predicate per field, shared by the input validation and the
 * restore path — the single gate that keeps a stored value the form rejects
 * (a KG of 0) from booting the app with Calculate permanently disabled.
 */
export const weightUsable = (value: number): boolean => inRange(value, WEIGHT_MIN, WEIGHT_MAX)
export const lcgUsable = (value: number): boolean => inRange(value, LCG_MIN, LCG_MAX)
export const heelUsable = (value: number): boolean => inRange(value, HEEL_MIN, HEEL_MAX)
// KG is a height above the keel, so 0 is not merely out of range: it puts the
// centre of gravity in the keel, and solveTrim refuses it.
export const kgUsable = (value: number): boolean => value > KG_MIN && value <= KG_MAX

/** One field: either a number the solver can consume, or why it cannot. */
function judgeField(
  value: number | null,
  usable: (value: number) => boolean,
  notANumber: string,
  outOfRange: string,
): { value: number | null; error: string | null } {
  if (value === null) return { value: null, error: notANumber }
  if (!usable(value)) return { value: null, error: outOfRange }
  return { value, error: null }
}

/** One field read straight off its string, in the unit the module keeps. */
function parseField(
  raw: string,
  usable: (value: number) => boolean,
  notANumber: string,
  outOfRange: string,
): { value: number | null; error: string | null } {
  return judgeField(toNumber(raw), usable, notANumber, outOfRange)
}

/**
 * A bound spelled the way the user would type it in the session's own unit —
 * the range clause of an out-of-range message. The conversion is the named
 * helper's, so a band can only be wrong if the factor is; the ROUNDING is per
 * band and stated where the band is written, because the metric originals are
 * whole numbers and a converted whole bound reads as a whole one.
 *
 * Metric keeps the raw number the bounds are written in rather than going
 * through `fmt`: `fmt` groups thousands, and "1,000 mm" is neither the string
 * the suite pins nor the one worth reading under an error.
 */
function boundText(
  native: number,
  units: UnitSystem,
  toDisplay: (v: number, u: UnitSystem) => number,
  digits: number,
): string {
  return units === 'imperial' ? fmt(toDisplay(native, units), digits) : String(native)
}

/**
 * The three range clauses of the out-of-range messages, spelled in the
 * session's own unit.
 *
 * One source for the two surfaces that quote a band: the form's own
 * `parseInputs` below, and `compare.ts`'s `inputsProblem`, which gates a slot
 * on exactly the same rules. Two copies of "Target weight must be 44–441 lb."
 * would be two bounds free to drift apart, and the labels are spelled here
 * beside the numbers they belong to rather than read off `units.ts`, whose
 * whole export surface is pinned by its suite — these strings are display,
 * never arithmetic.
 *
 * Metric keeps the raw number the bounds are written in rather than going
 * through `fmt`: `fmt` groups thousands, and "1,000 mm" is neither the string
 * the suite pins nor the one worth reading under an error.
 */
export function rangeClauses(units: UnitSystem = 'metric'): {
  weight: string
  lcg: string
  kg: string
} {
  const massUnit = units === 'imperial' ? 'lb' : 'kg'
  const lengthUnit = units === 'imperial' ? 'in' : 'mm'
  return {
    // Whole pounds: the weight band a paddler reads, and the one the range
    // clause is quoted in.
    weight: `Target weight must be ${boundText(WEIGHT_MIN, units, massKgTo, 0)}–${boundText(WEIGHT_MAX, units, massKgTo, 0)} ${massUnit}.`,
    lcg: `LCG must be ${LCG_MIN}–${LCG_MAX} %.`,
    // Hundredths of an inch: the KG band keeps a decimal because 1000 mm is
    // 39.4 in, and a whole-inch ceiling would quietly lose the top of the range.
    kg: `KG must be above ${boundText(KG_MIN, units, lengthMmTo, 1)} ${lengthUnit} and at most ${boundText(KG_MAX, units, lengthMmTo, 1)} ${lengthUnit}.`,
  }
}

/**
 * Re-spell the three field strings in another unit — the ONLY place a typed
 * value changes unit, and the reason a units switch can never silently solve
 * at different conditions: the re-spelled field parses to the same value it
 * parsed to before.
 *
 * A COMPLETE, VALID field converts through the round trip `*From` → `*To`: the
 * number the user typed is read in the unit it was typed in, then written back
 * in the new one, so a 75 kg field leaves as "165.3" and returns as 74.98 —
 * lossy by design, because the display rounding is not the stored value.
 * Anything else passes through BYTE IDENTICAL: a partial ("7"), an unparseable
 * ("abc"), an empty field, or a number the shared predicate rejects. Rewriting
 * "1" into "0.5" while someone types "165" destroys the input to preserve a
 * value that is not there yet, and the fields are judged independently so one
 * bad field never blocks the other two.
 *
 * LCG is a percentage in both systems and is returned untouched, and metric →
 * metric is the identity, so a session that never switches units gets exactly
 * the strings it had.
 */
export function respellInputFields(
  fields: NumericInputs,
  from: UnitSystem,
  to: UnitSystem,
): NumericInputs {
  if (from === to) return fields
  const respellOne = (
    raw: string,
    usable: (value: number) => boolean,
    fromDisplay: (v: number, u: UnitSystem) => number,
    toDisplay: (v: number, u: UnitSystem) => number,
  ): string => {
    const typed = toNumber(raw)
    if (typed === null) return raw
    const native = fromDisplay(typed, from)
    if (!usable(native)) return raw
    return fmt(toDisplay(native, to), 1)
  }
  return {
    weightInput: respellOne(fields.weightInput, weightUsable, massKgFrom, massKgTo),
    lcgInput: fields.lcgInput,
    kgInput: respellOne(fields.kgInput, kgUsable, lengthMmFrom, lengthMmTo),
  }
}

/**
 * The single validation point for the three inputs. Everything that needs to
 * know whether a solve is currently legitimate goes through it — the render,
 * the disabled condition, the persist effect and the click handler — so the
 * button's state and the run cannot disagree about what is valid. Each field
 * is judged on its own, so a cleared weight neither blanks the KG nor hides
 * the warning about it.
 *
 * The field may be TYPED in either unit system: the number the user typed is
 * converted into the module's own (kg / mm) BEFORE the shared predicate
 * judges it, so the bounds stay in kilograms and there is still exactly one
 * gate. Only the parse moves — which is what lets an imperial session be
 * nothing but a different spelling of the same solve, and why the default
 * `'metric'` keeps every metric assertion valid with no edit at all.
 */
export function parseInputs(fields: NumericInputs, units: UnitSystem = 'metric'): ParsedInputs {
  const typed = (raw: string, fromDisplay: (v: number, u: UnitSystem) => number): number | null => {
    const value = toNumber(raw)
    return value === null ? null : fromDisplay(value, units)
  }
  // The bands, converted and spelled by the one function both gates read, so
  // a slot's out-of-range message and the form's cannot quote two ranges.
  const clauses = rangeClauses(units)
  const weight = judgeField(
    typed(fields.weightInput, massKgFrom),
    weightUsable,
    'Target weight: enter a number.',
    clauses.weight,
  )
  const lcg = parseField(fields.lcgInput, lcgUsable, 'LCG: enter a number.', clauses.lcg)
  const kg = judgeField(
    typed(fields.kgInput, lengthMmFrom),
    kgUsable,
    'KG: enter a number.',
    clauses.kg,
  )
  return {
    weightKg: weight.value,
    lcgPercent: lcg.value,
    kgMm: kg.value,
    weightError: weight.error,
    lcgError: lcg.error,
    kgError: kg.error,
    inputError: weight.error ?? lcg.error ?? kg.error ?? null,
  }
}

/**
 * Read the persisted inputs once, at mount. Anything untrustworthy — no
 * localStorage at all (or one that throws on access), malformed JSON, a value
 * out of today's range — falls back per field, and a throw falls back entirely.
 * A stored value the current rules reject is not better than the default, and
 * a note written into the browser's storage must never stop the app from
 * booting.
 *
 * The storage stays in kg/mm exactly as it always was: what is re-spelled is
 * the three FIELD STRINGS, so an imperial session reads the very same stored
 * numbers as pounds and inches. The per-field fallbacks are passed in rather
 * than written here — the settings' default conditions are the values a first
 * run (and an empty Compare slot) starts from, and a second copy of them in
 * this module would be free to drift from the one the settings tab edits.
 */
export function readStoredInputs(
  read: StorageReader,
  defaults: Partial<DefaultConditions> = {},
  units: UnitSystem = 'metric',
): InputFields {
  let stored: Record<string, unknown> = {}
  try {
    const raw = read(INPUTS_STORAGE_KEY)
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed === 'object' && parsed !== null) {
        stored = parsed as Record<string, unknown>
      }
    }
  } catch {
    // Private mode, a disabled storage API, hand-edited JSON: keep the
    // defaults below instead of failing the boot.
  }
  const numIn = (key: string, usable: (value: number) => boolean, fallback: number): number => {
    const value = stored[key]
    return typeof value === 'number' && Number.isFinite(value) && usable(value) ? value : fallback
  }
  const weightKg = numIn('weightKg', weightUsable, defaults.weightKg ?? 75)
  const lcgPercent = numIn('lcgPercent', lcgUsable, defaults.lcgPctLwl ?? 52)
  const kgMm = numIn('kgMm', kgUsable, defaults.kgMm ?? DEFAULT_KG_MM)
  const heelDeg = numIn('heelDeg', heelUsable, 0)
  return {
    // The display of the restored number, in the session's own unit and with
    // the readout's own rounding — which for metric is the number itself.
    weightInput: fmt(massKgTo(weightKg, units), 1),
    lcgInput: fmt(lcgPercent, 1),
    kgInput: fmt(lengthMmTo(kgMm, units), 1),
    heelDeg,
    // A non-zero heel only exists because the toggle was on when it was
    // saved. Restoring it in the off state would silently not apply it.
    showHeelInput: heelDeg !== 0,
  }
}

/**
 * The record to persist, or null when there is nothing honest to write: an
 * incomplete form keeps the last good set rather than writing the empty one.
 *
 * The APPLIED heel is the value stored, not the slider's leftover — with the
 * toggle off the fixed heel is 0 whatever the slider still reads, and storing
 * the slider value would resurrect a heel the user switched off on the next
 * reload.
 */
export function encodeStoredInputs(fields: PersistableInputs): string | null {
  if (fields.weightKg === null || fields.lcgPercent === null || fields.kgMm === null) return null
  return JSON.stringify({
    weightKg: fields.weightKg,
    lcgPercent: fields.lcgPercent,
    kgMm: fields.kgMm,
    heelDeg: fields.showHeelInput ? fields.heelDeg : 0,
  })
}

/**
 * The scale notice wording, one line per band of `scaleAdviceFor`.
 *
 * Deliberately reports the extent in the file's own units rather than naming a
 * unit the app cannot know: an inch-authored hull (120 units) is caught by the
 * same rule as a metres-authored one, and printing "120.00 m" would state a
 * false magnitude. Two of the three bands therefore do NOT convert — the
 * first two say so in their own words, and respelling their "2.34" into
 * inches would read as a length the file may not even be in.
 *
 * Only the last band converts, and it is the one case where the number IS
 * known to be millimetres: the mesh passed the 10 m check in mm, so the app
 * has already concluded the STL is mm, and a session reading inches is entitled
 * to see "472.4 in" rather than a millimetre figure it asked not to be shown.
 */
export function scaleNotice(
  advice: ScaleAdvice,
  maxDim: number,
  units: UnitSystem = 'metric',
): string {
  if (advice.kind === 'metres') {
    return (
      `Largest axis ${fmt(maxDim, 2)} in the file's own units — a kayak is thousands of mm ` +
      'long, so this is probably a metres file: lengths would read 1000× too small and ' +
      'volumes 10⁹× too small.'
    )
  }
  if (advice.kind === 'small') {
    return (
      `Largest axis ${fmt(maxDim)} in the file's own units — too short for a kayak in mm, ` +
      `and too long to be metres. If the STL is in cm or inches its lengths read 10× / ${MM_PER_INCH}× ` +
      'too small; rescale the mesh to mm.'
    )
  }
  return (
    `Largest axis ${lengthMm(maxDim, units)} — larger than 10 m. Check the STL's units; the app ` +
    'assumes mm.'
  )
}
