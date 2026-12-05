/**
 * Unit conversion for every readout and, in Task 5, the parse edge: the three
 * factors are international DEFINITIONS, not measurements, so they are named
 * constants here instead of being typed into the call sites - a "0.4536"
 * spelled at one readout and a "0.45359237" at another is two weights for
 * one hull, and nothing on screen would show the difference.
 *
 * The area and volume figures are DERIVED from those three and never
 * re-declared: `areaMm2To` divides by the square of `MM_PER_INCH`, so a
 * fourth constant cannot drift from the first, and the suite recomputes the
 * square to prove it. Metric is the identity - the STL, the solver and the
 * published baseline all speak millimetres, so the app's own numbers are the
 * reference system and never a conversion of one.
 *
 * Each string helper is one line over its plain-number twin: `fmt` of the
 * converted number, then the unit's own suffix — `areaSpec` excepted, whose
 * metric branch is m² rather than the identity and whose two branches carry
 * their own default digits. `digits` is therefore the only rounding that
 * happens in this module, and there is exactly one arithmetic path to test.
 *
 * What is deliberately absent: a mm⁴ second moment and tonnes-per-centimetre
 * immersion are not US-customary figures, so they keep their metric label and
 * no converter is written for them. `tests/verify-units.ts` pins the module's
 * whole export surface so a helper cannot be added silently.
 */

import { fmt } from './format.js'
import type { UnitSystem } from './settings.js'

/** 1 inch = 25.4 mm exactly, by international definition since 1959. */
export const MM_PER_INCH = 25.4

/** 1 pound = 0.45359237 kg exactly, by the same definition. */
export const KG_PER_POUND = 0.45359237

/** 1 US gallon = 3.785411784 litres exactly - not the rounded 3.785. */
export const LITERS_PER_US_GALLON = 3.785411784

/**
 * Millimetres in a metre - the SI prefix, exact like the three above. It
 * exists for ONE readout: the two area rows report m², because a waterplane
 * area in mm² is a seven-digit number nobody reads. `areaSpec` below is the
 * only place that divides by its square, so no fourth conversion factor is
 * exported and none can drift.
 */
export const MM_PER_METRE = 1000

/**
 * Millimetres to the unit's own length. Metric is the identity: the solver,
 * the STL and the published baseline speak millimetres, so the app's own
 * numbers are the reference system.
 */
export function lengthMmTo(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v / MM_PER_INCH : v
}

/**
 * Kilograms to the unit's own mass, by the exact definition of the pound.
 */
export function massKgTo(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v / KG_PER_POUND : v
}

/**
 * Litres to the unit's own volume, by the exact definition of the US gallon.
 * Displacement is the readout a paddler compares between two hulls, so this
 * is the factor that must not be the familiar 3.785.
 */
export function volumeLitersTo(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v / LITERS_PER_US_GALLON : v
}

/**
 * Square millimetres to the unit's own area, by the SQUARE of the length
 * factor - computed here rather than read from a second constant, because a
 * `MM2_PER_INCH2` typed beside `MM_PER_INCH` is one more number free to
 * drift from it, and the suite recomputes the square to keep that honest.
 */
export function areaMm2To(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v / (MM_PER_INCH * MM_PER_INCH) : v
}

/**
 * One display step of a MASS field, in kilograms.
 *
 * A field spells its number at one decimal — the `digits = 1` default every
 * readout below uses — so a value that has been through a field quantum is
 * within half a step of what the user meant, and two such values within a
 * whole step. The wider of the two systems' steps is the bound that covers
 * both: 0.1 kg in metric against 0.1 lb = 0.045359237 kg in imperial.
 */
export const MASS_DISPLAY_STEP_KG = 0.1

/**
 * One display step of a LENGTH field, in millimetres: 0.1 mm in metric against
 * 0.1 in = 2.54 mm in imperial, so the inch is the binding one.
 */
export const LENGTH_DISPLAY_STEP_MM = 0.1 * MM_PER_INCH

/**
 * A number TYPED in the unit's own length, back into millimetres - the parse
 * edge Task 5 puts under every condition field. The inverse of `lengthMmTo`
 * over a factor that is exact by definition, which is why the round trip can
 * carry a stated bound instead of a measured one.
 */
export function lengthMmFrom(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v * MM_PER_INCH : v
}

/**
 * A number typed in the unit's own mass, back into kilograms - the same parse
 * edge for the weight field.
 */
export function massKgFrom(v: number, units: UnitSystem): number {
  return units === 'imperial' ? v * KG_PER_POUND : v
}

/**
 * A length readout: `fmt` of the number in the user's unit, then the unit's
 * own suffix, so a panel calls ONE function and cannot format a number in one
 * system and label it in another. Signed quantities use `signed` from
 * `format.ts` and then these suffixes, so no sign is added here.
 */
export function lengthMm(v: number, units: UnitSystem, digits = 1): string {
  return `${fmt(lengthMmTo(v, units), digits)} ${units === 'imperial' ? 'in' : 'mm'}`
}

/** A mass readout, one line over `massKgTo`. */
export function massKg(v: number, units: UnitSystem, digits = 1): string {
  return `${fmt(massKgTo(v, units), digits)} ${units === 'imperial' ? 'lb' : 'kg'}`
}

/** A volume readout, one line over `volumeLitersTo`. */
export function volumeLiters(v: number, units: UnitSystem, digits = 1): string {
  return `${fmt(volumeLitersTo(v, units), digits)} ${units === 'imperial' ? 'US gal' : 'L'}`
}

/** An area readout, one line over `areaMm2To`. */
export function areaMm2(v: number, units: UnitSystem, digits = 1): string {
  return `${fmt(areaMm2To(v, units), digits)} ${units === 'imperial' ? 'in²' : 'mm²'}`
}

/**
 * The two area rows, which report SQUARE METRES and square inches rather than
 * mm² and square inches: a waterplane area in mm² is a seven-digit number and
 * a wetted surface one is eight, and the one readout where the app's own unit
 * is not the readable one. Metric divides by the square of `MM_PER_METRE` and
 * reports three decimals; imperial takes the SAME area in square inches at
 * two, through `areaMm2To`'s own square. This is the only string helper whose
 * metric branch is not the identity, so the division lives here rather than at
 * the two call sites that wanted it.
 */
export function areaSpec(v: number, units: UnitSystem, digits?: number): string {
  return units === 'imperial'
    ? `${fmt(areaMm2To(v, units), digits ?? 2)} in²`
    : `${fmt(v / (MM_PER_METRE * MM_PER_METRE), digits ?? 3)} m²`
}
