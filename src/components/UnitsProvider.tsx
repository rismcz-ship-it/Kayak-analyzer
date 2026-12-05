import { createContext, type ReactNode, useContext, useMemo } from 'react'
import type { UnitSystem } from '../lib/settings'
import { areaMm2, areaSpec, lengthMm, massKg, volumeLiters } from '../lib/units'

/**
 * The session's unit system, and the readouts bound to it.
 *
 * Everything numerical in this app is millimetres, kilograms and litres — the
 * STL, the solver and the published baseline all speak them — so a unit system
 * is a SPELLING of a number and never a second measurement of it. That is why
 * the readouts are bound here rather than each component choosing its own: one
 * panel converting a draft and not its freeboard is two answers for one hull,
 * and nothing on screen would show the difference.
 *
 * The five formatters are the `units.ts` helpers with the session's unit
 * already applied, so a component calls `lengthMm(draftMm)` and cannot format a
 * number in one system and label it in another. Each takes the same optional
 * `digits` the helper does, because a readout occasionally wants more than the
 * default one — `areaSpec` carries a default of its own per branch (m² at
 * three, in² at two), which is the helper's business and not the caller's.
 */
export interface SessionUnits {
  units: UnitSystem
  lengthMm: (v: number, digits?: number) => string
  massKg: (v: number, digits?: number) => string
  volumeLiters: (v: number, digits?: number) => string
  areaMm2: (v: number, digits?: number) => string
  areaSpec: (v: number, digits?: number) => string
}

/**
 * Metric is the fallback, not a value that has to be passed: the specs, the
 * solver and the published baseline are all metric, so a component rendered
 * outside a provider — a test rendering one in isolation, a panel mounted
 * before the shell — reads metric rather than reading nothing at all. An
 * unmounted unit system must not change a number.
 */
const METRIC_UNITS: SessionUnits = {
  units: 'metric',
  lengthMm: (v, digits) => lengthMm(v, 'metric', digits),
  massKg: (v, digits) => massKg(v, 'metric', digits),
  volumeLiters: (v, digits) => volumeLiters(v, 'metric', digits),
  areaMm2: (v, digits) => areaMm2(v, 'metric', digits),
  areaSpec: (v, digits) => areaSpec(v, 'metric', digits),
}

const UnitsContext = createContext<SessionUnits>(METRIC_UNITS)

/**
 * Mounted once, in the app shell, inside `<main>` and around the three tab
 * panes:
 * every readout below it reads the same unit system, and a hidden pane's chart
 * does not re-render on unrelated state.
 *
 * The context value is memoized per `units`, so a units change re-renders the
 * readouts and nothing else — there is no second source of truth for the unit
 * and therefore nothing that can disagree with it.
 */
export function UnitsProvider({ units, children }: { units: UnitSystem; children: ReactNode }) {
  const value = useMemo<SessionUnits>(
    () => ({
      units,
      lengthMm: (v, digits) => lengthMm(v, units, digits),
      massKg: (v, digits) => massKg(v, units, digits),
      volumeLiters: (v, digits) => volumeLiters(v, units, digits),
      areaMm2: (v, digits) => areaMm2(v, units, digits),
      areaSpec: (v, digits) => areaSpec(v, units, digits),
    }),
    [units],
  )
  return <UnitsContext.Provider value={value}>{children}</UnitsContext.Provider>
}

/** The bound readouts, and the unit system they are bound to. */
export function useUnits(): SessionUnits {
  return useContext(UnitsContext)
}
