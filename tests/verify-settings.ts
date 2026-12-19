// The settings bag: water, units, default conditions, models path.
//
// Why this suite exists: the settings used to be literals inside the
// component and nothing in `tests/` reached them. `settings.ts` is the storage
// bag beside `compare.ts` — and since the inputs stopped persisting, it holds
// the app's ONLY durable conditions, so it carries the same gate the other
// bags do. Three failure modes from this repo's own history are pinned here,
// all able to return silently:
//
//  1. A HOSTILE BAG MUST NOT STOP THE BOOT. Absent key, malformed JSON, a
//     wrong-typed entry, a reader that throws: every one degrades to
//     `DEFAULT_SETTINGS`. This bag is now the app's only durable conditions
//     store, so a launch that reads it must always be able to start.
//
//  2. DEGRADATION IS PER FIELD, NOT WHOLESALE. A stored `water: 'brine'`
//     must not also reset the user's units, defaults or models path - a
//     single bad key is one bad key.
//
//  3. THE DEFAULTS SHARE THE FORM'S OWN GATE. `weightUsable` / `lcgUsable` /
//     `kgUsable` are the predicates `parseInputs` judges a form with, so a
//     stored `defaults.weightKg` of 0 - which the form rejects - can never
//     boot the app with Calculate permanently disabled.
//
// The bag stores a water KIND, never a density: the single volume<->mass
// conversion is `mm3PerKgFor` in the solver, and a density number written
// here would be a second one, free to drift from it. Section 6 pins that.
//
// What this suite does NOT cover, and says so rather than pretending: the
// JSX. The Settings page, its dropdowns and the write-through effect live in
// React inside `App.tsx`; they stay covered by typecheck, `biome check` and a
// read-through, exactly as `verify-inputs.ts` frames its own boundaries.
//
// Run: npm.cmd exec -- tsx tests/verify-settings.ts

import { DEFAULT_KG_MM } from '../src/lib/hydrostatics.js'
import {
  kgUsable,
  lcgUsable,
  parseInputs,
  type StorageReader,
  weightUsable,
} from '../src/lib/inputs.js'
import {
  type AppSettings,
  DEFAULT_SETTINGS,
  type DefaultConditions,
  encodeAppSettings,
  readAppSettings,
  SETTINGS_STORAGE_KEY,
} from '../src/lib/settings.js'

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

/** A reader that answers from a literal bag of stored JSON strings. */
function storage(payloads: Record<string, string | null>): (key: string) => string | null {
  return (key) => (key in payloads ? payloads[key] : null)
}

/**
 * A store holding exactly one payload under the settings key: a record to
 * stringify (as the app's write-through effect writes it), the JSON text
 * itself, or nothing at all.
 */
function oneStore(
  payload: Record<string, unknown> | string | null,
): (key: string) => string | null {
  const text = payload === null || typeof payload === 'string' ? payload : JSON.stringify(payload)
  return storage({ [SETTINGS_STORAGE_KEY]: text })
}

/** A settings read from a stored bag, so the cases below read as data. */
function settingsIn(payload: Record<string, unknown> | string | null): AppSettings {
  return readAppSettings(oneStore(payload))
}

/** Parse a written payload the way the app's next boot will read it. */
function record(payloadText: string): Record<string, unknown> {
  return JSON.parse(payloadText) as Record<string, unknown>
}

/** A deep compare over the JSON-shaped values the bag holds. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a as Record<string, unknown>)
  const otherKeys = Object.keys(b as Record<string, unknown>)
  if (keys.length !== otherKeys.length) return false
  return keys.every((key) =>
    deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/** A read that reports whether the throw escaped instead of being caught. */
function captureRead(read: StorageReader): { threw: boolean; settings: AppSettings | null } {
  try {
    return { threw: false, settings: readAppSettings(read) }
  } catch {
    return { threw: true, settings: null }
  }
}

/** The store as the app drives it: `write` records, `read` answers the bag. */
function recordingStore(): {
  bag: Record<string, string>
  writes: Array<{ key: string; value: string }>
  read: StorageReader
  write: (key: string, value: string) => void
} {
  const bag: Record<string, string> = {}
  const writes: Array<{ key: string; value: string }> = []
  return {
    bag,
    writes,
    read: (key) => bag[key] ?? null,
    write: (key, value) => {
      bag[key] = value
      writes.push({ key, value })
    },
  }
}

/** The frozen default bag, written out as a literal rather than referenced. */
function freshBag(): AppSettings {
  return {
    water: 'fresh',
    units: 'metric',
    defaults: { weightKg: 75, lcgPctLwl: 52, kgMm: DEFAULT_KG_MM },
    modelsPath: '',
    theme: 'dark',
    reduceMotion: false,
  }
}

/** A stored bag whose three valid fields prove the rest were kept. */
function validElsewhere(): Record<string, unknown> {
  return {
    units: 'imperial',
    defaults: { weightKg: 88, lcgPctLwl: 41, kgMm: 310 },
    modelsPath: 'C:/Users/Richard/models',
    theme: 'black',
    reduceMotion: true,
  }
}

// --- 1. DEFAULT_SETTINGS and the key — the frozen spec stays reachable -----

console.log('=== 1. DEFAULT_SETTINGS — what keeps the baseline reachable ===')
check(
  SETTINGS_STORAGE_KEY === 'kayak-analyzer.settings.v1',
  'the storage key is versioned',
  SETTINGS_STORAGE_KEY,
)
check(
  DEFAULT_KG_MM === 280,
  'the solver KG default is the documented 280 mm',
  String(DEFAULT_KG_MM),
)
check(deepEqual(DEFAULT_SETTINGS, freshBag()), 'the default bag is the literal one')
check(DEFAULT_SETTINGS.water === 'fresh', 'fresh water is the default — the pinned baseline')
check(DEFAULT_SETTINGS.units === 'metric', 'metric is the default — lengths stay mm')
check(DEFAULT_SETTINGS.defaults.weightKg === 75, '75 kg is the default weight')
check(DEFAULT_SETTINGS.defaults.lcgPctLwl === 52, '52 % is the default LCG')
check(DEFAULT_SETTINGS.defaults.kgMm === DEFAULT_KG_MM, 'the default KG is the solver default')
check(DEFAULT_SETTINGS.modelsPath === '', 'no models path until one is set')
check(DEFAULT_SETTINGS.theme === 'dark', 'the dark theme is the default')
check(DEFAULT_SETTINGS.reduceMotion === false, 'motion is on by default')
check(
  deepEqual(DEFAULT_SETTINGS.defaults, { weightKg: 75, lcgPctLwl: 52, kgMm: 280 }),
  'the default conditions are asserted without leaning on the solver constant',
)

// --- 2. readAppSettings — nothing untrustworthy may stop the boot -----------

console.log('\n=== 2. readAppSettings — hostile storage degrades to the defaults ===')
const absent = readAppSettings(oneStore(null))
check(deepEqual(absent, DEFAULT_SETTINGS), 'an absent key restores the defaults')
check(
  absent !== DEFAULT_SETTINGS,
  'and a fresh object, so a caller cannot corrupt the next boot',
  `${String(absent === DEFAULT_SETTINGS)}`,
)
const firstRead = readAppSettings(oneStore(null))
const secondRead = readAppSettings(oneStore(null))
check(firstRead !== secondRead, 'two reads are two objects, not one shared bag')

const malformed = readAppSettings(storage({ [SETTINGS_STORAGE_KEY]: '{not json' }))
check(deepEqual(malformed, DEFAULT_SETTINGS), 'malformed JSON falls back entirely')

const primitive = readAppSettings(oneStore('42'))
check(deepEqual(primitive, DEFAULT_SETTINGS), 'a JSON primitive is not a stored bag')
const jsonNull = readAppSettings(oneStore('null'))
check(deepEqual(jsonNull, DEFAULT_SETTINGS), 'a JSON null is not a stored bag')
const jsonArray = readAppSettings(oneStore('[]'))
check(deepEqual(jsonArray, DEFAULT_SETTINGS), 'a JSON array is not a stored bag')
const jsonBoolean = readAppSettings(oneStore('true'))
check(deepEqual(jsonBoolean, DEFAULT_SETTINGS), 'a JSON boolean is not a stored bag')
const emptyBag = readAppSettings(oneStore('{}'))
check(deepEqual(emptyBag, DEFAULT_SETTINGS), 'an empty object is the defaults')
check(
  deepEqual(readAppSettings(storage({ 'some.other.key': '{"water":"salt"}' })), DEFAULT_SETTINGS),
  'another key in the bag is not read as settings',
)

// A JSON number that parses to Infinity: `1e999` is legal JSON, so without a
// `Number.isFinite` guard a stored payload could hand the defaults an Infinity.
const infinite = readAppSettings(
  storage({ [SETTINGS_STORAGE_KEY]: '{"defaults":{"weightKg":1e999,"lcgPctLwl":52,"kgMm":280}}' }),
)
check(
  infinite.defaults.weightKg === 75,
  'a stored Infinity falls back to the default',
  String(infinite.defaults.weightKg),
)

// --- 3. readAppSettings — per field, not wholesale -------------------------

console.log('\n=== 3. readAppSettings — one bad field is one bad field ===')
const brine = settingsIn({ ...validElsewhere(), water: 'brine' })
check(brine.water === 'fresh', "water 'brine' is not a water", String(brine.water))
check(brine.units === 'imperial', 'a bad water keeps the units', String(brine.units))
check(brine.defaults.weightKg === 88, 'a bad water keeps the default weight')
check(brine.modelsPath === 'C:/Users/Richard/models', 'a bad water keeps the models path')

const emptyWater = settingsIn({ ...validElsewhere(), water: '' })
check(
  emptyWater.water === 'fresh',
  'an empty water string is not a water — truthiness is not the test',
)
const numericWater = settingsIn({ ...validElsewhere(), water: 42 })
check(numericWater.water === 'fresh', 'a number is not a water', String(numericWater.water))
const capitalWater = settingsIn({ ...validElsewhere(), water: 'Salt' })
check(
  capitalWater.water === 'fresh',
  'the water check is case-sensitive',
  String(capitalWater.water),
)
const nullWater = settingsIn({ ...validElsewhere(), water: null })
check(nullWater.water === 'fresh', 'a null water falls back', String(nullWater.water))

const cubits = settingsIn({ water: 'salt', ...validElsewhere(), units: 'cubits' })
check(cubits.water === 'salt', 'a bad units string keeps the water', String(cubits.water))
check(cubits.units === 'metric', "units 'cubits' is not a unit system", String(cubits.units))
check(
  cubits.defaults.kgMm === 310,
  'a bad units string keeps the default KG',
  String(cubits.defaults.kgMm),
)
const emptyUnits = settingsIn({ ...validElsewhere(), units: '' })
check(emptyUnits.units === 'metric', 'an empty units string is not a unit system')
const numericUnits = settingsIn({ ...validElsewhere(), units: 42 })
check(numericUnits.units === 'metric', 'a number is not a unit system', String(numericUnits.units))

const numericPath = settingsIn({ water: 'salt', ...validElsewhere(), modelsPath: 42 })
check(
  numericPath.modelsPath === '',
  'a number where the path belongs falls back',
  String(numericPath.modelsPath),
)
check(
  numericPath.units === 'imperial',
  'a bad models path keeps the units',
  String(numericPath.units),
)
const nullPath = settingsIn({ ...validElsewhere(), modelsPath: null })
check(nullPath.modelsPath === '', 'a null path falls back', String(nullPath.modelsPath))
const arrayPath = settingsIn({ ...validElsewhere(), modelsPath: ['C:/models'] })
check(arrayPath.modelsPath === '', 'an array where the path belongs falls back')

const pathKept = settingsIn({
  water: 'salt',
  units: 'metric',
  modelsPath: 'C:/Users/Richard/models',
})
check(
  pathKept.modelsPath === 'C:/Users/Richard/models',
  'a real path is kept verbatim',
  pathKept.modelsPath,
)

// Appearance fields: the theme is a closed set, reduceMotion is a real boolean.
const badTheme = settingsIn({ ...validElsewhere(), theme: 'light' })
check(badTheme.theme === 'dark', "theme 'light' is not a theme", String(badTheme.theme))
check(
  badTheme.reduceMotion === true,
  'a bad theme keeps reduceMotion',
  String(badTheme.reduceMotion),
)
check(badTheme.units === 'imperial', 'a bad theme keeps the units')
const emptyTheme = settingsIn({ ...validElsewhere(), theme: '' })
check(emptyTheme.theme === 'dark', 'an empty theme string falls back')
const numericTheme = settingsIn({ ...validElsewhere(), theme: 1 })
check(numericTheme.theme === 'dark', 'a number is not a theme', String(numericTheme.theme))
const stringMotion = settingsIn({ ...validElsewhere(), reduceMotion: 'true' })
check(
  stringMotion.reduceMotion === false,
  "reduceMotion is a boolean, not the string 'true'",
  String(stringMotion.reduceMotion),
)
check(stringMotion.theme === 'black', 'a bad reduceMotion keeps the theme')
const zeroMotion = settingsIn({ ...validElsewhere(), reduceMotion: 0 })
check(
  zeroMotion.reduceMotion === false,
  '0 is not a boolean reduceMotion',
  String(zeroMotion.reduceMotion),
)

// --- 4. readAppSettings — the defaults object, field by field --------------

console.log('\n=== 4. readAppSettings — the defaults degrade one field at a time ===')
const noDefaults = settingsIn({
  water: 'salt',
  units: 'imperial',
  modelsPath: 'C:/Users/Richard/models',
})
check(
  deepEqual(noDefaults.defaults, DEFAULT_SETTINGS.defaults),
  'no defaults object restores the default conditions',
)
check(noDefaults.water === 'salt', 'and keeps the water above it', String(noDefaults.water))
const primitiveDefaults = settingsIn({ ...validElsewhere(), defaults: 42 })
check(
  deepEqual(primitiveDefaults.defaults, DEFAULT_SETTINGS.defaults),
  'a number is not a defaults object',
)
const nullDefaults = settingsIn({ ...validElsewhere(), defaults: null })
check(
  deepEqual(nullDefaults.defaults, DEFAULT_SETTINGS.defaults),
  'a null is not a defaults object',
)
const arrayDefaults = settingsIn({ ...validElsewhere(), defaults: [75, 52, 280] })
check(
  deepEqual(arrayDefaults.defaults, DEFAULT_SETTINGS.defaults),
  'an array is not a defaults object',
)

const zeroWeight = settingsIn({
  ...validElsewhere(),
  defaults: { weightKg: 0, lcgPctLwl: 44, kgMm: 310 },
})
check(
  zeroWeight.defaults.weightKg === 75,
  'a stored weightKg 0 falls back to 75',
  String(zeroWeight.defaults.weightKg),
)
check(
  zeroWeight.defaults.lcgPctLwl === 44,
  'the LCG beside it survives',
  String(zeroWeight.defaults.lcgPctLwl),
)
check(
  zeroWeight.defaults.kgMm === 310,
  'the KG beside it survives',
  String(zeroWeight.defaults.kgMm),
)

const heavyKg = settingsIn({
  ...validElsewhere(),
  defaults: { weightKg: 62, lcgPctLwl: 44, kgMm: 5000 },
})
check(
  heavyKg.defaults.kgMm === DEFAULT_KG_MM,
  'a stored kgMm 5000 falls back to the default',
  String(heavyKg.defaults.kgMm),
)
check(
  heavyKg.defaults.weightKg === 62,
  'the weight beside it survives',
  String(heavyKg.defaults.weightKg),
)

const badLcg = settingsIn({
  ...validElsewhere(),
  defaults: { weightKg: 62, lcgPctLwl: -1, kgMm: 310 },
})
check(
  badLcg.defaults.lcgPctLwl === 52,
  'a stored lcgPctLwl -1 falls back',
  String(badLcg.defaults.lcgPctLwl),
)
check(badLcg.defaults.kgMm === 310, 'the KG beside it survives the LCG fallback')

const stringWeight = settingsIn({ ...validElsewhere(), defaults: { weightKg: '75', kgMm: 310 } })
check(stringWeight.defaults.weightKg === 75, 'a string where a number belongs falls back')
check(
  stringWeight.defaults.kgMm === 310,
  'and the other field is kept',
  String(stringWeight.defaults.kgMm),
)

// --- 5. a reader that throws ------------------------------------------------

console.log('\n=== 5. a throwing reader does not escape ===')
const storageThrows = (): string | null => {
  throw new Error('storage is disabled (private mode)')
}
const disabled = captureRead(storageThrows)
check(!disabled.threw, 'a reader that throws does not escape the read')
check(deepEqual(disabled.settings, DEFAULT_SETTINGS), 'a throwing reader restores the defaults')

// --- 6. encodeAppSettings — a KIND, never a density -------------------------

console.log('\n=== 6. encodeAppSettings — what is written, and what never is ===')
const saltText = encodeAppSettings({
  water: 'salt',
  units: 'metric',
  defaults: { weightKg: 75, lcgPctLwl: 52, kgMm: DEFAULT_KG_MM },
  modelsPath: '',
  theme: 'dark',
  reduceMotion: false,
})
check(saltText.includes('"water":"salt"'), 'the water is written as a kind', saltText)
check(!saltText.includes('1025'), 'and the salt density number never is', saltText)
check(!saltText.includes('1000'), 'nor the fresh one', saltText)
check(!saltText.toLowerCase().includes('density'), 'no density key of any spelling', saltText)
check(!saltText.toLowerCase().includes('rho'), 'no rho key either', saltText)

const written = record(encodeAppSettings(freshBag()))
check(
  Object.keys(written).join(',') === 'water,units,defaults,modelsPath,theme,reduceMotion',
  'the record keeps its six keys, in order',
  Object.keys(written).join(','),
)
check(Object.keys(written).length === 6, 'exactly six top-level keys are written')
const writtenDefaults = written.defaults as Record<string, unknown>
check(
  Object.keys(writtenDefaults).join(',') === 'weightKg,lcgPctLwl,kgMm',
  'the defaults keep their three keys, in order',
  Object.keys(writtenDefaults).join(','),
)
const editedDefaults: DefaultConditions = { weightKg: 88, lcgPctLwl: 41, kgMm: 310 }
const editedText = encodeAppSettings({
  water: 'salt',
  units: 'imperial',
  defaults: editedDefaults,
  modelsPath: 'C:/Users/Richard/models',
  theme: 'black',
  reduceMotion: true,
})
const editedRecord = record(editedText)
check(
  (editedRecord.units as string) === 'imperial' &&
    (editedRecord.modelsPath as string) === 'C:/Users/Richard/models' &&
    (editedRecord.theme as string) === 'black' &&
    editedRecord.reduceMotion === true &&
    deepEqual(editedRecord.defaults, editedDefaults),
  'the encoder writes the values it was handed',
  editedText,
)

// --- 7. the round trip through a recording store ---------------------------

console.log('\n=== 7. round trip — write, read back, the same bag ===')
const store = recordingStore()
store.write(SETTINGS_STORAGE_KEY, encodeAppSettings(freshBag()))
check(
  store.writes.length === 1 && store.writes[0].key === SETTINGS_STORAGE_KEY,
  'the write carries the settings key',
)
check(deepEqual(readAppSettings(store.read), freshBag()), 'the defaults survive the round trip')

store.write(
  SETTINGS_STORAGE_KEY,
  encodeAppSettings({
    water: 'salt',
    units: 'imperial',
    defaults: { weightKg: 88, lcgPctLwl: 41, kgMm: 310 },
    modelsPath: 'C:/Users/Richard/models',
    theme: 'black',
    reduceMotion: true,
  }),
)
const back = readAppSettings(store.read)
check(
  deepEqual(back, {
    water: 'salt',
    units: 'imperial',
    defaults: { weightKg: 88, lcgPctLwl: 41, kgMm: 310 },
    modelsPath: 'C:/Users/Richard/models',
    theme: 'black',
    reduceMotion: true,
  }),
  'the edited bag comes back identical — models path and appearance included',
)
check(
  back.theme === 'black' && back.reduceMotion === true,
  'and the appearance choices survive the round trip',
)
check(
  back.modelsPath === 'C:/Users/Richard/models',
  'and the models path is the one stored',
  back.modelsPath,
)
check(
  back.defaults.weightKg === 88 && back.defaults.kgMm === 310,
  'every default survives',
  JSON.stringify(back.defaults),
)
check(
  deepEqual(readAppSettings(recordingStore().read), DEFAULT_SETTINGS),
  'an untouched recording store reads as the defaults',
)

// --- 8. the one gate — the defaults share the form's predicates -------------

console.log('\n=== 8. the defaults cannot reject what the form accepts ===')
check(weightUsable(75) && !weightUsable(0), 'weightUsable rejects 0 — the stored default must too')
check(
  lcgUsable(52) && lcgUsable(0) && lcgUsable(100) && !lcgUsable(-1),
  'lcgUsable is the 0–100 band',
)
check(
  kgUsable(DEFAULT_KG_MM) && kgUsable(1000) && !kgUsable(0) && !kgUsable(1001),
  'kgUsable excludes 0 and the keel',
)

const badForm = parseInputs({ weightInput: '0', lcgInput: '-1', kgInput: '0' })
check(
  badForm.weightKg === null && badForm.lcgPercent === null && badForm.kgMm === null,
  'the form rejects 0 / -1 / 0',
)
const badDefaults = settingsIn({ defaults: { weightKg: 0, lcgPctLwl: -1, kgMm: 0 } })
check(
  badDefaults.defaults.weightKg === 75 &&
    badDefaults.defaults.lcgPctLwl === 52 &&
    badDefaults.defaults.kgMm === DEFAULT_KG_MM,
  'the restore rejects the same three values — one gate, both paths',
  JSON.stringify(badDefaults.defaults),
)

console.log(fails === 0 ? `\nALL ${checks} CHECKS PASS` : `\n${fails} OF ${checks} CHECK(S) FAILED`)
process.exit(fails === 0 ? 0 : 1)
