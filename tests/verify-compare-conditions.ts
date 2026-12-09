// The Compare slot's CONDITION rule: which heel is actually applied, and the
// equality the panel's "Live" claim and the table's stale flag both rest on.
//
// Why this suite exists: the slot panel holds the heel slider's value and a
// toggle beside it, and the home tab (`App.tsx`) has always applied the rule
// `showHeelInput ? inputs.heelDeg : 0` — the slider is a LEFTOVER while the
// toggle is off, and an APPLIED angle only while it is on. The slot panel had
// no such rule: a numeric edit emitted the slider's raw value, so editing the
// weight with the toggle off silently re-applied an angle the UI said was not
// applied, and the slot then solved heeled while the panel claimed upright.
// The rule is pure, so it lives in `lib/compare.ts` where a suite can drive
// it, and the panel has no way to express the wrong one.
//
// The equality is the second half: a live result answers to the conditions it
// was solved at, and the panel's "Live — solved at the conditions above" and
// the table's "(re-solving)" marker must both be derived from that pair, not
// from the fields being typed into.
//
// The panel's "Live" gate and the table's stale marker are exported from the
// same module (`liveAnswerIsCurrent`, `columnIsStale`) so the criteria they
// serve are asserted here rather than being private to their components, where
// reverting the panel to a bare `slot.live` check would leave every suite
// green.
//
// What this suite does NOT cover: the React wiring (that the panel passes the
// toggle's own state into the rule, and the table passes each slot's live
// conditions) is JSX, checked by typecheck, `biome check` and a browser
// read-through.
//
// Run: npm.cmd exec -- tsx tests/verify-compare-conditions.ts

import {
  columnIsStale,
  inputsProblem,
  inputsUsable,
  liveAnswerIsCurrent,
  type SlotInputs,
  sameSlotInputs,
  slotConditions,
} from '../src/lib/compare.js'
import {
  LENGTH_DISPLAY_STEP_MM,
  lengthMmFrom,
  MASS_DISPLAY_STEP_KG,
  massKgFrom,
} from '../src/lib/units.js'

let failures = 0
function check(ok: boolean, label: string, detail = ''): void {
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    failures++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

const NUMERIC = { weightKg: 75, lcgPctLwl: 52, kgMm: 280 }

console.log('Compare slot conditions')

// 1. The toggle owns the applied heel.
const off = slotConditions(NUMERIC, false, 15, 'fresh')
check(
  off.heelDeg === 0,
  'a leftover slider angle is NOT applied while the toggle is off',
  `heelDeg=${off.heelDeg}`,
)
const on = slotConditions(NUMERIC, true, 15, 'fresh')
check(
  on.heelDeg === 15,
  'the slider angle IS applied while the toggle is on',
  `heelDeg=${on.heelDeg}`,
)
check(slotConditions(NUMERIC, true, 0, 'fresh').heelDeg === 0, 'the toggle on at 0° applies 0°')
check(slotConditions(NUMERIC, false, 0, 'fresh').heelDeg === 0, 'the toggle off at 0° applies 0°')

// 2. The numeric fields travel through untouched.
check(
  off.weightKg === 75 && off.lcgPctLwl === 52 && off.kgMm === 280,
  'the numeric conditions travel through untouched',
  JSON.stringify(off),
)

// 3. A negative slider value is still the value (the range gate owns it).
check(
  slotConditions(NUMERIC, true, -12, 'fresh').heelDeg === -12,
  'a negative slider angle is applied as typed',
)

// 4. The equality the live claim and the stale flag rest on.
const base: SlotInputs = { weightKg: 75, lcgPctLwl: 52, kgMm: 280, heelDeg: 15, water: 'fresh' }
check(sameSlotInputs(base, { ...base }), 'identical conditions are the same solve')
check(
  !sameSlotInputs(base, { ...base, heelDeg: 0 }),
  'a different applied heel is a different solve',
)
check(!sameSlotInputs(base, { ...base, weightKg: 90 }), 'a different weight is a different solve')
check(!sameSlotInputs(base, { ...base, lcgPctLwl: 50 }), 'a different LCG is a different solve')
check(!sameSlotInputs(base, { ...base, kgMm: 300 }), 'a different KG is a different solve')
check(!sameSlotInputs(base, { ...base, water: 'salt' }), 'a different water is a different solve')

// 5. The panel's claim: the live result answers to the conditions it was
//    solved at, so a slot whose leftover heel is not applied still compares
//    equal to its own live answer.
const liveAt = slotConditions(NUMERIC, false, 15, 'fresh')
check(
  sameSlotInputs({ ...liveAt }, { ...liveAt }),
  'a live answer at the applied conditions matches itself',
)

// 6. `liveAnswerIsCurrent` — the panel's "Live — solved at the conditions
//    above" gate. A live result belongs to the conditions it was solved at,
//    so after an edit the panel renders once with the new conditions and the
//    old answer, and the claim would be a lie for that frame. `liveInputs` is
//    null exactly when there is no live answer, so it carries both facts.
check(!liveAnswerIsCurrent(null, base), 'no live answer is not a current live answer')
check(liveAnswerIsCurrent({ ...base }, { ...base }), 'an answer at the shown conditions is current')
check(
  !liveAnswerIsCurrent({ ...base, weightKg: 90 }, base),
  'an answer at other conditions is not current',
)
check(
  !liveAnswerIsCurrent({ ...base, heelDeg: 15 }, { ...base, heelDeg: 0 }),
  'an answer at a different applied heel is not current',
)
// The toggle-off case the panel used to get wrong: a numeric edit emitted the
// slider's raw value, so the answer's own conditions carried the leftover.
check(
  liveAnswerIsCurrent(
    slotConditions(NUMERIC, true, 15, 'fresh'),
    slotConditions(NUMERIC, true, 15, 'fresh'),
  ),
  'a heeled answer matches the same heeled conditions',
)
check(
  !liveAnswerIsCurrent(
    slotConditions(NUMERIC, true, 15, 'fresh'),
    slotConditions(NUMERIC, false, 15, 'fresh'),
  ),
  'a heeled answer does not match the toggle-off (upright) conditions',
)
// Water is a condition too: a fresh answer over fresh conditions is live, and
// changing ONLY the water makes it stale even with every number untouched.
check(
  !liveAnswerIsCurrent({ ...base }, { ...base, water: 'salt' }),
  'a fresh answer does not answer to salt conditions',
)
check(
  !liveAnswerIsCurrent({ ...base, water: 'salt' }, { ...base }),
  'a salt answer does not answer to fresh conditions',
)

// 7. `columnIsStale` — the table's "(re-solving)" marker. Two ways to be out
//    of date, and both are reported: a re-solve in flight, and conditions that
//    have moved on while the debounce is still waiting.
check(!columnIsStale(null, false, base), 'a column with no live answer is not stale')
check(!columnIsStale({ ...base }, false, { ...base }), 'a current answer is not stale')
check(
  columnIsStale({ ...base }, true, { ...base }),
  'a re-solve in flight is stale even at unchanged conditions',
)
check(
  columnIsStale({ ...base }, false, { ...base, weightKg: 90 }),
  'edited conditions with no answer yet are stale',
)
check(
  columnIsStale({ ...base }, false, { ...base, heelDeg: 0 }),
  'toggling the heel off after the answer leaves the column stale',
)
check(
  columnIsStale({ ...base }, false, { ...base, water: 'salt' }),
  'switching the water after the answer leaves the column stale',
)
check(!columnIsStale(null, true, base), 'an empty column is never stale, even mid-solve')
// The two rules are independent: a solve in flight for the SAME conditions is
// stale, and one for different conditions is stale without a solve in flight.
check(
  columnIsStale({ ...base }, true, { ...base, lcgPctLwl: 50 }),
  'a re-solve at new conditions is stale',
)

// 8. The display-step tolerance on the two fields that go through a field.
//    A typed field is the DISPLAY SPELLING of its number, so a round trip
//    through one drifts by at most one step: 75 kg typed as `165.3` lb lifts
//    back to 74.979 kg, and 280 mm typed as `11.0` in lifts back to 279.4 mm.
//    Both pairs read identically on screen, so neither may break the Live
//    claim or raise a stale marker - while a difference the display CAN tell
//    apart (0.2 kg, 3 mm) still must. The steps are units facts, derived in
//    `units.ts` and imported rather than typed here: the bound and the code
//    under test read the same number.
const liftedKg = massKgFrom(165.3, 'imperial')
const liftedMm = lengthMmFrom(11, 'imperial')
check(
  Math.abs(75 - liftedKg) <= MASS_DISPLAY_STEP_KG,
  '75 kg and what an imperial "165.3" lifts to are within one mass step',
  `${liftedKg} kg, |diff| ${Math.abs(75 - liftedKg)}`,
)
check(
  Math.abs(280 - liftedMm) <= LENGTH_DISPLAY_STEP_MM,
  '280 mm and what an imperial "11.0" lifts to are within one length step',
  `${liftedMm} mm, |diff| ${Math.abs(280 - liftedMm)}`,
)
check(
  sameSlotInputs(base, { ...base, weightKg: liftedKg }),
  'the round-tripped weight is the SAME conditions (the Live claim survives a units switch)',
  `${base.weightKg} vs ${liftedKg}`,
)
check(
  sameSlotInputs(base, { ...base, kgMm: liftedMm }),
  'the round-tripped KG is the SAME conditions too',
  `${base.kgMm} vs ${liftedMm}`,
)
check(
  liveAnswerIsCurrent({ ...base, weightKg: liftedKg }, base),
  'so the Live badge does not drop on the round-tripped weight',
)
check(liveAnswerIsCurrent({ ...base, kgMm: liftedMm }, base), 'nor on the round-tripped KG')
check(
  !columnIsStale({ ...base, weightKg: liftedKg }, false, base),
  'and the "(re-solving)" marker does not rise either',
)
check(!columnIsStale({ ...base, kgMm: liftedMm }, false, base), 'for either field')
// The other side of the bound: a difference the display CAN tell apart is
// still a different solve, for both tolerant fields.
check(
  !sameSlotInputs(base, { ...base, weightKg: 74.8 }),
  '75 against 74.8 kg is still a different solve (0.2 kg is outside one step)',
)
check(
  !sameSlotInputs(base, { ...base, kgMm: 277 }),
  '280 against 277 mm is still a different solve (3 mm is outside one inch step)',
)
check(
  columnIsStale({ ...base }, false, { ...base, weightKg: 74.8 }),
  'and the stale marker rises for it',
)
// The three exact fields keep their old strictness: the tolerance is only
// where a display spelling exists.
check(
  !sameSlotInputs(base, { ...base, lcgPctLwl: 52.0001 }),
  'LCG is still bit-exact - a percentage is typed as typed, not converted',
)
check(!sameSlotInputs(base, { ...base, heelDeg: 0.1 }), 'the heel is still bit-exact too')
check(!sameSlotInputs(base, { ...base, water: 'salt' }), 'and so is the water')

// 9. The slot's gate, and the band it quotes.
//    A slot may only solve at conditions the home form's Calculate button would
//    accept, so the bounds are shared (`inputsUsable`), and the message is
//    spelled in the session's own unit from `parseInputs`'s own range clauses
//    (`inputsProblem`) - one gate, one wording. The panel shows that message
//    DERIVED PER RENDER: a stored copy kept the spelling it was written in
//    until the next solve ran, so the one line naming the rules was the one
//    line that went stale on a units switch while the fields beside it
//    re-spelled on the spot. These two are the whole content of that band.
check(
  inputsUsable(base) === true && inputsProblem(base, 'metric') === null,
  'the defaults are inside the gate - nothing to show',
)
for (const [name, inputs] of [
  ['weight', { ...base, weightKg: 19 }],
  ['LCG', { ...base, lcgPctLwl: 101 }],
  ['KG', { ...base, kgMm: -1 }],
  ['heel', { ...base, heelDeg: 31 }],
] as [string, SlotInputs][]) {
  check(
    inputsUsable(inputs) === false,
    `an out-of-range ${name} closes the gate (no solve is started)`,
  )
  check(inputsProblem(inputs, 'metric') !== null, `and it has a band to show for ${name}`)
}
// The stop and the band may never disagree: the effect reads the predicate,
// the panel renders the message.
for (const units of ['metric', 'imperial'] as const) {
  for (const inputs of [
    base,
    { ...base, weightKg: 19 },
    { ...base, lcgPctLwl: 101 },
    { ...base, kgMm: 1001 },
    { ...base, heelDeg: -31 },
  ]) {
    check(
      inputsUsable(inputs) === (inputsProblem(inputs, units) === null),
      `the predicate and the message agree in ${units}`,
      JSON.stringify(inputs),
    )
  }
}
// The clauses are the form's own, in the unit they are quoted in: the weight
// band is the one place a US paddler reads pounds, and LCG stays a percentage
// in both.
check(
  inputsProblem({ ...base, weightKg: 19 }, 'imperial') === 'Target weight must be 44–441 lb.',
  'the imperial weight band is quoted in whole pounds',
)
check(
  inputsProblem({ ...base, weightKg: 19 }, 'metric') === 'Target weight must be 20–200 kg.',
  'and the metric one in kilograms',
)
check(
  inputsProblem({ ...base, lcgPctLwl: 101 }, 'metric') === 'LCG must be 0–100 %.',
  'LCG is a percentage in both systems',
)
// The order is the form's own: weight, then LCG, then KG, then heel. Two bad
// fields name the one the form would fix first.
check(
  inputsProblem({ ...base, weightKg: 19, heelDeg: 31 }, 'metric') ===
    'Target weight must be 20–200 kg.',
  'with two fields out of range the weight is named first, as the form fixes it first',
)
check(
  inputsProblem({ ...base, heelDeg: 31 }, 'metric') === 'Heel must be -30–30°.',
  'and the heel clause is unit-free: an angle is an angle in both systems',
)
check(
  inputsProblem({ ...base, kgMm: 1001 }, 'imperial') ===
    'KG must be above 0 in and at most 39.4 in.',
  'the KG band keeps a decimal in inches (1000 mm is 39.4 in)',
)
check(
  inputsProblem({ ...base, kgMm: 1001 }, 'metric') === 'KG must be above 0 mm and at most 1000 mm.',
  'and reads mm in a metric session',
)

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll Compare condition checks passed')
