/**
 * The Compare tab's rules: which conditions a slot actually SOLVES at, when a
 * live answer may call itself current, and what the overlay says about what is
 * on screen.
 *
 * Everything here is LIVE knowledge. A Compare slot holds an STL, its own
 * conditions and its own solve — there is nothing else a slot can be showing,
 * so no rule in this module has to speak about a saved run. (The roster that
 * used to live here — records, their storage, the de-dup layer — was removed:
 * Compare is two live slots over one shared water surface, and nothing in it
 * outlives a reload.)
 *
 * Four of these rules are claims the UI repeats, and each was wrong in a way a
 * browser check would not catch:
 *
 *  1. The APPLIED heel (`slotConditions`). The home tab has always solved
 *     `showHeelInput ? inputs.heelDeg : 0` — the slider's value is a leftover
 *     while the toggle is off, and an applied angle only while it is on. The
 *     slot panel had no such rule, so editing the weight with the toggle off
 *     silently re-applied an angle the UI said was not applied, and the slot
 *     solved heeled while the panel claimed upright.
 *  2. The Live claim and the stale marker (`sameSlotInputs`,
 *     `liveAnswerIsCurrent`, `columnIsStale`). A live result answers to the
 *     conditions it was solved at, so "Live — solved at the conditions above"
 *     may only be made while those agree with the ones now on screen, and a
 *     column whose conditions have moved on has to SAY so.
 *  3. The overlay caption (`compareOverlayCaption`). It claimed "Both hulls sit
 *     on one shared waterline" over an overlay that could hold one hull, or
 *     none. It is built from the same two facts the stage draws from — an STL in
 *     memory, and a result to pose it with — so the sentence cannot drift from
 *     the picture.
 *  4. The AVS cell (`avsCellText`). It read "not within 0°" for a curve that
 *     was never sampled, which is a stability claim about a sweep that never
 *     ran.
 *
 * Layering: the imports are the `GzMarks` and `WaterKind` types (erased at
 * compile time), the four value predicates and the two heel bounds from
 * `inputs.ts`, and the two display steps from `units.ts`. Framework-free, so
 * the suites run in Node with no browser shims.
 */

import { fmt } from './format'
import type { GzMarks } from './gz-marks'
import type { WaterKind } from './hydrostatics'
import {
  HEEL_MAX,
  HEEL_MIN,
  heelUsable,
  kgUsable,
  lcgUsable,
  rangeClauses,
  weightUsable,
} from './inputs'
import type { UnitSystem } from './settings'
import { LENGTH_DISPLAY_STEP_MM, MASS_DISPLAY_STEP_KG } from './units'

/** One slot's conditions. Heel 0 is upright; + heels the −Y side down. */
export interface SlotInputs {
  weightKg: number
  /** Longitudinal centre of gravity, % of LWL from the bow. */
  lcgPctLwl: number
  /** Height of the centre of gravity above the keel, mm — never an absolute Z. */
  kgMm: number
  heelDeg: number
  /**
   * The water the hull floats in — a CONDITION, like the heel, not a display
   * preference: salt water floats the same mass shallower, so the same run in
   * salt is a DIFFERENT answer from the same run in fresh even at identical
   * numbers. That is why `sameSlotInputs` compares it, and why the global
   * setting only ever reaches an EMPTY slot: a slot that has a water keeps it.
   */
  water: WaterKind
}

/** The three numeric conditions a slot's form holds; the heel rule is separate. */
export interface SlotNumericInputs {
  weightKg: number
  lcgPctLwl: number
  kgMm: number
}

/**
 * The conditions a slot actually SOLVES at: the numeric fields as typed, the
 * APPLIED heel, and the water the slot is floating in.
 *
 * The heel slider and its toggle are two different things, and the home tab
 * (`App.tsx`) has always applied the rule `showHeelInput ? inputs.heelDeg : 0`
 * - the slider's value is a LEFTOVER while the toggle is off, and an applied
 * angle only while it is on. The rule lives here so the slot panel cannot
 * express the wrong one: a numeric edit used to emit the slider's raw value,
 * so editing the weight with the toggle off silently re-applied an angle the
 * panel said was not applied, and the slot then solved heeled while the UI
 * claimed upright.
 *
 * `water` is the FOURTH, TRAILING parameter and is carried through untouched:
 * it is a condition the panel never derives — a slot's water is its own, seeded
 * from the global setting while the slot is empty — so the rule here is "put it
 * on the set", exactly like the numeric fields.
 */
export function slotConditions(
  numeric: SlotNumericInputs,
  showHeel: boolean,
  heelDeg: number,
  water: WaterKind,
): SlotInputs {
  return { ...numeric, heelDeg: showHeel ? heelDeg : 0, water }
}

/**
 * True when two condition sets are the SAME solve.
 *
 * A live result answers to the conditions it was solved at, and the panel's
 * "Live — solved at the conditions above" claim and the table's "(re-solving)"
 * marker are both derived from this pair: the result's own conditions against
 * the ones now on screen. Comparing the fields being typed into instead would
 * let a stale answer describe itself as current.
 *
 * Water is compared like the heel: it changes the answer (a denser water
 * floats the same mass shallower), so an answer solved in fresh is NOT an
 * answer to the same conditions in salt, and the Live claim and the stale
 * marker must both move when only it changes.
 *
 * The WEIGHT and KG fields are compared to one DISPLAY STEP (`units.ts`), not
 * bit-for-bit. A typed field is the DISPLAY SPELLING of its number: it carries
 * one decimal, so a round trip through a field - 75 kg typed as `165.3` lb and
 * lifted back, 280 mm typed as `11.0` in and lifted back - drifts by at most
 * one step, and a difference inside a step cannot be told apart by the display
 * that produced it. Holding those to `===` made the round trip look like a
 * condition change: the Live badge and the "(re-solving)" marker would fire on
 * a units switch over numbers that read identically on screen, and a task that
 * only re-spells a field would spend a worker run and raise a stale marker.
 *
 * It is a DISPLAY tolerance, not a solver one: the solver keeps its own
 * resolution, and `conditionsDiffer` - the table's note about two columns -
 * stays EXACT and is deliberately untouched, because it names differences and
 * has no round-trip wobble to absorb.
 *
 * Each bound is the WIDER of the two systems' display steps (0.1 kg against
 * 0.1 lb, 2.54 mm against 0.1 mm): the comparison is between two SlotInputs
 * and carries no session unit, so one bound has to cover an imperial round
 * trip in a metric session and the reverse. The MASS bound also sits below the
 * Difference block's SIGNIFICANT band (0.5, which bounds its length rows
 * too), so the two gates cannot disagree about whether a mass difference
 * matters. The LENGTH bound claims no such match - 2.54 mm is above the length
 * SIGNIFICANT - because it is a round-trip cover, not a significance statement:
 * a length difference inside it either left the display through a field round
 * trip, or it is mid-solve, where the in-flight flag already raises the stale
 * marker on its own.
 */
export function sameSlotInputs(a: SlotInputs, b: SlotInputs): boolean {
  return (
    Math.abs(a.weightKg - b.weightKg) <= MASS_DISPLAY_STEP_KG &&
    a.lcgPctLwl === b.lcgPctLwl &&
    Math.abs(a.kgMm - b.kgMm) <= LENGTH_DISPLAY_STEP_MM &&
    a.heelDeg === b.heelDeg &&
    a.water === b.water
  )
}

/**
 * Are these conditions inside the form's gate?
 *
 * The four bounds the home form's Calculate button refuses past, so a slot can
 * never solve at a weight, LCG, KG or heel the Analyze tab would not accept.
 * The water is not a bound: it is a choice, and an empty slot follows the
 * global setting while a slot with a water keeps its own.
 *
 * A slot's solve effect reads THIS rather than the message below, because
 * "stop solving" is a fact about the numbers and needs no unit to state it.
 */
export function inputsUsable(inputs: SlotInputs): boolean {
  return (
    weightUsable(inputs.weightKg) &&
    lcgUsable(inputs.lcgPctLwl) &&
    kgUsable(inputs.kgMm) &&
    heelUsable(inputs.heelDeg)
  )
}

/**
 * The form's own gate, as the message a slot's panel shows.
 *
 * `inputsUsable` answers whether a slot may solve; this answers what to TELL
 * the user when it may not, in the session's own unit through `rangeClauses` -
 * the same clauses `parseInputs` uses, so the home form and a slot cannot
 * disagree about the rules or about the unit they quote them in. The order is
 * the form's own: weight, then LCG, then KG, then heel.
 *
 * It is derived per RENDER, never stored in the slot. A stored copy kept the
 * spelling it was written in until the next solve ran - the one deliberately
 * stale line in the tab, while the fields beside it re-spelled on the spot -
 * so the band is read from the conditions now on screen.
 */
export function inputsProblem(inputs: SlotInputs, units: UnitSystem): string | null {
  const clauses = rangeClauses(units)
  if (!weightUsable(inputs.weightKg)) return clauses.weight
  if (!lcgUsable(inputs.lcgPctLwl)) return clauses.lcg
  if (!kgUsable(inputs.kgMm)) return clauses.kg
  if (!heelUsable(inputs.heelDeg)) return `Heel must be ${HEEL_MIN}–${HEEL_MAX}°.`
  return null
}

/**
 * Is the live answer an answer to THESE conditions?
 *
 * A live result belongs to the conditions it was solved at, so a claim like
 * "Live — solved at the conditions above" may only be made while the two
 * agree: after an edit the panel re-renders once with the new conditions and
 * the old answer, and the claim would be a lie for that frame.
 *
 * `liveInputs` is null exactly when there is no live answer, so it carries
 * both facts and the panel cannot get the pairing wrong.
 */
export function liveAnswerIsCurrent(liveInputs: SlotInputs | null, shown: SlotInputs): boolean {
  return liveInputs !== null && sameSlotInputs(liveInputs, shown)
}

/**
 * Is this column's displayed answer out of date with its own conditions?
 *
 * Two ways to be out of date, and the table says so in both: a re-solve is in
 * flight, or the conditions have moved on and the new solve has not answered
 * yet (the ~300 ms debounce, and the frame before the solver even starts).
 * The test is the LIVE answer's own conditions against the slot's current
 * ones — never the numbers being typed into, which are the slot's `inputs`.
 */
export function columnIsStale(
  liveInputs: SlotInputs | null,
  solving: boolean,
  inputs: SlotInputs,
): boolean {
  if (liveInputs === null) return false
  if (solving) return true
  return !sameSlotInputs(liveInputs, inputs)
}

/**
 * Human labels for the conditions two slots differ in — the table's
 * "these two run at different conditions" note names them. Empty when the
 * slots are directly comparable, which is the state the note should not
 * appear in (a flags-free comparison at the same conditions is the default
 * reading of the table).
 */
export function conditionsDiffer(a: SlotInputs, b: SlotInputs): string[] {
  const labels: string[] = []
  if (a.weightKg !== b.weightKg) labels.push('weight')
  if (a.lcgPctLwl !== b.lcgPctLwl) labels.push('LCG')
  if (a.kgMm !== b.kgMm) labels.push('KG')
  if (a.heelDeg !== b.heelDeg) labels.push('heel')
  if (a.water !== b.water) labels.push('water')
  return labels
}

// --- the display seams -------------------------------------------------------

/**
 * The angle-of-vanishing-stability cell: what the comparison table says about
 * a curve, in words that do not claim more than the curve carries.
 *
 * Three states, and the old cell conflated two of them:
 *
 *   1. **No samples at all** — a curve with nothing in it. There is no curve
 *      to read, so the cell is an em dash. "not within 0°" (what the old cell said) is a STABILITY claim
 *      about a sweep that never ran.
 *   2. **Sampled, but never a positive arm** — the curve was measured and the
 *      hull never righted itself. That is its own sentence, and it is not the
 *      same as "we never looked".
 *   3. **Sampled and still positive at its last sample** — the sweep went as
 *      far as the curve does and the arm never came back to zero, so the cell
 *      says HOW FAR it went.
 */
export function avsCellText(marks: GzMarks): string {
  if (marks.sampleCount === 0) return '—'
  if (marks.avsDeg !== null) return `${fmt(marks.avsDeg)}°`
  if (marks.gzMax === null) return 'no positive arm'
  return `not within ${fmt(marks.maxHeelDeg)}°`
}

/**
 * What one slot contributes to the overlay.
 *
 * The overlay draws a hull only when the slot holds BOTH an STL and a result
 * to pose it with — and with the roster gone, a result in a slot is always
 * that slot's OWN live solve, so a drawn hull is always the solved hull. The
 * two states below are all there is to say.
 */
export type CompareOverlaySlot =
  /** Nothing in the slot: no STL, no numbers. */
  | 'empty'
  /** An STL is in memory but no solve has landed yet: nothing is drawn. */
  | 'loaded'
  /** An STL and ITS OWN solve: the hull is drawn on the shared surface. */
  | 'shown'

export interface CompareOverlayState {
  a: CompareOverlaySlot
  b: CompareOverlaySlot
}

/**
 * The caption under the overlay — one sentence about what is actually on
 * screen.
 *
 * The caption used to claim "Both hulls sit on one shared waterline" over an
 * overlay that could hold one hull or none, and a hull that was loaded but not
 * solved yet simply did not appear, with nothing on screen saying why. The
 * states are the facts the overlay itself is built from, so the sentence cannot
 * drift from the picture.
 *
 * The shared-waterline line belongs to two SOLVED hulls and to nothing else.
 */
export function compareOverlayCaption(state: CompareOverlayState): string {
  const slots: Array<{ label: 'A' | 'B'; view: CompareOverlaySlot }> = [
    { label: 'A', view: state.a },
    { label: 'B', view: state.b },
  ]
  const shown = slots.filter((slot) => slot.view === 'shown')
  if (shown.length === 2) {
    return 'Both hulls sit on one shared waterline — the deeper hull floats lower.'
  }
  const sentences: string[] = []
  if (shown.length === 1) sentences.push('One hull is solved.')
  for (const slot of slots) {
    if (slot.view === 'shown') continue
    if (slot.view === 'empty') {
      // Worth saying only when there is something else to compare with.
      if (slots.some((other) => other.view !== 'empty')) {
        sentences.push(`Load an STL into Slot ${slot.label} to compare it.`)
      }
      continue
    }
    sentences.push(`Slot ${slot.label}'s STL is loaded but not drawn yet.`)
  }
  if (sentences.length === 0) return 'Load an STL into a slot to compare hulls.'
  return sentences.join(' ')
}
