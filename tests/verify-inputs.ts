// The pure input surface that used to live inside App.tsx.
//
// Why this suite exists: `toNumber`, `parseInputs`, `defaultInputFields`,
// `scaleNotice` and the four range predicates were module-private functions of
// the component, and nothing in `tests/` ever imported that module — so the
// whole layer between a keystroke and a solve ran with ZERO assertions. That is
// the same defect class this repo has already paid for twice: Task 6 shipped
// three user-facing gates with no assertions at all, and Task 9's cross-review
// BLOCKER was a JSX safety condition no test could reach. The app's own lesson
// — a UI condition that makes a claim must live in a pure module with a suite
// behind it — is what is being applied to the input path here.
//
// Two defects from this repo's own history are pinned here, both able to return
// silently:
//
//  1. `Number('')` IS 0. Before `4b6ba2a` the three settings were numeric state
//     setters, so clearing a field "solved" a 0 kg kayak and returned a number.
//     `toNumber` is the one place that decides what counts as a number, and it
//     must never hand back 0 for an empty or blank string.
//
//  2. THE RANGES AND THE DEFAULTS SHARE ONE GATE. `parseInputs` and the
//     settings bag's own validation judge every value with the same `*Usable`
//     predicate, so a value the form rejects can never be one a launch starts
//     from — that sharing is what stops a bad stored default booting the app
//     with Calculate permanently disabled. The bag's half of that gate lives in
//     `verify-settings.ts`; this suite drives the form's half.
//
// The conditions are NOT persisted any more, and the suite pins the shape that
// replaced it: the Settings bag is the one durable store, and
// `defaultInputFields` (§5) is what every launch — and each empty Compare slot —
// starts from. The KG defect this replaced is the point of the section: a
// stored `kgMm: 300` used to outrank a saved default of 280 forever, so the
// form now keeps what the user types in React state and writes it nowhere.
// Heel goes the same way (§6): it is not a default condition, so every launch
// starts at 0 with the toggle off rather than resurrecting one nobody asked
// for.
//
// §5 also pins `seedInputFields`, the speller the three seed surfaces share:
// a default that ROUNDS across a band edge must not boot the app with
// Calculate disabled, which is a second, quieter way for the same defect to
// return once the strings are spelled in inches.
//
// Task 5 adds the units seam, and with it two rules that can fail silently. The
// PARSE EDGE (§9) converts the typed number into kg/mm BEFORE the shared
// predicate judges it, so an imperial form is judged by the same one gate —
// a second set of bounds would be a second gate free to drift. The RE-SPELL
// (§10) is the only place a typed value changes unit, and it may only touch a
// COMPLETE, VALID field: rewriting a partial string while someone types
// destroys the input to preserve a value that is not there yet. And §11 pins
// the rule Task 7's out-of-date flag rests on — `SlotInputs` carries no units,
// so a units switch re-spells the STRINGS and never the conditions.
//
// What this suite does NOT cover, and says so rather than pretending: the JSX.
// The banners, the disabled Calculate button, the toggle wiring, the per-field
// error placement and the slider are React inside `App.tsx`; they stay covered
// by typecheck, `biome check` and a read-through, exactly as the mount/update
// split is handled in `verify-viewer-scene.ts`.
//
// Run: npm.cmd exec -- tsx tests/verify-inputs.ts

import {
  columnIsStale,
  conditionsDiffer,
  type SlotInputs,
  sameSlotInputs,
} from '../src/lib/compare.js'
import type { ScaleAdvice } from '../src/lib/geometry.js'
import {
  defaultInputFields,
  HEEL_MAX,
  HEEL_MIN,
  heelUsable,
  type InputFields,
  KG_MAX,
  KG_MIN,
  kgUsable,
  LCG_MAX,
  LCG_MIN,
  lcgUsable,
  type NumericInputs,
  parseInputs,
  respellInputFields,
  scaleNotice,
  seedInputFields,
  toNumber,
  WEIGHT_MAX,
  WEIGHT_MIN,
  weightUsable,
} from '../src/lib/inputs.js'
import { KG_PER_POUND, MM_PER_INCH } from '../src/lib/units.js'

let checks = 0
let fails = 0
function check(ok: boolean, label: string, detail = ''): void {
  checks++
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    fails++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

// The storage helpers this suite used to carry are gone with the persist path:
// nothing in the input layer reads or writes storage any more, so there is no
// payload to fake and no hostile-read case to survive — the bag's own read is
// the storage-facing one now, and `verify-settings.ts` pins its fallbacks.

// --- 1. toNumber: '' is not a number, and it is certainly not 0 ------------

console.log('=== 1. toNumber — the empty-string bug ===')
check(toNumber('') === null, 'an empty string is not a number')
check(toNumber('   ') === null, 'whitespace is not a number', JSON.stringify(toNumber('   ')))
check(toNumber('\t\n') === null, 'a blank line is not a number')
check(toNumber('abc') === null, 'text is not a number')
check(toNumber('NaN') === null, 'NaN is not a number')
check(toNumber('Infinity') === null, 'Infinity is not a number')
check(toNumber('-Infinity') === null, '-Infinity is not a number')
check(
  toNumber('0') === 0,
  'an explicit 0 IS a number — the fix must not make 0 unenterable',
  String(toNumber('0')),
)
check(toNumber(' 75 ') === 75, 'surrounding whitespace is trimmed', String(toNumber(' 75 ')))
check(toNumber('52.5') === 52.5, 'decimals parse')
check(toNumber('1e3') === 1000, 'exponential form parses')

// --- 2. parseInputs: each field stands alone ------------------------------

console.log('\n=== 2. parseInputs — per-field independence ===')
const good = parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '280' })
check(good.weightKg === 75, 'the default weight parses')
check(good.lcgPercent === 52, 'the default LCG parses')
check(good.kgMm === 280, 'the default KG parses')
check(good.inputError === null, 'a valid form has no error')
check(
  good.weightError === null && good.lcgError === null && good.kgError === null,
  'no field error either',
)

const clearedWeight = parseInputs({ weightInput: '', lcgInput: '52', kgInput: '280' })
check(clearedWeight.weightKg === null, 'a cleared weight is null, not 0')
check(clearedWeight.lcgPercent === 52, 'a cleared weight does not blank the LCG')
check(clearedWeight.kgMm === 280, 'a cleared weight does not blank the KG')
check(
  clearedWeight.weightError === 'Target weight: enter a number.',
  'the cleared weight names itself',
  String(clearedWeight.weightError),
)
check(
  clearedWeight.inputError === clearedWeight.weightError,
  'the form-level error is the weight one',
)

const blankKg = parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '   ' })
check(blankKg.kgMm === null, 'a blank KG is null, not the keel')
check(blankKg.weightKg === 75, 'a blank KG leaves the weight alone')
check(
  blankKg.kgError === 'KG: enter a number.',
  'the blank KG names itself',
  String(blankKg.kgError),
)

// --- 3. parseInputs: the bounds, closed or open on purpose ----------------

console.log('\n=== 3. parseInputs — the ranges ===')
const weight = (v: number) =>
  parseInputs({ weightInput: String(v), lcgInput: '52', kgInput: '280' })
check(weight(WEIGHT_MIN).weightKg === WEIGHT_MIN, `${WEIGHT_MIN} kg is the closed lower bound`)
check(weight(WEIGHT_MAX).weightKg === WEIGHT_MAX, `${WEIGHT_MAX} kg is the closed upper bound`)
check(
  weight(WEIGHT_MIN - 0.5).weightError === `Target weight must be ${WEIGHT_MIN}–${WEIGHT_MAX} kg.`,
  'under the lower bound carries the band',
)
check(
  weight(WEIGHT_MAX + 0.5).weightError === `Target weight must be ${WEIGHT_MIN}–${WEIGHT_MAX} kg.`,
  'over the upper bound carries the band',
)
check(weight(0).weightKg === null, '0 kg is rejected, not accepted as a number')
check(weight(0).weightError !== null, '0 kg carries a reason')

const lcg = (v: number) => parseInputs({ weightInput: '75', lcgInput: String(v), kgInput: '280' })
check(lcg(LCG_MIN).lcgPercent === LCG_MIN, `${LCG_MIN} % is the closed lower bound`)
check(lcg(LCG_MAX).lcgPercent === LCG_MAX, `${LCG_MAX} % is the closed upper bound`)
check(
  lcg(-1).lcgError === `LCG must be ${LCG_MIN}–${LCG_MAX} %.`,
  'a negative LCG carries the band',
)
check(
  lcg(120).lcgError === `LCG must be ${LCG_MIN}–${LCG_MAX} %.`,
  'an over-100 LCG carries the band',
)

const kg = (v: number) => parseInputs({ weightInput: '75', lcgInput: '52', kgInput: String(v) })
check(kg(KG_MAX).kgMm === KG_MAX, `${KG_MAX} mm is the closed upper bound`)
check(
  kg(KG_MAX + 1).kgError === `KG must be above ${KG_MIN} mm and at most ${KG_MAX} mm.`,
  'over the upper bound carries the band',
)
check(
  kg(KG_MIN).kgMm === null,
  '0 mm KG is excluded — that is the C of G in the keel',
  String(kg(KG_MIN).kgMm),
)
check(
  kg(KG_MIN).kgError === `KG must be above ${KG_MIN} mm and at most ${KG_MAX} mm.`,
  'the excluded 0 mm KG carries the band',
)

// --- 4. parseInputs: the first failure wins, in weight → LCG → KG order ----

console.log('\n=== 4. parseInputs — the reported error is the first one ===')
const weightFirst = parseInputs({ weightInput: '', lcgInput: '', kgInput: '0' })
check(
  weightFirst.inputError === 'Target weight: enter a number.',
  'weight is reported first when it is the one that is wrong',
  String(weightFirst.inputError),
)
check(weightFirst.lcgError !== null, 'the LCG still reports its own error underneath')

const lcgFirst = parseInputs({ weightInput: '75', lcgInput: '', kgInput: '0' })
check(lcgFirst.inputError === 'LCG: enter a number.', 'LCG is reported first when weight is fine')
check(lcgFirst.kgError !== null, 'the KG still reports its own error underneath')

// The third leg, without which the `?? kg.error` term could be deleted from
// parseInputs and this suite would stay green.
const kgFirst = parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '' })
check(
  kgFirst.inputError === 'KG: enter a number.',
  'the KG is the reported one when weight and LCG are fine',
  String(kgFirst.inputError),
)
const kgRangeFirst = parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '2000' })
check(
  kgRangeFirst.inputError === `KG must be above ${KG_MIN} mm and at most ${KG_MAX} mm.`,
  'the KG range error is the reported one too',
  String(kgRangeFirst.inputError),
)
check(kgRangeFirst.kgMm === null, 'that KG is not a usable number', String(kgRangeFirst.kgMm))

// --- 5. defaultInputFields: every launch starts from the defaults ----------

console.log('\n=== 5. defaultInputFields — every launch starts from the defaults ===')
// The KG defect this replaced, pinned: the launch seed is the default the user
// saved in Settings, spelled as the strings the form parses — never a leftover
// from an earlier session, because there is nothing left to restore.
const seeded: InputFields = defaultInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 280 }, 'metric')
check(seeded.weightInput === '75', 'a launch seeds the default weight')
check(seeded.lcgInput === '52', 'a launch seeds the default LCG')
check(seeded.kgInput === '280', 'a launch seeds the saved default KG', seeded.kgInput)
check(seeded.heelDeg === 0, 'a launch starts upright')
check(seeded.showHeelInput === false, 'with the fixed-heel toggle off')

// A caller's own conditions seed the same way: this is the exact call the app
// makes with the bag's contents, and what an empty Compare slot is built from.
const custom = defaultInputFields({ weightKg: 85, lcgPctLwl: 48.5, kgMm: 300 }, 'metric')
check(custom.weightInput === '85', 'a saved default seeds its own weight', custom.weightInput)
check(custom.lcgInput === '48.5', 'a saved default seeds its own LCG', custom.lcgInput)
check(custom.kgInput === '300', 'a saved default seeds its own KG', custom.kgInput)

const noDefaults = defaultInputFields({}, 'metric')
check(noDefaults.weightInput === '75', 'an empty defaults record falls back to 75 kg')
check(noDefaults.lcgInput === '52', 'an empty defaults record falls back to 52 %')
check(noDefaults.kgInput === '280', 'an empty defaults record falls back to 280 mm')

// Partial records degrade PER FIELD, so one absent default cannot blank the
// form the way a missing storage entry once could.
const partial = defaultInputFields({ weightKg: 60 }, 'metric')
check(partial.weightInput === '60', 'a partial defaults record keeps the field it has')
check(partial.lcgInput === '52', 'and falls back per field on the one it has not')
check(partial.kgInput === '280', 'including the KG')

// The strings it emits are ones the form itself accepts, at every gate edge: a
// launch may never boot with Calculate disabled.
check(
  parseInputs(noDefaults).inputError === null,
  'the fallback seed parses clean',
  String(parseInputs(noDefaults).inputError),
)
const edgeSeed = defaultInputFields(
  { weightKg: WEIGHT_MIN, lcgPctLwl: LCG_MIN, kgMm: KG_MAX },
  'metric',
)
check(
  parseInputs(edgeSeed).inputError === null,
  'a default sitting on every gate edge still parses clean',
  String(parseInputs(edgeSeed).inputError),
)

// The same edge IN IMPERIAL, which is where a naive speller breaks: 1000 mm is
// 39.3701 in, whose one-decimal spelling "39.4" re-parses to 1000.76 mm — over
// the closed upper bound — so a seed that rounded and trusted it would open the
// field on a number the form refuses, with Calculate disabled and no indication
// why. The guard steps one display increment inward instead.
const imperialEdge = defaultInputFields(
  { weightKg: WEIGHT_MAX, lcgPctLwl: LCG_MAX, kgMm: KG_MAX },
  'imperial',
)
const edgeImperialParsed = parseInputs(imperialEdge, 'imperial')
check(
  edgeImperialParsed.inputError === null,
  'a default on every gate edge parses clean in imperial too',
  String(edgeImperialParsed.inputError),
)
check(
  edgeImperialParsed.kgMm !== null && edgeImperialParsed.kgMm <= KG_MAX,
  'and its KG lands at or under the ceiling, not above it',
  String(edgeImperialParsed.kgMm),
)
check(
  imperialEdge.kgInput === '39.3',
  'the imperial KG steps DOWN one display increment from the rounded "39.4"',
  imperialEdge.kgInput,
)

// The floor crosses the same way: a KG of 0.5 mm is a usable metric default but
// SPELLS "0" in inches, and "0" is not merely out of range — a KG at the keel
// is refused outright. The seed must open on a number the gate accepts.
const nearFloor = defaultInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 0.5 }, 'imperial')
check(
  parseInputs(nearFloor, 'imperial').inputError === null,
  'a default that rounds to "0" in inches still parses clean',
  String(parseInputs(nearFloor, 'imperial').inputError),
)
check(
  nearFloor.kgInput === '0.1',
  'it steps UP to the first enterable inch value',
  nearFloor.kgInput,
)
check(
  defaultInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 0.5 }, 'metric').kgInput === '0.5',
  'and in metric the intended spelling is kept — no stepping at all',
)

// A non-finite default degrades per field on the frozen spec's own fallbacks
// rather than seeding "NaN" (which `toNumber` refuses, booting the app dead on
// a value nobody typed). The settings bag validates its stored defaults with
// these same predicates, so this is the belt behind the belt.
const hostile = defaultInputFields(
  { weightKg: Number.NaN, lcgPctLwl: Number.POSITIVE_INFINITY, kgMm: Number.NaN },
  'metric',
)
check(hostile.weightInput === '75', 'a NaN weight falls back to 75 kg', hostile.weightInput)
check(hostile.lcgInput === '52', 'an infinite LCG falls back to 52 %', hostile.lcgInput)
check(hostile.kgInput === '280', 'a NaN KG falls back to 280 mm', hostile.kgInput)
check(
  parseInputs(hostile).inputError === null,
  'and the degraded seed still boots a usable form',
  String(parseInputs(hostile).inputError),
)

// LCG keeps its EXACT spelling. It is the one condition `compare.ts` compares
// without a tolerance (`sameSlotInputs`, `conditionsDiffer`), so the shared
// speller's one-decimal readout rounding must not touch it: a rounded "52.3"
// over a saved 52.25 would solve at 52.3 and read as CHANGED conditions against
// its own record. Pinned on a two-decimal default in both unit systems —
// a percentage has no unit to convert, so the string is either system's.
const twoDecimal = { weightKg: 75, lcgPctLwl: 52.25, kgMm: 280 }
check(
  defaultInputFields(twoDecimal, 'metric').lcgInput === '52.25',
  'a two-decimal LCG keeps its exact spelling in metric',
  defaultInputFields(twoDecimal, 'metric').lcgInput,
)
check(
  defaultInputFields(twoDecimal, 'imperial').lcgInput === '52.25',
  'and in imperial, where a percentage converts by the identity',
  defaultInputFields(twoDecimal, 'imperial').lcgInput,
)
check(
  parseInputs(defaultInputFields(twoDecimal, 'metric'), 'metric').lcgPercent === 52.25,
  'so a seeded LCG re-parses to the exact value, not the display digit',
  String(parseInputs(defaultInputFields(twoDecimal, 'metric'), 'metric').lcgPercent),
)

// The speller's bounded walk covers a few DISPLAY steps, nowhere near the
// thousands of mm between an out-of-band value and the band, so exhausting it
// returns the value's own natural spelling: untested, but parseable and honest.
// Pinned in imperial, where the step is 2.54 mm: a KG of 5000 mm spells "196.9",
// reads back as 5000.06 mm and the form's range error sits beneath it — the
// opposite of the silent dead boot the empty-string/NaN paths would give. The
// settings bag validates its defaults with the same predicate, so this is the
// belt behind the belt.
const overBand = seedInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 5000 }, 'imperial')
check(overBand.kgInput === '196.9', 'an out-of-band KG spells its own number', overBand.kgInput)
check(
  toNumber(overBand.kgInput) !== null,
  'which the field can still read back',
  String(toNumber(overBand.kgInput)),
)
check(
  parseInputs(overBand, 'imperial').inputError !== null,
  'and the form reports the range error instead of booting silently dead',
  String(parseInputs(overBand, 'imperial').inputError),
)

// The speller the three seed surfaces share, driven directly: the Settings
// page's default fields and a Compare slot's conditions are the same numbers
// the home tab seeds from, so they must spell identically — including a slot
// object, which carries heel and water members the speller simply does not read.
const direct = seedInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 280 })
check(direct.weightInput === seeded.weightInput, 'seedInputFields spells the home seed identically')
check(direct.kgInput === seeded.kgInput, 'KG included', direct.kgInput)
const slotShaped: SlotInputs = {
  weightKg: WEIGHT_MAX,
  lcgPctLwl: 48.5,
  kgMm: KG_MAX,
  heelDeg: 10,
  water: 'salt',
}
const slotSpelled = seedInputFields(slotShaped, 'imperial')
check(
  slotSpelled.weightInput === '440.9' &&
    slotSpelled.lcgInput === '48.5' &&
    slotSpelled.kgInput === '39.3',
  'a slot on every gate edge spells usable strings in imperial',
  `${slotSpelled.weightInput}/${slotSpelled.lcgInput}/${slotSpelled.kgInput}`,
)
check(
  parseInputs(slotSpelled, 'imperial').inputError === null,
  'so an empty slot seeded on a band edge opens valid',
  String(parseInputs(slotSpelled, 'imperial').inputError),
)

// --- 6. heel: no launch inherits a heel ------------------------------------

console.log('\n=== 6. heel — every launch starts upright ===')
// Heel is an APPLIED condition, not a default one. It used to be restored from
// storage, which resurrected a heel from a session nobody asked for; now every
// launch starts at 0 with the toggle off whatever the last session did.
check(defaultInputFields({}, 'metric').heelDeg === 0, 'a launch starts at 0 heel')
check(defaultInputFields({}, 'metric').showHeelInput === false, 'with the fixed-heel toggle off')
check(
  defaultInputFields({ weightKg: 85, lcgPctLwl: 48.5, kgMm: 300 }, 'metric').showHeelInput ===
    false,
  'and custom defaults do not bring a heel with them',
)
// Real symmetry, not "|HEEL_MIN| happens to sit inside the band": the band is
// symmetric about 0 only if HEEL_MIN === -HEEL_MAX.
check(HEEL_MIN === -HEEL_MAX, 'the heel bounds are symmetric about 0', `${HEEL_MIN}..${HEEL_MAX}`)

// --- 7. scaleNotice: the wording, and what it refuses to claim -------------

console.log('\n=== 7. scaleNotice — the scale banners ===')
const metres: ScaleAdvice = { kind: 'metres', factor: 1000 }
const smallAdvice: ScaleAdvice = { kind: 'small' }
const largeAdvice: ScaleAdvice = { kind: 'large' }

const metresNotice = scaleNotice(metres, 2.34)
check(
  metresNotice.startsWith('Largest axis 2.34 in the file'),
  'the metres notice reports the extent at two digits',
  metresNotice,
)
check(
  metresNotice.includes("in the file's own units"),
  'the metres notice names no unit the app cannot know',
  metresNotice,
)
check(metresNotice.includes('1000×'), 'the metres notice states the length factor', metresNotice)
check(
  !metresNotice.includes('2.34 mm'),
  'and never labels the file\'s own extent "mm"',
  metresNotice,
)

const smallNotice = scaleNotice(smallAdvice, 540)
check(smallNotice.includes('540'), 'the small notice reports the extent', smallNotice)
check(
  smallNotice.includes('10× / 25.4×'),
  'the small notice names both possible factors',
  smallNotice,
)
check(smallNotice.includes('rescale the mesh to mm'), 'the small notice says what to do')

const largeNotice = scaleNotice(largeAdvice, 12000)
check(largeNotice.includes('12,000 mm'), 'the large notice reports mm with grouping', largeNotice)
check(largeNotice.includes('larger than 10 m'), 'the large notice states the band', largeNotice)

// Why the metres band is the only one formatted to two digits:
// `maximumFractionDigits` pads nothing, so 2.34 reads as '2.34' at two digits
// and '2.3' at the one the other bands use. That is a property of
// `src/lib/format.ts` rather than of the input layer, so it is recorded here as
// a comment and not asserted: what this suite checks is the observable
// consequence above — the metres notice starts 'Largest axis 2.34', and every
// other band reports the extent at one digit.

// --- 8. the shared gates: form and defaults cannot drift apart again --------

console.log('\n=== 8. the shared range predicates ===')
// The frozen bands as literals. Every other bound assertion in this suite is
// written against the same constants the implementation imports, so without
// this one the band could move (20 → 25 kg, 1000 → 1200 mm) and all of them
// would stay green.
check(
  WEIGHT_MIN === 20 &&
    WEIGHT_MAX === 200 &&
    LCG_MIN === 0 &&
    LCG_MAX === 100 &&
    KG_MIN === 0 &&
    KG_MAX === 1000 &&
    HEEL_MIN === -30 &&
    HEEL_MAX === 30,
  'the input bounds are the frozen ones',
)
check(
  weightUsable(75) && !weightUsable(WEIGHT_MIN - 0.01) && !weightUsable(WEIGHT_MAX + 0.01),
  'weightUsable is the band, closed at both ends',
)
check(
  lcgUsable(52) && lcgUsable(LCG_MIN) && lcgUsable(LCG_MAX) && !lcgUsable(LCG_MIN - 0.01),
  'lcgUsable is the band, closed at both ends',
)
check(
  kgUsable(280) &&
    kgUsable(KG_MAX) &&
    !kgUsable(KG_MIN) &&
    !kgUsable(KG_MIN - 1) &&
    !kgUsable(KG_MAX + 1),
  'kgUsable excludes 0 — the keel it would mean',
)
check(
  heelUsable(0) &&
    heelUsable(HEEL_MAX) &&
    heelUsable(HEEL_MIN) &&
    !heelUsable(HEEL_MIN - 1) &&
    !heelUsable(HEEL_MAX + 1),
  'heelUsable is the slider range, closed at both ends',
)

// The exact defect that cost Task 7 a review pass, restated for today's shape:
// the value the FORM rejects is the value a defaults record may not offer,
// because the settings bag judges its stored values with these very predicates
// before they reach `defaultInputFields`. The bag's half of that gate is
// asserted in `verify-settings.ts`; the form's half stands here alone.
const badForm = parseInputs({ weightInput: '0', lcgInput: '-1', kgInput: '0' })
check(badForm.weightKg === null, '0 kg is rejected by the form gate')
check(badForm.lcgPercent === null, '-1 % is rejected by the form gate')
check(badForm.kgMm === null, '0 mm KG is rejected by the form gate')

// And what a launch does hand the form from a clean set of defaults is a set of
// strings the form accepts, back to the same numbers: the sharing is what keeps
// every launch bootable.
const cleaned = parseInputs(
  defaultInputFields({ weightKg: 75, lcgPctLwl: 52, kgMm: 280 }, 'metric'),
)
check(
  cleaned.inputError === null &&
    cleaned.weightKg === 75 &&
    cleaned.lcgPercent === 52 &&
    cleaned.kgMm === 280,
  'the launch seed parses back to the same numbers',
  `${cleaned.weightKg}/${cleaned.lcgPercent}/${cleaned.kgMm}`,
)

// --- 9. parseInputs in imperial: one gate, a different spelling -------------

console.log('\n=== 9. parseInputs in imperial — the parse edge ===')
// Verified numbers, re-derived from the named factors so this suite and the
// constants cannot drift apart: 1 lb is 0.45359237 kg and 1 in is 25.4 mm.
const imperialForm = parseInputs({ weightInput: '165', lcgInput: '52', kgInput: '11' }, 'imperial')
check(
  imperialForm.weightKg !== null && Math.abs(imperialForm.weightKg - 165 * KG_PER_POUND) < 1e-9,
  '165 lb parses to 74.8427 kg',
  String(imperialForm.weightKg),
)
check(
  imperialForm.kgMm !== null && Math.abs(imperialForm.kgMm - 11 * MM_PER_INCH) < 1e-9,
  '11 in parses to 279.4 mm',
  String(imperialForm.kgMm),
)
check(
  imperialForm.lcgPercent === 52,
  'LCG is a percentage in both systems',
  String(imperialForm.lcgPercent),
)
check(
  imperialForm.inputError === null,
  'a valid imperial form carries no error',
  String(imperialForm.inputError),
)

// 40 lb is under the shared 20 kg gate (40 lb is 18.14 kg): the band is QUOTED
// in pounds, the BOUND is still the one gate in kilograms.
const underWeight = parseInputs({ weightInput: '40', lcgInput: '52', kgInput: '11' }, 'imperial')
check(underWeight.weightKg === null, '40 lb is under the kg gate', String(underWeight.weightKg))
check(
  underWeight.weightError === 'Target weight must be 44–441 lb.',
  'and the message quotes the band in pounds',
  String(underWeight.weightError),
)
check(
  parseInputs({ weightInput: '500', lcgInput: '52', kgInput: '11' }, 'imperial').weightError ===
    'Target weight must be 44–441 lb.',
  'over the imperial band carries the same clause',
)
check(
  parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '40' }, 'imperial').kgError ===
    'KG must be above 0 in and at most 39.4 in.',
  'the imperial KG band converts from the constants',
  String(parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '40' }, 'imperial').kgError),
)

// The quote rounds to WHOLE pounds while the gate stays kg, so the widest pound
// the band names (44) is itself 19.96 kg and is refused. Pinned so the
// rounding is a stated consequence of `digits = 0` rather than an accident.
check(
  parseInputs({ weightInput: '44', lcgInput: '52', kgInput: '11' }, 'imperial').weightKg === null,
  '44 lb is refused — the whole-pound quote rounds inward',
)

// And the metric spelling is byte-identical: `boundText` keeps `String(native)`
// for metric because `fmt`'s thousands grouping would turn 1000 into "1,000".
check(
  parseInputs({ weightInput: '500', lcgInput: '52', kgInput: '280' }).weightError ===
    'Target weight must be 20–200 kg.',
  'the metric weight band is unchanged',
)
check(
  parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '2000' }).kgError ===
    'KG must be above 0 mm and at most 1000 mm.',
  'the metric KG band is unchanged',
  String(parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '2000' }).kgError),
)
check(
  parseInputs({ weightInput: '75', lcgInput: '52', kgInput: '40' }).kgMm === 40,
  'and 40 mm is a usable metric KG, which the imperial band would not be',
)

// --- 10. respellInputFields: the only place a typed value changes unit ------

console.log('\n=== 10. respellInputFields — one field at a time, or not at all ===')
const metricForm: NumericInputs = { weightInput: '75', lcgInput: '52', kgInput: '280' }
check(
  respellInputFields(metricForm, 'metric', 'metric') === metricForm,
  'metric → metric is the identity, object and all',
)
const asImperial = respellInputFields(metricForm, 'metric', 'imperial')
check(asImperial.weightInput === '165.3', '75 kg re-spells as 165.3 lb', asImperial.weightInput)
check(asImperial.kgInput === '11', '280 mm re-spells as 11 in', asImperial.kgInput)
check(
  asImperial.lcgInput === '52',
  'LCG is a percentage and is returned untouched',
  asImperial.lcgInput,
)
check(
  metricForm.weightInput === '75',
  "the caller's strings are not written in place",
  metricForm.weightInput,
)

const backToMetric = respellInputFields(asImperial, 'imperial', 'metric')
check(backToMetric.weightInput === '75', '165.3 lb returns to 75 kg', backToMetric.weightInput)
check(
  backToMetric.kgInput === '279.4',
  '11 in returns to 279.4 mm — lossy by the display rounding, by design',
  backToMetric.kgInput,
)
// The bound on that loss: half of one display step, so the drift a re-spell can
// leave is a rounding and never a compounding error.
const roundTripped = parseInputs(backToMetric)
check(
  roundTripped.weightKg !== null && Math.abs(roundTripped.weightKg - 75) < 0.5 * KG_PER_POUND,
  'the weight round trip stays within half a pound',
  String(roundTripped.weightKg),
)
check(
  roundTripped.kgMm !== null && Math.abs(roundTripped.kgMm - 280) < 0.05 * MM_PER_INCH,
  'the KG round trip stays within 0.05 in',
  String(roundTripped.kgMm),
)

// Anything that is not a complete, valid field passes through BYTE IDENTICAL,
// in both directions, and the three fields are judged independently so one bad
// field never blocks the other two.
check(
  respellInputFields({ weightInput: '7', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .weightInput === '7',
  'a partial field is never rewritten mid-typing ("7")',
)
check(
  respellInputFields({ weightInput: 'abc', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .weightInput === 'abc',
  'an unparseable field passes through byte identical ("abc")',
)
check(
  respellInputFields({ weightInput: '', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .weightInput === '',
  'an empty field passes through byte identical',
)
check(
  respellInputFields({ weightInput: '0', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .weightInput === '0',
  'a weight the gate refuses is not re-spelled (0 kg)',
)
check(
  respellInputFields({ weightInput: '75', lcgInput: '52', kgInput: '0' }, 'metric', 'imperial')
    .kgInput === '0',
  'nor is a KG the gate refuses (0 mm)',
)
check(
  respellInputFields({ weightInput: '0', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .kgInput === '11',
  'and the good fields beside a bad one still re-spell',
)
check(
  respellInputFields({ weightInput: '500', lcgInput: '52', kgInput: '280' }, 'metric', 'imperial')
    .weightInput === '500',
  'a 500 kg field is not re-spelled either',
)
check(
  respellInputFields({ weightInput: '75', lcgInput: '52', kgInput: '2000' }, 'metric', 'imperial')
    .kgInput === '2000',
  'nor is a 2000 mm KG',
)
// The grouped spelling, pinned: 39.37 in is 999.998 mm, which ROUNDS to 1000 at
// the display digit — so a re-spell that kept `fmt`'s grouping would put "1,000"
// in a field `toNumber` cannot read, and the form would report "KG: enter a
// number" over a perfectly valid condition. Calculate disabled by a units
// switch, with the number on screen looking perfectly normal.
const roundUpToBand = respellInputFields(
  { weightInput: '75', lcgInput: '52', kgInput: '39.37' },
  'imperial',
  'metric',
)
check(
  roundUpToBand.kgInput === '1000',
  'the re-spelled KG at the band top has no comma',
  roundUpToBand.kgInput,
)
check(
  parseInputs(roundUpToBand).kgMm === 1000,
  'and it still parses to the closed upper bound',
  String(parseInputs(roundUpToBand).kgMm),
)

// The mirror image, and the one that bites a launch: a metric KG of exactly
// 1000 mm re-spelled into inches is 39.3701, which rounds to "39.4" and
// re-parses to 1000.76 mm — over the ceiling. A re-spell that trusted the
// rounding would disable Calculate on a units switch, over a value that was
// perfectly valid one click earlier. So the re-spell steps inward too.
const edgeToImperial = respellInputFields(
  { weightInput: '75', lcgInput: '52', kgInput: '1000' },
  'metric',
  'imperial',
)
check(
  edgeToImperial.kgInput === '39.3',
  'a 1000 mm KG re-spells one display increment below the rounded "39.4"',
  edgeToImperial.kgInput,
)
const edgeToImperialParsed = parseInputs(edgeToImperial, 'imperial')
check(
  edgeToImperialParsed.inputError === null && edgeToImperialParsed.kgMm !== null,
  'and the re-spelled field is still a valid KG',
  `${edgeToImperialParsed.kgMm} ${edgeToImperialParsed.kgError}`,
)
check(
  edgeToImperialParsed.kgMm !== null && Math.abs(edgeToImperialParsed.kgMm - 1000) < MM_PER_INCH,
  'the drift is one display step, never a compounding error',
  String(edgeToImperialParsed.kgMm),
)

// --- 11. a units switch is not a condition change (Task 7's rule) -----------

console.log('\n=== 11. a units switch re-spells the strings, never the conditions ===')
const defaults = { weightKg: 75, lcgPctLwl: 52, kgMm: 280 }
const metricFields = defaultInputFields(defaults, 'metric')
const imperialFields = defaultInputFields(defaults, 'imperial')
check(
  metricFields.weightInput === '75',
  'one stored set reads "75" in a metric session',
  metricFields.weightInput,
)
check(
  imperialFields.weightInput === '165.3',
  'and "165.3" in an imperial one',
  imperialFields.weightInput,
)
check(
  imperialFields.weightInput !== metricFields.weightInput,
  'the STRINGS do move — the re-spell really happened',
)
check(
  parseInputs(imperialFields, 'imperial').inputError === null,
  'the re-spelled form is still valid in the new unit',
  String(parseInputs(imperialFields, 'imperial').inputError),
)

// The Compare tab's split, in miniature: the SLOT owns the numbers (kg/mm, a
// copy of the record's, never re-derived from a string) and the PANEL owns the
// strings (re-spelled on every units change). Both sessions' strings come from
// the SAME stored 75/52/280, so the slot still holds 75/52/280 in both — which
// is why `sameSlotInputs` stays true, `conditionsDiffer` stays empty and the
// table never marks a column "(re-solving)" over what is only a spelling.
const live: SlotInputs = { weightKg: 75, lcgPctLwl: 52, kgMm: 280, heelDeg: 0, water: 'fresh' }
const afterSwitch: SlotInputs = { ...live }
check(
  sameSlotInputs(live, afterSwitch),
  'a units switch leaves the conditions alone',
  `${live.weightKg}/${live.kgMm} → ${afterSwitch.weightKg}/${afterSwitch.kgMm}`,
)
check(
  conditionsDiffer(live, afterSwitch).length === 0,
  'and nothing reads as different conditions',
  conditionsDiffer(live, afterSwitch).join(','),
)
check(
  columnIsStale(live, false, afterSwitch) === false,
  'so no column is flagged stale over a units switch',
)
check(
  !('units' in live),
  'SlotInputs carries no units member — a switch has nothing to write into it',
  Object.keys(live).join(','),
)

// --- 12. defaultInputFields and scaleNotice in imperial ---------------------

console.log('\n=== 12. defaultInputFields and scaleNotice in imperial ===')
const imperialRestore = defaultInputFields(defaults, 'imperial')
check(
  imperialRestore.weightInput === '165.3',
  'a stored 75 kg reads 165.3 lb',
  imperialRestore.weightInput,
)
check(imperialRestore.lcgInput === '52', 'LCG reads as a percentage', imperialRestore.lcgInput)
check(imperialRestore.kgInput === '11', 'a stored 280 mm reads 11 in', imperialRestore.kgInput)
check(
  imperialRestore.heelDeg === 0,
  'the heel is degrees and never converts',
  String(imperialRestore.heelDeg),
)
check(imperialRestore.showHeelInput === false, 'and the toggle state is untouched')

const otherStored = defaultInputFields({ weightKg: 62, lcgPctLwl: 48, kgMm: 300 }, 'imperial')
check(
  otherStored.weightInput === '136.7',
  'a 62 kg default reads 136.7 lb',
  otherStored.weightInput,
)
check(otherStored.kgInput === '11.8', 'a 300 mm default reads 11.8 in', otherStored.kgInput)

const passedDefaults = defaultInputFields({ weightKg: 60, lcgPctLwl: 45, kgMm: 250 }, 'imperial')
check(
  passedDefaults.weightInput === '132.3',
  'the passed-in defaults re-spell too',
  passedDefaults.weightInput,
)
check(passedDefaults.lcgInput === '45', 'the LCG default is a percentage', passedDefaults.lcgInput)
check(passedDefaults.kgInput === '9.8', 'the KG default re-spells', passedDefaults.kgInput)

// Only the third band converts: the file's-own-units bands name no unit the app
// can know, and respelling their number would state a false magnitude.
check(
  scaleNotice(metres, 2.34, 'imperial') === scaleNotice(metres, 2.34),
  'the metres notice is unit-blind in both sessions',
)
check(
  scaleNotice(smallAdvice, 540, 'imperial').includes('540'),
  'nor does the small notice convert',
)
const imperialLarge = scaleNotice(largeAdvice, 12000, 'imperial')
check(
  imperialLarge.includes('472.4 in'),
  'the large notice re-spells its mm as inches',
  imperialLarge,
)
check(imperialLarge.includes('larger than 10 m'), 'and still states the band', imperialLarge)

console.log(fails === 0 ? `\nALL ${checks} CHECKS PASS` : `\n${fails} OF ${checks} CHECK(S) FAILED`)
process.exit(fails === 0 ? 0 : 1)
