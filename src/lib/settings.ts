/**
 * The settings bag: the things a user sets once and forgets — water, units,
 * default conditions and the models folder. `AppShell` reads it once at mount
 * and writes it through on every change (no Save button), through the same
 * storage the home form's own keys use; this module owns the key, the
 * validation and the defaults, so `tests/verify-settings.ts` can reach all
 * three the way `verify-inputs.ts` reaches its own.
 *
 * One rule holds the module together, and it is the same one
 * `inputs.ts` states: the FORM and the RESTORE share one gate. The default
 * conditions are judged by the very predicates `parseInputs` judges a form
 * with (`weightUsable` / `lcgUsable` / `kgUsable`), so a stored default the
 * form would reject — a weight of 0, a KG above the ceiling — can never boot
 * the app with Calculate permanently disabled.
 *
 * Water is stored as a KIND, never as a density. The single volume<->mass
 * conversion in `src/` is `mm3PerKgFor` in the solver; a density number
 * written here would be a second one, free to drift from it. A caller turns
 * the kind into arithmetic with `WATER_DENSITY_KG_PER_M3`, beside the solver.
 *
 * Layering, stated so it is not a surprise: the imports are the type
 * `StorageReader`, the three predicates and one value, `DEFAULT_KG_MM`, from
 * `./inputs` and `./hydrostatics` — so loading this module loads the solver
 * graph, exactly as `inputs.ts` already does. Both are framework-free, so the
 * suite still runs in Node with no browser shims.
 */

import { DEFAULT_KG_MM, type WaterKind } from './hydrostatics'
import type { StorageReader } from './inputs'
import { kgUsable, lcgUsable, weightUsable } from './inputs'

/** The unit systems a session can read and be told in. */
export type UnitSystem = 'metric' | 'imperial'

/**
 * The themes the app can wear. `dark` is the palette `index.css` ships with;
 * `black` re-states the same neutral scale darker for OLED-style displays
 * (`:root[data-theme='black']`), leaving the accent and semantic colours alone
 * so every contrast pair the palette passed still holds.
 */
export type ThemeKind = 'dark' | 'black'

/**
 * The starting values for a new session and each empty Compare slot, and the
 * values pushed live into the Analyze form and both Compare slots the moment
 * they are edited in Settings. A Compare slot re-solves at them through its
 * own debounce; Analyze's last result is marked out of date until Calculate.
 */
export interface DefaultConditions {
  weightKg: number
  lcgPctLwl: number
  kgMm: number
}

export interface AppSettings {
  water: WaterKind
  units: UnitSystem
  defaults: DefaultConditions
  /** Solely the native STL dialog's defaultPath. Empty until set. */
  modelsPath: string
  /** Appearance → the theme. */
  theme: ThemeKind
  /** Appearance → suppress interface transitions and animation. */
  reduceMotion: boolean
}

/** Versioned so a future schema change can tell its own entries apart. */
export const SETTINGS_STORAGE_KEY = 'kayak-analyzer.settings.v1'

/**
 * The frozen default bag: fresh water, metric, 75 kg, LCG 52 %, KG 280 mm,
 * no models path — because that is what keeps the published baseline
 * (bounds `2714.4 × 613.1 × 325.1` mm, trim `+3.60°`, LCB–LCG `1.68` mm,
 * freeboards `222.2 / 22.3` mm) reachable with no argument passed.
 */
export const DEFAULT_SETTINGS: AppSettings = {
  water: 'fresh',
  units: 'metric',
  defaults: { weightKg: 75, lcgPctLwl: 52, kgMm: DEFAULT_KG_MM },
  modelsPath: '',
  theme: 'dark',
  reduceMotion: false,
}

/** The only strings each enum field accepts — an explicit list, not truthiness. */
const WATERS: readonly string[] = ['fresh', 'salt']
const UNITS: readonly string[] = ['metric', 'imperial']
const THEMES: readonly string[] = ['dark', 'black']

function isWaterKind(value: unknown): value is WaterKind {
  return typeof value === 'string' && WATERS.includes(value)
}

function isUnitSystem(value: unknown): value is UnitSystem {
  return typeof value === 'string' && UNITS.includes(value)
}

function isThemeKind(value: unknown): value is ThemeKind {
  return typeof value === 'string' && THEMES.includes(value)
}

/** `Object`s only: an array or a primitive is not a stored record. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Read the stored bag once. Anything untrustworthy — no storage at all (or
 * one that throws on access), malformed JSON, a value out of today's range,
 * a value of the wrong type — falls back PER FIELD, and a throw falls back
 * entirely. A stored value the current rules reject is not better than the
 * default, and a note written into the browser's storage must never stop the
 * app from booting: the same contract the inputs module keeps for every
 * storage-backed read it publishes.
 */
export function readAppSettings(read: StorageReader): AppSettings {
  let stored: Record<string, unknown> = {}
  try {
    const raw = read(SETTINGS_STORAGE_KEY)
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw)
      const asBag = asRecord(parsed)
      if (asBag !== null) stored = asBag
    }
  } catch {
    // Private mode, a disabled storage API, hand-edited JSON: keep the
    // defaults below instead of failing the boot.
  }
  const numIn = (
    bag: Record<string, unknown>,
    key: string,
    usable: (value: number) => boolean,
    fallback: number,
  ): number => {
    const value = bag[key]
    return typeof value === 'number' && Number.isFinite(value) && usable(value) ? value : fallback
  }
  const strIn = (bag: Record<string, unknown>, key: string, fallback: string): string => {
    const value = bag[key]
    return typeof value === 'string' ? value : fallback
  }
  const defaults = asRecord(stored.defaults) ?? {}
  return {
    water: isWaterKind(stored.water) ? stored.water : DEFAULT_SETTINGS.water,
    units: isUnitSystem(stored.units) ? stored.units : DEFAULT_SETTINGS.units,
    defaults: {
      weightKg: numIn(defaults, 'weightKg', weightUsable, DEFAULT_SETTINGS.defaults.weightKg),
      lcgPctLwl: numIn(defaults, 'lcgPctLwl', lcgUsable, DEFAULT_SETTINGS.defaults.lcgPctLwl),
      kgMm: numIn(defaults, 'kgMm', kgUsable, DEFAULT_SETTINGS.defaults.kgMm),
    },
    modelsPath: strIn(stored, 'modelsPath', DEFAULT_SETTINGS.modelsPath),
    theme: isThemeKind(stored.theme) ? stored.theme : DEFAULT_SETTINGS.theme,
    reduceMotion:
      typeof stored.reduceMotion === 'boolean'
        ? stored.reduceMotion
        : DEFAULT_SETTINGS.reduceMotion,
  }
}

/**
 * The record to persist. Written out as a literal rather than by
 * re-stringifying the caller's object, so the key order on disk is pinned
 * and no stray field can ride along into storage.
 */
export function encodeAppSettings(settings: AppSettings): string {
  return JSON.stringify({
    water: settings.water,
    units: settings.units,
    defaults: {
      weightKg: settings.defaults.weightKg,
      lcgPctLwl: settings.defaults.lcgPctLwl,
      kgMm: settings.defaults.kgMm,
    },
    modelsPath: settings.modelsPath,
    theme: settings.theme,
    reduceMotion: settings.reduceMotion,
  })
}
