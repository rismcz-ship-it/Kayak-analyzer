/**
 * The stamp on the last solve: what it says about the answer on screen, and
 * which water that answer was solved in.
 *
 * Both exports are pure derivations over ONE piece of state — the `SlotInputs`
 * the last completed solve actually consumed — and neither stores anything.
 * There is no timestamp, no "dirty" flag and no event log: the app holds the
 * conditions it solved at, compares them with the ones now on screen, and that
 * is the whole mechanism. A flag written at edit time would have to be cleared
 * everywhere else the result moves, and the one place it would be forgotten is
 * the one where a stale answer goes on looking current.
 *
 * Two rules hold this module together, both from the design spec:
 *
 *  1. **The tolerance is INHERITED, never re-typed.** `calculateLook` delegates
 *     to `sameSlotInputs` (`lib/compare.ts`) and writes no comparison of its
 *     own, so the flag tolerates exactly the one-display-step drift the Compare
 *     tab's "Live" badge and "(re-solving)" marker tolerate. A second tolerance
 *     typed here would drift from that one, and the two surfaces would then
 *     disagree about whether the same numbers are out of date.
 *
 *  2. **There is NO mesh term.** A mesh load already blanks the result
 *     (`handleLoaded` in `App.tsx`), so a stale answer can never survive one —
 *     which is why every `setTrimResult(null)` site clears the stamp beside it.
 *     Comparing geometry would also mean comparing hashes the page cannot
 *     always produce (a plain-HTTP origin has no `crypto.subtle`, so the hash is
 *     empty there), a second and worse answer to a question the result state
 *     already answers.
 *
 * **A units change cannot fire the flag, and that is structural rather than
 * checked.** `SlotInputs` carries the five conditions a solve consumes and
 * nothing else: no unit system, because storage, the solver and a run's
 * conditions are mm/kg in every session and the unit system only re-spells the
 * field.
 * Re-spelling a field parses back to within one display step, so the inherited
 * tolerance covers the round trip — `verify-analysis-currency.ts` asserts both
 * halves (the field set has no unit field; a metric→imperial→metric round trip
 * of every number still reads `'current'`). **A field added to `SlotInputs` that
 * a units change can move would break that rule**, so any new field is either
 * unit-free or outside this comparison.
 *
 * Layering: one type, one predicate, one constant and one `WaterKind` —
 * framework-free, so the suite runs in Node with no browser shims.
 */

import { type SlotInputs, sameSlotInputs } from './compare'
import { WATER_DENSITY_KG_PER_M3, type WaterKind } from './hydrostatics'

/**
 * The Calculate button's look, on the axis `disabled` does not touch.
 *
 * `disabled` stays exactly `!canCalculate` in the component — a hull with open
 * edges or a bad number is genuinely unpickable, and that never depended on
 * whether the answer on screen was current. This is the OTHER axis: what the
 * button says about the answer beside it. `'stale'` and `'current'` are the two
 * answers; `'off'` is the absence of an answer (nothing solved yet, or an
 * incomplete form), which is why it renders exactly like today's button.
 */
export type CalculateLook = 'stale' | 'current' | 'off'

/**
 * Is the result on screen an answer to the conditions now on screen?
 *
 * `solved` is null when no result is on screen (nothing has been solved, the
 * mesh was reloaded, or the last run errored) and `current` is null when the
 * form is incomplete — an empty field is not a condition, so there is nothing
 * to be current against and the answer is `'off'` rather than `'stale'`.
 *
 * Everything else falls out of `sameSlotInputs`, which is where the weight/KG
 * display-step tolerance, the exact LCG/heel/water comparison and the applied
 * heel all live. This function adds no arithmetic of its own.
 */
export function calculateLook(
  current: SlotInputs | null,
  solved: SlotInputs | null,
): CalculateLook {
  if (solved === null || current === null) return 'off'
  return sameSlotInputs(solved, current) ? 'current' : 'stale'
}

/**
 * The one line that says which water the numbers on screen were solved in.
 *
 * A result whose water cannot be read is a result nobody can reproduce: the
 * same hull at the same weight sits shallower in salt, so "75 kg, 52%" is a
 * different answer in the two waters. The design puts this line on the results
 * panel and reads it from the SAME stamp the flag uses, so there is no new field
 * on `TrimSolveResult` and no second place for the water to be read from.
 *
 * The density is quoted from `WATER_DENSITY_KG_PER_M3` and never typed, and ρ is
 * the Greek small letter rho (U+03C1), written as the character: the escape
 * `\u03c1` would render identically and read as a typo to nobody.
 */
export function waterStampLine(water: WaterKind): string {
  return water === 'salt'
    ? `Solved in salt water, ρ ${WATER_DENSITY_KG_PER_M3.salt}`
    : 'Solved in fresh water'
}
