// The out-of-date indicator: whether the answer on screen is an answer to the
// conditions now on screen, and which water it was solved in.
//
// Why this suite exists: the Calculate button has to say whether pressing it
// again would change anything, and the design forbids guessing at that from a
// timestamp or a dirty flag. The mechanism is one piece of state — the
// SlotInputs the last completed solve consumed — compared with the ones now on
// screen, and the comparison has to be the SAME one the Compare tab already
// makes (`sameSlotInputs`). Four failure modes are pinned here, all of them able
// to return silently:
//
//  1. A TOLERANCE TYPED HERE WOULD DRIFT FROM THE SHARED ONE. The Compare tab's
//     "Live" badge and the home tab's flag must agree about the same numbers, so
//     `calculateLook` delegates and the suite proves it with the EXPORTED display
//     steps: half a step away still reads current, a step plus epsilon reads
//     stale, and the flag never disagrees with `sameSlotInputs` across a sweep of
//     deltas. A second bound written locally would pass every case in this suite
//     except the sweep.
//
//  2. A UNITS CHANGE WOULD FIRE THE FLAG. Nothing was solved when the session
//     switches from metric to imperial, so the flag must not move: `SlotInputs`
//     carries no unit system, the re-spelled field parses back inside the
//     inherited tolerance, and both halves are asserted below.
//
//  3. THE LEFTOVER HEEL SLIDER WOULD FIRE IT. The home tab applies
//     `showHeelInput ? heelDeg : 0`, so a slider left at 15 degrees with the
//     toggle off is not a condition. The stamp carries the APPLIED heel — the
//     rule's own spelling, `slotConditions`, is used to build both sides here —
//     and turning the toggle on with a leftover still reads stale.
//
//  4. AN INCOMPLETE FORM WOULD READ STALE. A cleared field is not a condition,
//     so there is nothing to be current against: it is 'off', not 'stale'.
//
// What this suite does NOT cover, and says so rather than pretending: the React
// wiring. That the stamp is set beside every `setTrimResult(trim)`, cleared
// beside all three `setTrimResult(null)` sites (a mesh load, an error, a catch),
// that the current conditions are read from `parsedInputs` with the null when
// anything is missing, and that ResultsPanel prints `waterStampLine` inside its
// `shown` gate, are all JSX — checked by typecheck, `biome check` and a browser
// read-through. The derivation this suite pins has no way to see any of it.
//
// Run: npm.cmd exec -- tsx tests/verify-analysis-currency.ts

import { type CalculateLook, calculateLook, waterStampLine } from '../src/lib/analysis-currency.js'
import { type SlotInputs, sameSlotInputs, slotConditions } from '../src/lib/compare.js'
import { WATER_DENSITY_KG_PER_M3 } from '../src/lib/hydrostatics.js'
import {
  LENGTH_DISPLAY_STEP_MM,
  lengthMmFrom,
  MASS_DISPLAY_STEP_KG,
  massKgFrom,
} from '../src/lib/units.js'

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

/** The three numbers the form holds, and the two the form derives. */
const NUMERIC = { weightKg: 75, lcgPctLwl: 52, kgMm: 280 }
/** A complete, upright, fresh-water stamp with any field overwritten. */
const at = (patch: Partial<SlotInputs> = {}): SlotInputs => ({
  ...NUMERIC,
  heelDeg: 0,
  water: 'fresh',
  ...patch,
})

console.log('Analysis currency')

// --- 1. the three states, and the two nulls --------------------------------

console.log('\n=== 1. the three states ===')
check(calculateLook(null, null) === 'off', 'nothing solved and no form is not a signal')
check(calculateLook(at(), null) === 'off', 'no stamp — no result on screen — reads off, not stale')
check(
  calculateLook(null, at()) === 'off',
  'an incomplete form reads off, not stale, even with a result on screen',
)
check(calculateLook(at(), at()) === 'current', 'a result at these conditions reads current')
check(calculateLook(at({ weightKg: 90 }), at()) === 'stale', 'moved conditions read stale')

// --- 2. every condition edited alone --------------------------------------

console.log('\n=== 2. each condition edited alone ===')
check(calculateLook(at(), at({ weightKg: 90 })) === 'stale', 'a different weight is stale')
check(calculateLook(at(), at({ lcgPctLwl: 50 })) === 'stale', 'a different LCG is stale')
check(calculateLook(at(), at({ kgMm: 300 })) === 'stale', 'a different KG is stale')
check(calculateLook(at(), at({ heelDeg: 5 })) === 'stale', 'a different applied heel is stale')
check(calculateLook(at(), at({ water: 'salt' })) === 'stale', 'a different water is stale')
// The edit that comes back: the flag is derived per render, so returning to the
// solved value restores it. A latch set at edit time could not.
check(
  calculateLook(at(), at({ weightKg: 90 })) === 'stale' && calculateLook(at(), at()) === 'current',
  'an edit that returns to the solved value reads current again',
)
check(
  calculateLook(at({ weightKg: 90 }), at({ weightKg: 90 })) === 'current',
  'a result solved at the edited conditions is current for them',
)

// --- 3. the leftover heel slider -------------------------------------------

console.log('\n=== 3. the leftover heel slider ===')
// The stamp and the current conditions are BOTH built by `slotConditions`, the
// one spelling of the applied-heel rule, so the suite cannot assert the rule
// with a different rule.
const leftover = slotConditions(NUMERIC, false, 15, 'fresh')
check(
  leftover.heelDeg === 0,
  'a 15 degree slider with the toggle off applies 0',
  `heelDeg=${leftover.heelDeg}`,
)
check(
  calculateLook(leftover, leftover) === 'current',
  'a leftover slider with the toggle off does NOT fire the flag',
)
check(
  calculateLook(slotConditions(NUMERIC, true, 15, 'fresh'), leftover) === 'stale',
  'turning the toggle ON with a leftover on the slider does fire it',
)
// The bug the stamp prevents: a stamp spelled with the slider's raw value would
// make a pure weight edit read as an angle change.
check(
  calculateLook(leftover, { ...leftover, heelDeg: 15 }) === 'stale',
  'a stamp spelling the raw slider value would fire on an unrelated edit',
)
check(
  calculateLook(
    slotConditions(NUMERIC, true, -12, 'salt'),
    slotConditions(NUMERIC, true, -12, 'salt'),
  ) === 'current',
  'a heeled, salted stamp matches the same heeled, salted conditions',
)

// --- 4. an incomplete form is off, not stale -------------------------------

console.log('\n=== 4. an incomplete form ===')
check(calculateLook(null, at()) === 'off', 'a cleared weight field is off, not stale')
check(calculateLook(null, null) === 'off', 'nothing on either side is off')
check(
  calculateLook(null, at({ water: 'salt' })) === 'off',
  'an incomplete form is off whatever the stamp holds',
)

// --- 5. the tolerance is INHERITED -----------------------------------------

console.log('\n=== 5. the inherited tolerance ===')
// One double ulp at each field's OWN magnitude: the smallest difference a double
// can carry at 75 kg, and at 280 mm. `Number.EPSILON` (2.2e-16) alone is BELOW
// both (1.4e-14 at 75), so adding it to a number there changes nothing and the
// check would silently be testing the rounding of `75 + 0.1` instead of the
// bound.
const ULP_KG = 75 * Number.EPSILON
const ULP_MM = 280 * Number.EPSILON
// Half a step: the display digit a typed field rounds to.
check(
  calculateLook(at({ weightKg: 75 + 0.05 }), at()) === 'current',
  'a stamp 0.05 kg from the current conditions reads current',
  `${MASS_DISPLAY_STEP_KG}`,
)
check(
  calculateLook(at({ weightKg: 75 + MASS_DISPLAY_STEP_KG - ULP_KG }), at()) === 'current',
  'a weight inside the step by one ulp still reads current',
)
check(
  calculateLook(at({ weightKg: 75 + MASS_DISPLAY_STEP_KG + ULP_KG }), at()) === 'stale',
  'a stamp MASS_DISPLAY_STEP_KG + one ulp away on the weight reads stale',
)
check(
  calculateLook(at({ kgMm: 280 + LENGTH_DISPLAY_STEP_MM / 2 }), at()) === 'current',
  'a stamp half a length display step away on KG reads current',
)
check(
  calculateLook(at({ kgMm: 280 + LENGTH_DISPLAY_STEP_MM - ULP_MM }), at()) === 'current',
  'a KG inside the step by one ulp still reads current',
)
check(
  calculateLook(at({ kgMm: 280 + LENGTH_DISPLAY_STEP_MM + ULP_MM }), at()) === 'stale',
  'a stamp LENGTH_DISPLAY_STEP_MM + one ulp away on KG reads stale',
)
// LCG, the applied heel and the water are compared EXACTLY: any difference at
// all fires it, including one below a double's display resolution.
check(
  calculateLook(at({ lcgPctLwl: 52 + 1e-12 }), at()) === 'stale',
  'an LCG difference of 1e-12 percent is stale',
)
check(calculateLook(at({ heelDeg: 1e-12 }), at()) === 'stale', 'a heel of 1e-12 degrees is stale')
// The sweep: the flag is `sameSlotInputs` and nothing else, so over every delta
// the two agree. A locally typed tolerance would diverge at one of these — which
// is why every entry is an OFFSET from the base numbers and never a replacement
// for them. `{ weightKg: 0.05 }` would move the weight to 0.05 kg, 75 kg away
// from the stamp, and read stale under any bound whatsoever; `{ weightKg: 75 +
// 0.05 }` is half a step away, and the entries either side of the step are the
// ones that separate the shared bound from one typed locally.
const deltas: Partial<SlotInputs>[] = [
  {},
  { weightKg: 75 + 0.05 },
  { weightKg: 75 - 0.05 },
  { weightKg: 75 + MASS_DISPLAY_STEP_KG - 1e-9 },
  { weightKg: 75 + MASS_DISPLAY_STEP_KG },
  { weightKg: 75 + MASS_DISPLAY_STEP_KG + 1e-9 },
  { weightKg: 75 - MASS_DISPLAY_STEP_KG - 1e-9 },
  { weightKg: 75 + 0.11 },
  { kgMm: 280 + LENGTH_DISPLAY_STEP_MM / 2 },
  { kgMm: 280 - LENGTH_DISPLAY_STEP_MM / 2 },
  { kgMm: 280 + LENGTH_DISPLAY_STEP_MM - 1e-9 },
  { kgMm: 280 + LENGTH_DISPLAY_STEP_MM },
  { kgMm: 280 + LENGTH_DISPLAY_STEP_MM + 1e-9 },
  { kgMm: 280 - LENGTH_DISPLAY_STEP_MM - 1e-9 },
  { kgMm: 280 + 3 },
  { lcgPctLwl: 52.0000000001 },
  { lcgPctLwl: 51.9999999999 },
  { heelDeg: 0.001 },
  { heelDeg: -0.001 },
  { water: 'salt' },
]
let agreed = true
for (const delta of deltas) {
  const moved = at(delta)
  const want: CalculateLook = sameSlotInputs(moved, at()) ? 'current' : 'stale'
  if (calculateLook(moved, at()) !== want) agreed = false
}
check(agreed, 'the flag never disagrees with sameSlotInputs across the delta sweep')
check(
  deltas.every((delta) => calculateLook(at(delta), at()) !== 'off'),
  'two present stamps never read off',
)

// --- 6. a units change cannot fire it --------------------------------------

console.log('\n=== 6. units are not a condition ===')
// SlotInputs has exactly five keys and none of them spells a unit system. This
// is the structural half of the rule: the comparison has nowhere to read a unit
// from, so a units change cannot reach it.
check(
  JSON.stringify(Object.keys(at()).sort()) ===
    JSON.stringify(['heelDeg', 'kgMm', 'lcgPctLwl', 'water', 'weightKg']),
  'SlotInputs carries exactly the five conditions and no units field',
  Object.keys(at()).sort().join(','),
)
check(calculateLook.length === 2, 'calculateLook takes only the two condition sets')
check(sameSlotInputs.length === 2, 'the shared predicate takes only the two condition sets')
// The behavioural half: the field spellings a units change produces. 75 kg is
// spelled "165.3 lb" and 280 mm "11.0 in" in an imperial session, and both parse
// back to inside one display step — which is the inherited tolerance, not a
// units-specific one.
const respelled: SlotInputs = {
  weightKg: massKgFrom(165.3, 'imperial'),
  lcgPctLwl: 52,
  kgMm: lengthMmFrom(11, 'imperial'),
  heelDeg: 0,
  water: 'fresh',
}
check(
  calculateLook(respelled, at()) === 'current',
  'the imperial round trip of every number still reads current',
  JSON.stringify(respelled),
)
check(
  Math.abs(respelled.weightKg - 75) <= MASS_DISPLAY_STEP_KG &&
    Math.abs(respelled.kgMm - 280) <= LENGTH_DISPLAY_STEP_MM,
  'both round trips land inside the inherited bounds',
)

// --- 7. no mesh term -------------------------------------------------------

console.log('\n=== 7. the flag has no mesh term ===')
// A mesh load already blanks the result (`handleLoaded`), so a stale answer can
// never survive one; and an unhashable page (no `crypto.subtle`) would make a
// hash term a second, worse answer to a question the result state answers.
check(
  calculateLook({ ...at(), modelHash: 'deadbeef' } as SlotInputs, at()) === 'current',
  'an extra mesh field on a stamp does not change the answer',
)
check(
  !Object.keys(at()).some((key) => key.toLowerCase().includes('hash') || key === 'mesh'),
  'no stamp field names geometry',
)
check(
  calculateLook(null, at()) === 'off' && calculateLook(at(), null) === 'off',
  'both nulls collapse to off, so the caller clears one state and not three',
)

// --- 8. the water line -----------------------------------------------------

console.log('\n=== 8. the water stamp line ===')
// The Greek small letter rho, U+03C1, written as the character; the escape
// below proves it is that codepoint and not a lookalike.
const RHO = '\u03C1'
check(
  waterStampLine('fresh') === 'Solved in fresh water',
  'the fresh-water line reads exactly',
  waterStampLine('fresh'),
)
check(
  waterStampLine('salt') === `Solved in salt water, ${RHO} ${WATER_DENSITY_KG_PER_M3.salt}`,
  'the salt-water line quotes the constant, never a typed density',
  waterStampLine('salt'),
)
check(
  waterStampLine('salt') === 'Solved in salt water, ρ 1025',
  'the salt-water line reads exactly',
  waterStampLine('salt'),
)
check(
  waterStampLine('salt').codePointAt(22) === 0x03c1,
  'the rho is U+03C1 at its own position',
  `U+${waterStampLine('salt').codePointAt(22)?.toString(16)}`,
)
check(
  waterStampLine('fresh').length < waterStampLine('salt').length &&
    waterStampLine('fresh').startsWith('Solved in '),
  'both lines open with the same three words',
)
check(
  WATER_DENSITY_KG_PER_M3.salt === 1025 && WATER_DENSITY_KG_PER_M3.fresh === 1000,
  'the densities behind the two lines are the solver constants',
)

console.log(fails === 0 ? `\nALL ${checks} CHECKS PASS` : `\n${fails} OF ${checks} CHECK(S) FAILED`)
process.exit(fails === 0 ? 0 : 1)
