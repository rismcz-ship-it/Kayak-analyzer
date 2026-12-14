// The run export: the JSON record `references/kayak_analyzer_solver.json`
// describes, the flat CSV beside it, and the wiring that puts both on a button.
//
// A saved run is EVIDENCE, so the shape is the whole job. Four failure modes
// are pinned here, all of them able to pass silently:
//
//  1. A FIELD MISMATCH. The record's names are snake_case and the solver's are
//     not: `LWL` is `lwl_mm`, `tpcTonnesPerCm` is `tpc`, and `KB`/`BM`/`KM`/`GM`
//     each gain a `_mm`. A swapped pair (BM for KM, LWL for BWL) would still be
//     a number in the right place, so every value below is DISTINCTIVE and the
//     key order is compared against the schema's own `required` lists.
//
//  2. A RE-DERIVED NUMBER. `lcb_lcg_offset_mm` is the solver's POSED-frame
//     residual and is NOT `|lcb.x - lcg.x|` - on the real hull the two differ by
//     about 6x. The fixture below carries an offset that is nothing like its own
//     hull-frame difference, so a re-derivation here is caught.
//
//  3. AN UNSAVED CONDITION. `targets` is the run's OWN conditions (including the
//     water it floated in), and the water is carried as a KIND: a second density
//     number anywhere in the record is refused, because a reader that read it
//     would answer a different question than the one the solve asked.
//
//  4. A SAVE THAT CANNOT BE REPRODUCED. A page with no `crypto.subtle` produces
//     a mesh with an empty hash, and writing a record of it would produce a file
//     nothing can be tied back to. Both spellings of that refusal - the panel's
//     reason string and the builder's throw - are pinned, for BOTH shapes: the
//     CSV now needs the same hash as the JSON.
//
//  5. AN UNREADABLE CURVE. The schema's `gz_curve` is ASCENDING, and everything
//     that reads a curve trusts that order. The export refuses a curve that is
//     not, so the order is a written guarantee and not an accident of the sweep.
//
// The React wiring is JSX and is checked the only way it can be here: section 6
// reads the call site and the host seam's source, because a pinned pure module
// stays green with its props deleted. The Rust command is not exercised (no
// shell in these suites); its shape was verified by hand against
// `verify-host.ts`'s fake.
//
// Run: npm.cmd exec -- tsx tests/verify-export.ts

import { readFileSync } from 'node:fs'
import type { SlotInputs } from '../src/lib/compare.js'
import {
  exportBlockedReason,
  exportFileName,
  type RunExportKind,
  runExportCsv,
  runExportJson,
} from '../src/lib/export-run.js'
import type { TrimSolveResult } from '../src/lib/hydrostatics.js'

let failures = 0
let checks = 0
function check(ok: boolean, label: string, detail = ''): void {
  checks++
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    failures++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

/** A call that reports a throw as text instead of killing the suite. */
function attempt(fn: () => string): string {
  try {
    return fn()
  } catch (error) {
    return `threw: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Where two strings first differ, so a full-text mismatch names its row. */
function firstDiff(actual: string, expected: string): string {
  const limit = Math.min(actual.length, expected.length)
  for (let i = 0; i < limit; i += 1) {
    if (actual[i] !== expected[i]) {
      const line = actual.slice(0, i).split('\n').length
      const a = actual.slice(0, i).split('\n').at(-1)
      const b = expected.slice(0, i).split('\n').at(-1)
      return `line ${line}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`
    }
  }
  return `same prefix; lengths ${actual.length} and ${expected.length}`
}

const source = (relative: string): string =>
  new TextDecoder().decode(readFileSync(new URL(`../${relative}`, import.meta.url)))

// --- the fixture -------------------------------------------------------------

/** 64 lowercase hex, so the hash checks below are not vacuous. */
const MODEL_HASH = '3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b'
const FILE_NAME = 'kayak v2.stl'

const targets: SlotInputs = {
  weightKg: 82.5,
  lcgPctLwl: 47.3,
  kgMm: 280,
  heelDeg: -6.5,
  water: 'salt',
}

/**
 * Distinctive throughout: no two numbers that could be swapped are equal, and
 * `lcbLcgOffsetMm` (1.68) is nothing like this result's own hull-frame
 * |lcb.x − lcg.x| (12.41) - the exact trap the record's comment warns about.
 */
const result: TrimSolveResult = {
  trimDeg: 3.614,
  draftMm: 88.2137654,
  waterlineZ: -19.786,
  displacedVolumeMm3: 75_000_000,
  displacementKg: 73.17,
  targetKg: 82.5,
  lcb: { x: 10.773, y: 0.4, z: 61.9 },
  lcg: { x: -1.637, y: 0, z: 280 },
  pivot: { x: -1.637, y: 0, z: 12.5 },
  lcbLcgOffsetMm: 1.68,
  waterplaneAreaMm2: 1_012_345,
  planesEvaluated: 26,
  converged: true,
  Cb: 0.512,
  LWL: 2700,
  BWL: 610,
  midshipAreaMm2: 61_500,
  Cp: 0.53,
  Cm: 0.96,
  KB: 120,
  BM: 340,
  KM: 460,
  GM: 180,
  bowFreeboardMm: 222.25,
  sternFreeboardMm: 22.31,
  heelDeg: -6.5,
  kgMm: 280,
  waterplaneLoopCount: 1,
  Cwp: 0.72,
  wettedSurfaceAreaMm2: 2_345_678,
  waterplaneCentroidX: 1300,
  waterplaneIyyMm4: 3.4567891e11,
  tpcTonnesPerCm: 0.0042,
  endTipImmersionDeg: 26.4,
  gzCurve: [
    { heelDeg: 0, GZ: 0, minFreeboardMm: 214.5 },
    { heelDeg: 15, GZ: 61.25 },
    { heelDeg: 30, GZ: 96.75 },
  ],
}

check(MODEL_HASH.length === 64, 'the fixture hash is 64 characters', `${MODEL_HASH.length}`)

// --- section 1: the JSON record's shape --------------------------------------

interface ExportedRecord {
  format_version: number
  phase: string
  model_hash: string
  file_name: string
  targets: {
    weight_kg: number
    lcg_pct_lwl: number
    kg_mm: number
    heel_deg: number
    water: string
  }
  results: {
    draft_mm: number
    trim_deg: number
    lwl_mm: number
    bwl_mm: number
    volume_liters: number
    lcb_xyz: number[]
    lcg_xyz: number[]
    lcb_lcg_offset_mm: number
    pivot_xyz: number[]
    bow_freeboard_mm: number
    stern_freeboard_mm: number
    waterline_z_mm: number
    planes_evaluated: number
    converged: boolean
    gz_curve: { heel_deg: number; gz_mm: number; min_freeboard_mm?: number }[]
  }
  coefficients: {
    cb: number
    cp: number
    cm: number
    kb_mm: number
    bm_mm: number
    km_mm: number
    gm_mm: number
    cwp: number
    lcf_mm: number
    tpc: number
  }
}

const keysOf = (value: object): string => Object.keys(value).join(',')

const jsonText = runExportJson(targets, result, MODEL_HASH, FILE_NAME)
const doc = JSON.parse(jsonText) as ExportedRecord

check(jsonText.startsWith('{\n  "format_version": 1'), 'the record is pretty-printed at 2 spaces')
check(doc.format_version === 1, 'format_version is 1', String(doc.format_version))
check(doc.phase === 'full_coefficients', "phase is 'full_coefficients'", String(doc.phase))
check(doc.model_hash === MODEL_HASH, 'model_hash is carried verbatim')
check(doc.file_name === FILE_NAME, 'file_name is carried verbatim', doc.file_name)

check(
  keysOf(doc) === 'format_version,phase,model_hash,file_name,targets,results,coefficients',
  "the top-level keys are the schema's own",
  keysOf(doc),
)
check(
  keysOf(doc.results) ===
    'draft_mm,trim_deg,lwl_mm,bwl_mm,volume_liters,lcb_xyz,lcg_xyz,lcb_lcg_offset_mm,pivot_xyz,bow_freeboard_mm,stern_freeboard_mm,waterline_z_mm,planes_evaluated,converged,gz_curve',
  "the results keys are the schema's own, in the required order",
  keysOf(doc.results),
)
check(
  keysOf(doc.coefficients) === 'cb,cp,cm,kb_mm,bm_mm,km_mm,gm_mm,cwp,lcf_mm,tpc',
  "the coefficients keys are the schema's own, in the required order",
  keysOf(doc.coefficients),
)

// targets, verbatim - including the water as a KIND.
check(doc.targets.weight_kg === targets.weightKg, 'targets.weight_kg')
check(doc.targets.lcg_pct_lwl === targets.lcgPctLwl, 'targets.lcg_pct_lwl')
check(doc.targets.kg_mm === targets.kgMm, 'targets.kg_mm is carried as a HEIGHT')
check(doc.targets.heel_deg === targets.heelDeg, 'targets.heel_deg')
check(doc.targets.water === 'salt', 'targets.water is the kind, not a density')
check(
  !jsonText.includes('1025') && !jsonText.includes('1000'),
  'no density number appears anywhere in the record',
)

// results, field by field.
check(doc.results.draft_mm === result.draftMm, 'results.draft_mm')
check(doc.results.trim_deg === result.trimDeg, 'results.trim_deg')
check(doc.results.lwl_mm === result.LWL, 'results.lwl_mm is LWL, not the bounding box')
check(doc.results.bwl_mm === result.BWL, 'results.bwl_mm is BWL')
check(
  doc.results.volume_liters === 75,
  'results.volume_liters is mm3 / 1e6',
  String(doc.results.volume_liters),
)
check(
  doc.results.lcb_xyz.join(',') === `${result.lcb.x},${result.lcb.y},${result.lcb.z}`,
  'results.lcb_xyz is [x, y, z]',
  doc.results.lcb_xyz.join(','),
)
check(
  doc.results.lcg_xyz.join(',') === `${result.lcg.x},${result.lcg.y},${result.lcg.z}`,
  'results.lcg_xyz is [x, y, z]',
  doc.results.lcg_xyz.join(','),
)
check(
  doc.results.lcb_lcg_offset_mm === result.lcbLcgOffsetMm &&
    Math.abs(result.lcb.x - result.lcg.x) !== result.lcbLcgOffsetMm,
  'results.lcb_lcg_offset_mm is CARRIED, not re-derived',
  `${doc.results.lcb_lcg_offset_mm} against ${Math.abs(result.lcb.x - result.lcg.x)}`,
)
check(
  doc.results.pivot_xyz.join(',') === `${result.pivot.x},${result.pivot.y},${result.pivot.z}`,
  'results.pivot_xyz is [x, y, z]',
  doc.results.pivot_xyz.join(','),
)
check(doc.results.bow_freeboard_mm === result.bowFreeboardMm, 'results.bow_freeboard_mm')
check(doc.results.stern_freeboard_mm === result.sternFreeboardMm, 'results.stern_freeboard_mm')
check(doc.results.waterline_z_mm === result.waterlineZ, 'results.waterline_z_mm is hull-frame')
check(doc.results.planes_evaluated === result.planesEvaluated, 'results.planes_evaluated')
check(doc.results.converged === result.converged, 'results.converged is a real boolean')

// coefficients, field by field.
check(doc.coefficients.cb === result.Cb, 'coefficients.cb')
check(doc.coefficients.cp === result.Cp, 'coefficients.cp')
check(doc.coefficients.cm === result.Cm, 'coefficients.cm')
check(doc.coefficients.kb_mm === result.KB, 'coefficients.kb_mm is KB')
check(doc.coefficients.bm_mm === result.BM, 'coefficients.bm_mm is BM')
check(doc.coefficients.km_mm === result.KM, 'coefficients.km_mm is KM')
check(doc.coefficients.gm_mm === result.GM, 'coefficients.gm_mm is GM')
check(doc.coefficients.cwp === result.Cwp, 'coefficients.cwp')
check(doc.coefficients.lcf_mm === result.waterplaneCentroidX, 'coefficients.lcf_mm is the LCF x')
check(doc.coefficients.tpc === result.tpcTonnesPerCm, 'coefficients.tpc')

// no rounding: the 7-decimal draft survives the round trip at full precision.
check(
  doc.results.draft_mm === 88.2137654 && jsonText.includes('88.2137654'),
  'no value is rounded on the way out',
  jsonText.includes('88.2137654') ? 'spelled full' : 'rounded',
)

// --- section 2: what the record must NOT carry -------------------------------

check(!('waterline_polygon' in doc.results), 'no waterline_polygon (the clipper discards it)')
check(!('stations_csv_path' in doc), 'no stations_csv_path')
check(!('solver_time_ms' in doc), 'no solver_time_ms')
check(!('displacement_kg' in doc.results), 'no second displacement spelling beside volume_liters')
check(!('draftMm' in doc.results) && !('lcbLcgOffsetMm' in doc.results), 'no camelCase leaked out')
check(
  !jsonText.includes('waterDensity') && !jsonText.includes('kg_m3'),
  'no density field beside the water kind',
)

// gz_curve: ascending heel, and the optional clearance ONLY where there is one.
const curve = doc.results.gz_curve
check(curve.length === 3, 'the curve keeps every sample', String(curve.length))
check(
  curve.every((point, index) => index === 0 || point.heel_deg > curve[index - 1].heel_deg),
  'the curve is in ascending heel order',
)
check(
  curve.map((point) => point.gz_mm).join(',') === '0,61.25,96.75',
  'the arms are carried verbatim',
)
check(
  keysOf(curve[0]) === 'heel_deg,gz_mm,min_freeboard_mm',
  'a point WITH clearance carries three keys',
  keysOf(curve[0]),
)
check(
  keysOf(curve[1]) === 'heel_deg,gz_mm',
  'a point WITHOUT clearance does not carry a zeroed one',
  keysOf(curve[1]),
)
check(
  curve[0].min_freeboard_mm === 214.5 && curve[2].min_freeboard_mm === undefined,
  'the clearance is the value, and absent where the solve had none',
)

// The order is not merely written - it is ENFORCED. A curve that does not
// ascend is a record nobody can read back, so BOTH spellings refuse it rather
// than trusting the sweep that produced it.
const descended = { ...result, gzCurve: [result.gzCurve[1], result.gzCurve[0]] }
check(
  attempt(() => runExportJson(targets, descended, MODEL_HASH, FILE_NAME)).startsWith('threw:'),
  'a non-ascending curve refuses the JSON record',
)
check(
  attempt(() => runExportCsv(targets, descended, MODEL_HASH, FILE_NAME)).startsWith('threw:'),
  'and refuses the CSV as well',
)

// --- section 3: the hash rule ------------------------------------------------

const empty = attempt(() => runExportJson(targets, result, '', FILE_NAME))
check(empty.startsWith('threw:'), 'an empty hash refuses the record', empty)
check(empty.includes('hash'), 'and the refusal names the hash', empty)

for (const [label, bad] of [
  ['too short', 'abc'],
  ['uppercase', MODEL_HASH.toUpperCase()],
  ['not hex', 'z'.repeat(64)],
] as const) {
  const refusal = attempt(() => runExportJson(targets, result, bad, FILE_NAME))
  check(refusal.startsWith('threw:'), `a ${label} hash refuses the record`, refusal)
  check(refusal.includes(bad.slice(0, 8)), `and the ${label} refusal quotes what it got`, refusal)
}

const good = attempt(() => runExportJson(targets, result, MODEL_HASH, FILE_NAME))
check(!good.startsWith('threw:') && good.length > 0, 'a real hash is written')

check(
  attempt(() => runExportCsv(targets, result, '', FILE_NAME)).startsWith('threw:'),
  'the CSV refuses the same missing hash as the JSON',
)
check(
  !attempt(() => runExportCsv(targets, result, MODEL_HASH, FILE_NAME)).startsWith('threw:'),
  'and a real hash writes it',
)

// --- section 4: the CSV ------------------------------------------------------

const csvText = runExportCsv(targets, result, MODEL_HASH, FILE_NAME)
const csvLines = csvText.split('\n')

check(csvLines[0] === 'section,heel_deg,key,value,unit', 'the header is exactly the five columns')
check(csvText.endsWith('\n'), 'the last row ends with a newline', JSON.stringify(csvText.slice(-3)))
check(!csvText.includes('\r'), 'no CR: LF endings throughout')

const expectedCsv = [
  'section,heel_deg,key,value,unit',
  `record,,format_version,1,`,
  `record,,model_hash,${MODEL_HASH},`,
  'record,,file_name,kayak v2.stl,',
  'targets,,weight_kg,82.5,kg',
  'targets,,lcg_pct_lwl,47.3,%',
  'targets,,kg_mm,280,mm',
  'targets,,heel_deg,-6.5,deg',
  'targets,,water,salt,',
  'results,,draft_mm,88.2137654,mm',
  'results,,trim_deg,3.614,deg',
  'results,,lwl_mm,2700,mm',
  'results,,bwl_mm,610,mm',
  'results,,volume_liters,75,L',
  'results,,lcb_x,10.773,mm',
  'results,,lcb_y,0.4,mm',
  'results,,lcb_z,61.9,mm',
  'results,,lcg_x,-1.637,mm',
  'results,,lcg_y,0,mm',
  'results,,lcg_z,280,mm',
  'results,,lcb_lcg_offset_mm,1.68,mm',
  'results,,pivot_x,-1.637,mm',
  'results,,pivot_y,0,mm',
  'results,,pivot_z,12.5,mm',
  'results,,bow_freeboard_mm,222.25,mm',
  'results,,stern_freeboard_mm,22.31,mm',
  'results,,waterline_z_mm,-19.786,mm',
  'results,,planes_evaluated,26,',
  'results,,converged,true,',
  'coefficients,,cb,0.512,',
  'coefficients,,cp,0.53,',
  'coefficients,,cm,0.96,',
  'coefficients,,kb_mm,120,mm',
  'coefficients,,bm_mm,340,mm',
  'coefficients,,km_mm,460,mm',
  'coefficients,,gm_mm,180,mm',
  'coefficients,,cwp,0.72,',
  'coefficients,,lcf_mm,1300,mm',
  'coefficients,,tpc,0.0042,t/cm',
  'gz,0,gz,0,mm',
  'gz,0,min_freeboard,214.5,mm',
  'gz,15,gz,61.25,mm',
  'gz,30,gz,96.75,mm',
  '',
].join('\n')
check(csvText === expectedCsv, 'the CSV is exactly these rows', firstDiff(csvText, expectedCsv))

check(
  new Set(csvLines.slice(1, -1).map((line) => line.split(',')[0])).size === 5,
  'the five sections and nothing else',
)
check(
  csvLines.filter((line) => line.startsWith('record,')).length === 3 &&
    csvLines.filter((line) => line.startsWith('targets,')).length === 5 &&
    csvLines.filter((line) => line.startsWith('results,')).length === 20 &&
    csvLines.filter((line) => line.startsWith('coefficients,')).length === 10,
  'every section carries its rows: 3 record, 5 targets, 20 results, 10 coefficients',
)
check(
  csvLines.slice(1, -1).every((line) => line.split(',').length === 5),
  'every row has five cells',
)

// The curve's optional row, in the CSV's own spelling.
const gzRows = csvLines.filter((line) => line.startsWith('gz,'))
check(
  gzRows.length === 4 &&
    gzRows[0] === 'gz,0,gz,0,mm' &&
    gzRows[1] === 'gz,0,min_freeboard,214.5,mm',
  'the clearance row follows the sample it belongs to, and is absent from the others',
  gzRows.join(' | '),
)

// The two spellings agree: a cell and its JSON field are the same number.
const cell = (section: string, key: string): string | undefined => {
  const line = csvLines.slice(1).find((row) => {
    const [s, , k] = row.split(',')
    return s === section && k === key
  })
  return line?.split(',')[3]
}
check(
  cell('results', 'draft_mm') === String(doc.results.draft_mm),
  'CSV and JSON agree on draft_mm',
)
check(cell('targets', 'weight_kg') === '82.5', 'CSV and JSON agree on weight_kg')
check(cell('coefficients', 'tpc') === String(doc.coefficients.tpc), 'CSV and JSON agree on tpc')
check(cell('results', 'converged') === 'true', 'a boolean is spelled lower-case')
check(cell('results', 'volume_liters') === '75', 'volume is litres in the metric spelling')

// --- section 5: the refusal and the file name --------------------------------

const hashed = { sha256Hex: MODEL_HASH }

check(exportBlockedReason(hashed, result, targets) === null, 'a full run is not blocked')
check(
  exportBlockedReason(null, null, null)?.includes('hull') === true,
  'no mesh is the first refusal',
  String(exportBlockedReason(null, null, null)),
)
check(
  exportBlockedReason(hashed, null, targets)?.includes('Solve') === true,
  'no answer refuses after the mesh',
  String(exportBlockedReason(hashed, null, targets)),
)
check(
  exportBlockedReason(hashed, result, null)?.includes('conditions') === true,
  'no conditions refuse after the answer',
  String(exportBlockedReason(hashed, result, null)),
)
check(
  exportBlockedReason({ sha256Hex: '' }, result, targets)?.includes('hash') === true,
  'an empty hash blocks and names the hash',
  String(exportBlockedReason({ sha256Hex: '' }, result, targets)),
)
check(
  exportBlockedReason({ sha256Hex: 'nope' }, result, targets)?.includes('hash') === true,
  'a malformed hash blocks too',
)
check(
  exportBlockedReason({ sha256Hex: '' }, null, null)?.includes('hull') === true,
  'the mesh check comes before the hash check',
)

// LOCAL date parts, zero-padded. `new Date(y, m, d, ...)` is a LOCAL time, so a
// UTC spelling here would fail on almost any timezone.
const at = new Date(2026, 0, 5, 3, 7, 9)
check(
  exportFileName('json', MODEL_HASH, at) === 'kayak-run_2026-01-05_03-07-09_3a7bd3.json',
  'a single-digit date is zero-padded and the hash prefixes the extension',
  exportFileName('json', MODEL_HASH, at),
)
check(
  exportFileName('csv', MODEL_HASH, at) === 'kayak-run_2026-01-05_03-07-09_3a7bd3.csv',
  'the kind is the extension',
  exportFileName('csv', MODEL_HASH, at),
)
check(
  exportFileName('json', MODEL_HASH, new Date(2026, 11, 31, 23, 59, 59)) ===
    'kayak-run_2026-12-31_23-59-59_3a7bd3.json',
  'a full date needs no padding',
)
check(
  exportFileName('json', MODEL_HASH, at) !==
    exportFileName('json', MODEL_HASH, new Date(2026, 0, 5, 3, 7, 10)),
  'a second later is a different name',
)
check(
  exportFileName('json', MODEL_HASH, at) !== exportFileName('json', 'b'.repeat(64), at),
  'a DIFFERENT hull in the same second is a different name',
)
check(
  /^kayak-run_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_[0-9a-f]{6}\.json$/.test(
    exportFileName('json', MODEL_HASH),
  ),
  'the default argument is now',
  exportFileName('json', MODEL_HASH),
)
const kinds: RunExportKind[] = ['json', 'csv']
check(
  kinds.every((kind) => exportFileName(kind, MODEL_HASH, at).endsWith(`.${kind}`)),
  'both kinds are spellable',
)

// --- section 6: the wiring ---------------------------------------------------

const panel = source('src/components/ResultsPanel.tsx')
check(/solvedInputs: SlotInputs \| null/.test(panel), "the panel takes the run's conditions")
check(/modelsPath\?: string/.test(panel), 'the panel takes the models folder')
check(/modelsPath = ''/.test(panel), 'and defaults it to an empty string')
check(panel.includes('exportBlockedReason('), 'the panel reads the refusal before offering a save')
check(panel.includes('saveRunExport('), 'the panel writes through the host seam')
check(
  panel.includes(`void saveExport('json')`) && panel.includes(`void saveExport('csv')`),
  'both buttons save',
)
check(panel.includes('Save JSON') && panel.includes('Save CSV'), 'both buttons are labelled')
check(
  /disabled=\{saving \|\| exportBlocked !== null\}/.test(panel),
  'the buttons are disabled while saving or blocked',
)
check(
  /catch \(error\)/.test(panel) && panel.includes('Could not save the run'),
  'the click handler reports a throw instead of throwing',
)
check(
  /mesh !== null && shown !== null && solvedInputs !== null/.test(panel),
  'the row is gated on a mesh, a CURRENT answer and its conditions',
)

const app = source('src/App.tsx')
// The element is self-closing, so its body ends at `/>` — slicing to a closing
// tag that does not exist would read an empty string and pass vacuously.
const callStart = app.indexOf('<ResultsPanel')
const callSite = app.slice(callStart, app.indexOf('/>', callStart) + 2)
check(callSite.includes('solvedInputs={solvedInputs}'), 'the call site hands over the conditions')
check(
  callSite.includes('modelsPath={settings.modelsPath}'),
  'the call site hands over the models folder',
)

const host = source('src/lib/host.ts')
check(/RUNS_FOLDER_NAME = 'Kayak Analyzer runs'/.test(host), 'the runs folder has one name')
check(
  /invoke<string>\('save_run_export', \{/.test(host),
  'the shell command is asked for its written path',
)
check(
  /folderName: RUNS_FOLDER_NAME/.test(host),
  'the folder name is threaded, not re-typed at the call',
)
check(
  /return null/.test(host) &&
    host.includes('URL.createObjectURL') &&
    host.includes('anchor.download'),
  'a browser tab downloads instead',
)

const rust = source('src-tauri/src/main.rs')
check(rust.includes('fn save_run_export('), 'the shell has the fifth command')
check(/generate_handler!\[[\s\S]*save_run_export[\s\S]*\]/.test(rust), 'and it is registered')
check(
  rust.includes('create_dir_all') && rust.includes('.tmp') && rust.includes('fs::rename'),
  'the write creates the folder and is atomic',
)
// The guard is `Path`'s own, not a list of banned characters: a character
// list passes a drive prefix (`C:run`), which `Path::join` REPLACES the whole
// path with. Every structural test the leaf check makes is asserted.
check(
  rust.includes('fn run_folder_leaf(') &&
    rust.includes('parent_is_empty') &&
    rust.includes('is_bare_file') &&
    rust.includes('ends_with_separator') &&
    rust.includes('The {label} must be a single name, not a path'),
  'a leaf name is one component: a separator, `..` or a drive prefix refuses the save',
)
check(rust.includes('The five commands'), 'the module doc lists five commands')

const pkg = JSON.parse(
  new TextDecoder().decode(readFileSync(new URL('../package.json', import.meta.url))),
) as { scripts: { test: string; 'test:suites': string } }
// The chain has two halves since the suites stopped running serially: the
// registration list lives in test:suites, and `npm test` must actually run the
// parallel runner that reads it. Either half alone would let this suite be
// dropped from the gate without a failure.
check(
  pkg.scripts['test:suites'].includes('tsx tests/verify-export.ts') &&
    pkg.scripts.test.includes('run-suites.mjs'),
  'the suite is in the test chain',
)

// --- report ------------------------------------------------------------------

console.log(
  failures === 0
    ? `\nALL ${checks} EXPORT CHECKS PASSED`
    : `\n${failures} of ${checks} EXPORT CHECK(S) FAILED`,
)
process.exit(failures === 0 ? 0 : 1)
