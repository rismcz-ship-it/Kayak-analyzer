// The units module: exact factors, display only - every readout and, in
// Task 5, the parse edge.
//
// Why this suite exists: the app is about to spell its numbers in the unit
// system the user picked, and a wrong factor is invisible on screen - a
// draft of "10.7 in" and one of "10.6 in" both look plausible. Nothing in
// `tests/` reached this arithmetic before, so it lands here rather than in
// a browser read-through. Five failure modes are pinned, all of them able to
// return silently:
//
//  1. A FACTOR IS EXACT BY DEFINITION, NOT BY MEASUREMENT. 1 in = 25.4 mm,
//     1 lb = 0.45359237 kg and 1 US gal = 3.785411784 L are international
//     definitions with no more digits behind them, so the familiar short
//     spellings (0.4536, 3.785) are the ones to guard against: they are
//     parts in 10^4 out, and Task 5 puts the same factors under the parse
//     edge, where a drift would silently change the weight a typed field
//     converts to before the solver ever sees it.
//
//  2. THE AREA FIGURE IS THE SQUARE OF THE LENGTH FACTOR, DERIVED AND NOT
//     RE-DECLARED. A second constant (645.16 mm2 per in2) satisfies every
//     string check while being free to drift from the first, so the strict
//     check recomputes the square FROM the exported factor and requires bit
//     equality: the converter has to divide by `MM_PER_INCH * MM_PER_INCH`
//     itself. Volume takes the same treatment against its own factor.
//
//  3. mm4 SECOND MOMENTS AND TONNES-PER-CENTIMETRE IMMERSION KEEP THEIR
//     METRIC LABEL. Neither is a US-customary figure, so writing a converter
//     for one would silently rescale two readouts the user never asked to
//     have converted. The carve-out is a RULE of the module, not a habit at
//     eight call sites: the suite pins the module's whole export surface,
//     so a `moment4` or `tpc` helper cannot be added silently.
//
//  4. THE PARSE EDGE MUST INVERT ITSELF, WITH A STATED BOUND. One rounding
//     each way over factors exact by definition - which is why the bound is
//     `1e-9 * max(1, |x|)` and not the unprovable "exact in double
//     arithmetic". The string pair is held to half a unit of the last
//     printed digit, and the length pair both ways.
//
//  5. METRIC IS THE IDENTITY. The STL, the solver and the published
//     baseline speak millimetres, so the app's own numbers are the
//     reference system: every converter returns its argument unchanged, and
//     every string helper at metric is `fmt` of that argument with its
//     metric suffix.
//
// What this suite does NOT cover, and says so rather than pretending: the
// readouts themselves. Task 5 wires this module into eleven components, but
// which panel shows which figure, at how many digits, stays covered by
// typecheck, `biome check` and a read-through - this suite pins the module's
// arithmetic, not the panels' layout.
//
// Run: npm.cmd exec -- tsx tests/verify-units.ts

import { fmt } from '../src/lib/format.js'
import type { UnitSystem } from '../src/lib/settings.js'
import * as units from '../src/lib/units.js'

const {
  areaMm2,
  areaMm2To,
  areaSpec,
  KG_PER_POUND,
  LENGTH_DISPLAY_STEP_MM,
  lengthMm,
  lengthMmFrom,
  lengthMmTo,
  LITERS_PER_US_GALLON,
  MASS_DISPLAY_STEP_KG,
  massKg,
  massKgFrom,
  massKgTo,
  MM_PER_INCH,
  MM_PER_METRE,
  volumeLiters,
  volumeLitersTo,
} = units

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

console.log('The units module')

// --- 1. the three factors are exact by definition -------------------------

console.log('\n=== 1. the three factors are exact by definition ===')
check(MM_PER_INCH === 25.4, '1 in = 25.4 mm exactly', String(MM_PER_INCH))
check(KG_PER_POUND === 0.45359237, '1 lb = 0.45359237 kg exactly', String(KG_PER_POUND))
check(
  LITERS_PER_US_GALLON === 3.785411784,
  '1 US gal = 3.785411784 L exactly',
  String(LITERS_PER_US_GALLON),
)
// The rounded spellings a retyped constant would drift to. A spelling check
// rather than a `!== 0.4536`, because the full precision is the point: the
// shortest round-trip decimal carries every digit of the definition.
check(
  String(KG_PER_POUND) === '0.45359237',
  'the pound spells all eight decimals of its definition, not the rounded 0.4536',
  String(KG_PER_POUND),
)
check(
  String(LITERS_PER_US_GALLON) === '3.785411784',
  'the gallon spells all nine decimals of its definition, not the rounded 3.785',
  String(LITERS_PER_US_GALLON),
)
check(
  Number.isFinite(MM_PER_INCH) &&
    Number.isFinite(KG_PER_POUND) &&
    Number.isFinite(LITERS_PER_US_GALLON),
  'all three are finite numbers',
)
check(
  MM_PER_INCH > 0 && KG_PER_POUND > 0 && LITERS_PER_US_GALLON > 0,
  'all three are positive - a 0 here would divide by zero at every readout',
)

// --- 2. the area figure is the square of the length factor -----------------

console.log('\n=== 2. the area figure is the SQUARE, derived and not re-declared ===')
// The strict check. What the converter returns must be bit-identical to the
// square recomputed HERE from the exported factor, which is only possible if
// the converter divides by `(MM_PER_INCH * MM_PER_INCH)` itself: a second
// exported constant typed beside this one would satisfy the string check
// below and fail this one.
check(
  areaMm2To(1000, 'imperial') === 1000 / (MM_PER_INCH * MM_PER_INCH),
  'areaMm2To(1000) is exactly 1000 / (MM_PER_INCH * MM_PER_INCH)',
  String(areaMm2To(1000, 'imperial')),
)
check(
  MM_PER_INCH * MM_PER_INCH === 645.16,
  'the derived square is 645.16 mm2 per in2',
  String(MM_PER_INCH * MM_PER_INCH),
)
// The known pair, and the string that is the strict one: the true value is
// 1.5500031000062, so the loose bound cannot be tightened, but "1.55 in2" at
// two digits is exact.
const in2 = areaMm2To(1000, 'imperial')
check(
  Math.abs(in2 - 1.55) <= 1e-4,
  '1000 mm2 = 1.55 in2 to the quoted pair (true value 1.5500031000062)',
  String(in2),
)
check(
  areaMm2(1000, 'imperial', 2) === '1.55 in²',
  'areaMm2(1000, imperial, 2) spells "1.55 in²"',
  areaMm2(1000, 'imperial', 2),
)
// The SI prefix is exact like the three above and has ONE consumer:
// `areaSpec`, whose metric branch is m² rather than the identity - the one
// readout where the app's own unit is not the readable one. A 1e6 typed at
// the two area rows would be a fourth factor free to drift, so the square is
// derived from the exported prefix here exactly as the inch square is above.
check(MM_PER_METRE === 1000, '1 m = 1000 mm exactly', String(MM_PER_METRE))
check(
  MM_PER_METRE * MM_PER_METRE === 1e6,
  'the derived square is 1e6 mm2 per m2',
  String(MM_PER_METRE * MM_PER_METRE),
)
// Both branches by string, which holds the default digits as well as the
// arithmetic: metric at three, imperial at two, over the SAME area.
check(
  areaSpec(2_714_400, 'metric') === '2.714 m²',
  'areaSpec(2_714_400, metric) spells "2.714 m²" at its own three digits',
  areaSpec(2_714_400, 'metric'),
)
check(
  areaSpec(2_714_400, 'imperial') === '4,207.33 in²',
  'areaSpec(2_714_400, imperial) spells the SAME area "4,207.33 in²" at its own two',
  areaSpec(2_714_400, 'imperial'),
)
check(
  areaSpec(1_000_000, 'metric') === '1 m²',
  'the metric digits are a maximum - fmt drops the zeros, so 1 m2 is not "1.000 m²"',
  areaSpec(1_000_000, 'metric'),
)
// Volume, same shape against its own named factor.
check(
  volumeLitersTo(100, 'imperial') === 100 / LITERS_PER_US_GALLON,
  'volumeLitersTo(100) is exactly 100 / LITERS_PER_US_GALLON',
  String(volumeLitersTo(100, 'imperial')),
)
// The quoted pair is a DISPLAY value, so its own difference from the true
// figure (2.05e-4 here) sets the loosest bound a loose check can honestly
// carry: 1e-3, not 1e-4, which would be tighter than the number it quotes.
// The strict gate on this pair is the bit-identity check above and the
// string below, both of which are exact.
const gal = volumeLitersTo(100, 'imperial')
check(
  Math.abs(gal - 26.417) <= 1e-3,
  '100 L = 26.417 US gal to the quoted pair (true value 26.41720523581484, 2.05e-4 out)',
  String(gal),
)
check(
  volumeLiters(100, 'imperial', 3) === '26.417 US gal',
  'volumeLiters(100, imperial, 3) spells "26.417 US gal"',
  volumeLiters(100, 'imperial', 3),
)

// --- 3. the mm4 / TPC carve-out is a rule of the module --------------------

console.log('\n=== 3. the mm4 / TPC carve-out is a rule, not a habit ===')
// The module's whole surface, asserted so a future helper cannot be added
// silently: a `moment4` or `tpc` export would rescale two readouts that are
// not US-customary figures, and nothing else in the repo would notice.
const surface = [
  'KG_PER_POUND',
  'LENGTH_DISPLAY_STEP_MM',
  'LITERS_PER_US_GALLON',
  'MASS_DISPLAY_STEP_KG',
  'MM_PER_INCH',
  'MM_PER_METRE',
  'areaMm2',
  'areaMm2To',
  'areaSpec',
  'lengthMm',
  'lengthMmFrom',
  'lengthMmTo',
  'massKg',
  'massKgFrom',
  'massKgTo',
  'volumeLiters',
  'volumeLitersTo',
].sort()
const exported = Object.keys(units).sort()
check(
  exported.join(',') === surface.join(','),
  'the module exports exactly the names the plan pins - the three factors, the SI prefix, the two display steps, the six plain numbers and the five readout strings',
  exported.join(','),
)
const asRecord = units as unknown as Record<string, unknown>
check(asRecord.moment4 === undefined, 'there is no moment4 export to reach for')
check(asRecord.tpc === undefined, 'and no tpc export either')
check(
  !/moment|tpc|inertia|tonne|secondmoment/i.test(exported.join(' ')),
  'no export is named for a fourth moment, an inertia or tonnes-per-cm under any spelling',
  exported.join(' '),
)
// A second moment is not a US-customary figure, so the readouts label those
// rows themselves. Pin that nothing in the module scales one: every converter
// at metric is the identity, so a mm4 value survives the module untouched and
// there is no converter to reach for at imperial either.
const mm4 = 12345678
const plainConverters = [
  'lengthMmTo',
  'massKgTo',
  'volumeLitersTo',
  'areaMm2To',
  'lengthMmFrom',
  'massKgFrom',
]
const scaling = plainConverters.filter((name) => {
  const fn = (units as unknown as Record<string, (v: number, u: UnitSystem) => number>)[name]
  return fn(mm4, 'metric') !== mm4
})
check(
  scaling.length === 0,
  'a mm4 second moment survives every converter at metric - the panels print it with fmt',
  scaling.join(', '),
)
check(
  fmt(mm4, 0) === '12,345,678',
  'and fmt is the whole of that carve-out: the readout labels itself',
  fmt(mm4, 0),
)
// The two DISPLAY STEPS share this surface pin because they are units facts a
// consumer derives a tolerance from (compare.ts's `sameSlotInputs`), and a
// tolerance is exactly the kind of number that cannot be checked where it is
// used. Both are the WIDER of the two systems' steps, so one bound covers a
// field typed either way: metric's 0.1 kg and 0.1 mm against imperial's
// 0.1 lb = 0.045359237 kg and 0.1 in = 2.54 mm.
check(
  MASS_DISPLAY_STEP_KG === 0.1,
  'one mass step is 0.1 kg - metric binds it',
  String(MASS_DISPLAY_STEP_KG),
)
check(
  LENGTH_DISPLAY_STEP_MM === 0.1 * MM_PER_INCH,
  'one length step is 0.1 in in mm - the inch binds it',
  String(LENGTH_DISPLAY_STEP_MM),
)
check(
  MASS_DISPLAY_STEP_KG > 0.1 * KG_PER_POUND,
  'the mass step is the wider of the two systems (0.1 kg beats 0.1 lb = 0.0454 kg)',
  `0.1 lb = ${0.1 * KG_PER_POUND} kg`,
)
check(
  LENGTH_DISPLAY_STEP_MM > 0.1,
  'and so is the length step (2.54 mm beats 0.1 mm)',
  String(LENGTH_DISPLAY_STEP_MM),
)
// Both steps are DECIMAL display quanta derived from exact definitions, so
// neither may carry a binary artefact: the inch step is the product of 0.1 and
// a definition that is exact by treaty, and it is the number a suite reads.
check(
  LENGTH_DISPLAY_STEP_MM === 2.54,
  'and the inch step is 2.54 mm, exactly - not 2.5400000000000005',
  String(LENGTH_DISPLAY_STEP_MM),
)

// --- 4. the parse edge inverts itself, with a stated bound -----------------

console.log('\n=== 4. the parse edge inverts itself, with a stated bound ===')
for (const kg of [75, 0.5, 250, 0.001]) {
  const back = massKgFrom(massKgTo(kg, 'imperial'), 'imperial')
  const bound = 1e-9 * Math.max(1, Math.abs(kg))
  check(
    Math.abs(back - kg) <= bound,
    `mass kg -> lb -> kg returns ${kg}`,
    `${back} (bound ${bound})`,
  )
}
// The string pair goes the other way - a typed pound figure back into kg and
// out again - and is held to half a unit of the last printed digit, which is
// all the formatter can be asked to preserve.
for (const lb of [75, 165.3, 250]) {
  const kg = massKgFrom(lb, 'imperial')
  const back = massKgTo(kg, 'imperial')
  check(
    Math.abs(back - lb) <= 0.05,
    `the lb pair returns ${lb} within half a unit of the last printed digit`,
    String(back),
  )
  check(
    massKg(kg, 'imperial', 1) === `${fmt(lb, 1)} lb`,
    `re-reading ${lb} lb spells the same string after the parse edge`,
    massKg(kg, 'imperial', 1),
  )
}
for (const mm of [271.4, 1000, 0.5, 12000]) {
  const back = lengthMmFrom(lengthMmTo(mm, 'imperial'), 'imperial')
  check(
    Math.abs(back - mm) <= 1e-9 * Math.max(1, Math.abs(mm)),
    `length mm -> in -> mm returns ${mm}`,
    String(back),
  )
  const inch = lengthMmTo(mm, 'imperial')
  const backInch = lengthMmTo(lengthMmFrom(inch, 'imperial'), 'imperial')
  check(
    Math.abs(backInch - inch) <= 1e-9 * Math.max(1, Math.abs(inch)),
    `and in -> mm -> in returns ${inch}`,
    String(backInch),
  )
}

// --- 5. metric is the identity ---------------------------------------------

console.log('\n=== 5. metric is the identity ===')
for (const v of [271.4, 75, 100, 1000, 0.5]) {
  check(lengthMmTo(v, 'metric') === v, `lengthMmTo(${v}, metric) is ${v}`)
  check(areaMm2To(v, 'metric') === v, `areaMm2To(${v}, metric) is ${v}`)
}
for (const v of [75, 0.5, 250]) {
  check(massKgTo(v, 'metric') === v, `massKgTo(${v}, metric) is ${v}`)
  check(massKgFrom(v, 'metric') === v, `massKgFrom(${v}, metric) is ${v}`)
}
check(volumeLitersTo(100, 'metric') === 100, 'volumeLitersTo(100, metric) is 100')
check(lengthMmFrom(271.4, 'metric') === 271.4, 'lengthMmFrom(271.4, metric) is 271.4')
// The strings: fmt of the metric number, then the metric suffix - nothing else.
for (const v of [271.4, 1000]) {
  check(
    lengthMm(v, 'metric', 1) === `${fmt(v, 1)} mm`,
    `lengthMm(${v}, metric) is fmt of the number plus "mm"`,
    lengthMm(v, 'metric', 1),
  )
  check(
    areaMm2(v, 'metric', 2) === `${fmt(v, 2)} mm²`,
    `areaMm2(${v}, metric) is fmt of the number plus "mm²"`,
    areaMm2(v, 'metric', 2),
  )
}
check(
  massKg(75, 'metric', 3) === `${fmt(75, 3)} kg`,
  'massKg(75, metric) is fmt of the number plus "kg"',
  massKg(75, 'metric', 3),
)
check(
  volumeLiters(100, 'metric', 2) === `${fmt(100, 2)} L`,
  'volumeLiters(100, metric) is fmt of the number plus "L"',
  volumeLiters(100, 'metric', 2),
)
check(
  massKg(75, 'metric', 0) === '75 kg',
  'digits 0 is honoured - no decimal point at all',
  massKg(75, 'metric', 0),
)

// --- 6. the known readout strings ------------------------------------------

console.log('\n=== 6. the known readout strings ===')
check(
  lengthMm(271.4, 'metric') === '271.4 mm',
  'the baseline draft reads "271.4 mm"',
  lengthMm(271.4, 'metric'),
)
check(
  lengthMm(271.4, 'imperial') === '10.7 in',
  'and "10.7 in" (true value 10.68503937007874)',
  lengthMm(271.4, 'imperial'),
)
check(massKg(75, 'metric') === '75 kg', 'the target weight reads "75 kg"', massKg(75, 'metric'))
check(
  massKg(75, 'imperial') === '165.3 lb',
  'and "165.3 lb" (true value 165.3466966386582)',
  massKg(75, 'imperial'),
)
check(
  volumeLiters(100, 'metric') === '100 L',
  'a displacement reads "100 L" at the default one digit',
  volumeLiters(100, 'metric'),
)
check(
  areaMm2(1000, 'metric', 2) === '1,000 mm²',
  'the thousands separator is en-US, so the panel and the chart tooltip agree',
  areaMm2(1000, 'metric', 2),
)
check(
  areaMm2(1000, 'imperial', 0) === '2 in²',
  'and it rounds, not truncates, at zero digits',
  areaMm2(1000, 'imperial', 0),
)
// Signed readouts are `signed`'s job in format.ts, so no string helper here
// may add a sign of its own - a trim of -5 mm is not "(-5 mm)".
check(
  lengthMm(-5, 'metric') === '-5 mm',
  'a negative value keeps its own sign and no brackets',
  lengthMm(-5, 'metric'),
)
check(lengthMm(0, 'metric') === '0 mm', 'zero reads "0 mm", not "-0 mm"', lengthMm(0, 'metric'))
check(
  areaMm2(1000, 'imperial') === '1.6 in²',
  'the default digits is 1, and 1.5500 rounds to 1.6',
  areaMm2(1000, 'imperial'),
)
check(
  massKg(75, 'imperial', 0) === '165 lb',
  'massKg honours digits too: 165.3 truncates never, 165 at zero',
  massKg(75, 'imperial', 0),
)

console.log(fails === 0 ? `\nALL ${checks} CHECKS PASS` : `\n${fails} OF ${checks} CHECK(S) FAILED`)
process.exit(fails === 0 ? 0 : 1)
