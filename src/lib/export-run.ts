/**
 * The run export: one solve written out to disk, in the two shapes a user
 * actually asks for - the JSON record the `references/kayak_analyzer_solver.json`
 * schema describes, and a flat CSV a spreadsheet reads.
 *
 * Both are PURE spellings of a `TrimSolveResult` plus the conditions it was
 * solved at, and both are metric-native for the same reason the solver is:
 * storage, the solver and a saved run are mm/kg in every session, and the
 * display unit system only re-spells a field on screen. A run saved in an
 * imperial session must be the SAME run as one saved in a metric session, so
 * neither function takes a unit system and no conversion lives here.
 *
 * Three rules hold the shapes apart, each one a thing a reader needs that the
 * numbers alone do not say:
 *
 *  1. **`model_hash` is required, so an unhashable page cannot write a record.**
 *     A plain-HTTP origin has no `crypto.subtle`, so a mesh loaded there carries
 *     an empty hash. The export refuses that record rather than writing one that
 *     cannot be tied back to the file it came from - the schema makes the field
 *     required for exactly this reason. The check is `SHA256_HEX_PATTERN`, the
 *     one definition of a hash, never a second copy of the shape.
 *
 *  2. **No rounding, and no re-derivation.** A saved run is evidence: it carries
 *     the solver's own numbers (including the POSED-frame
 *     `lcb_lcg_offset_mm`, which is NOT `|lcb.x - lcg.x|`) and the values pass
 *     through at full precision. A reader that wanted a rounded figure can round
 *     it; a record that rounded cannot be un-rounded.
 *
 *  3. **Only the fields that are true.** `gz_curve`'s `min_freeboard_mm` is
 *     optional in the schema because the hull that reports it is a property of
 *     the solve, not of the format - so it is emitted only on the points that
 *     carry one, never as a zero standing in for "unknown".
 *
 *  4. **Both spellings identify themselves.** The CSV is the artifact that
 *     leaves the app, so it carries the same `format_version` /
 *     `model_hash` / `file_name` the JSON does - the filename's 6-character
 *     hash prefix is a filing aid, not identity, and a table that cannot say
 *     which STL it came from is not evidence of anything.
 *
 * Layering: types from `compare.ts` and `hydrostatics.ts`, one pattern from
 * `model-hash.ts`, and nothing else - no React, no scene, no host, so
 * `verify-export.ts` runs in Node with no shims.
 */

import type { SlotInputs } from './compare'
import type { GZPoint, TrimSolveResult } from './hydrostatics'
import { SHA256_HEX_PATTERN } from './model-hash'

/** The record's own version: a future shape change bumps this, not the reader. */
export const RUN_EXPORT_FORMAT_VERSION = 1

/**
 * 1 L = 1_000_000 mm³. A UNIT definition, not a density: `MM3_PER_KG` in
 * `hydrostatics.ts` reads the same number but means "the volume a kilogram of
 * THIS water occupies", and the two only agree at `rho = 1000`. A volume in
 * liters is the same volume in every water, so it is divided by this and never
 * by the density mapping.
 */
const MM3_PER_LITER = 1_000_000

/** The two spellings a run can be saved in. */
export type RunExportKind = 'json' | 'csv'

/**
 * The minimum the export needs from a loaded mesh: its identity and nothing
 * else. Structural rather than `LoadedMesh`, so a lib module does not import a
 * component to describe a hash.
 */
export interface ExportableMesh {
  sha256Hex: string
}

/**
 * The hash a record may be written with, or the reason it may not.
 *
 * The empty spelling is not a corrupt hash, it is the ABSENCE of one: the page
 * could not hash at all (no `crypto.subtle`, so a plain-HTTP origin). A
 * malformed one is a different failure - something handed the export a value
 * that is not a hash at all - and the two say so differently, because a user
 * reading them has to do different things about them.
 */
function requireHash(modelHash: string): string {
  if (modelHash === '') {
    throw new Error(
      'This page could not hash the model (it must be served over https or localhost), and a run record is not written without one.',
    )
  }
  if (!SHA256_HEX_PATTERN.test(modelHash)) {
    throw new Error(
      `"${modelHash}" is not a SHA-256 hash, so it cannot identify the model this run was solved on.`,
    )
  }
  return modelHash
}

/**
 * The curve must arrive in ascending heel order: the schema's `gz_curve` is
 * ASCENDING, and everything downstream trusts that order - the peak scan walks
 * it forward, the AVS interpolation reads the samples either side of the
 * crossing. The solver's sweep is ascending by construction (one point per
 * angle in the caller's list), so this is the check that makes the schema's
 * claim true rather than merely likely: a future re-order refuses to write a
 * record nobody can read back.
 */
function requireAscendingCurve(result: TrimSolveResult): void {
  let previous = Number.NEGATIVE_INFINITY
  for (const point of result.gzCurve) {
    if (!(point.heelDeg > previous)) {
      throw new Error(
        `The GZ curve is not in ascending heel order (${point.heelDeg}° follows ${previous}°), so this run record would not be readable.`,
      )
    }
    previous = point.heelDeg
  }
}

/** One curve point, with the optional clearance omitted rather than zeroed. */
function gzPointRecord(point: GZPoint): Record<string, number> {
  return {
    heel_deg: point.heelDeg,
    gz_mm: point.GZ,
    ...(point.minFreeboardMm === undefined ? {} : { min_freeboard_mm: point.minFreeboardMm }),
  }
}

/**
 * The full solve as the run-record schema describes it.
 *
 * The key order below is the schema's own: `results` and `coefficients` are
 * serialised in the order their `required` lists are written, so a diff of two
 * runs reads the same way the schema does. `verify-export.ts` pins it.
 */
export function runExportJson(
  targets: SlotInputs,
  result: TrimSolveResult,
  modelHash: string,
  fileName: string,
): string {
  requireHash(modelHash)
  requireAscendingCurve(result)
  return JSON.stringify(
    {
      format_version: RUN_EXPORT_FORMAT_VERSION,
      phase: 'full_coefficients',
      model_hash: modelHash,
      file_name: fileName,
      targets: {
        weight_kg: targets.weightKg,
        lcg_pct_lwl: targets.lcgPctLwl,
        kg_mm: targets.kgMm,
        heel_deg: targets.heelDeg,
        water: targets.water,
      },
      results: {
        draft_mm: result.draftMm,
        trim_deg: result.trimDeg,
        lwl_mm: result.LWL,
        bwl_mm: result.BWL,
        volume_liters: result.displacedVolumeMm3 / MM3_PER_LITER,
        lcb_xyz: [result.lcb.x, result.lcb.y, result.lcb.z],
        lcg_xyz: [result.lcg.x, result.lcg.y, result.lcg.z],
        lcb_lcg_offset_mm: result.lcbLcgOffsetMm,
        pivot_xyz: [result.pivot.x, result.pivot.y, result.pivot.z],
        bow_freeboard_mm: result.bowFreeboardMm,
        stern_freeboard_mm: result.sternFreeboardMm,
        waterline_z_mm: result.waterlineZ,
        planes_evaluated: result.planesEvaluated,
        converged: result.converged,
        gz_curve: result.gzCurve.map(gzPointRecord),
      },
      coefficients: {
        cb: result.Cb,
        cp: result.Cp,
        cm: result.Cm,
        kb_mm: result.KB,
        bm_mm: result.BM,
        km_mm: result.KM,
        gm_mm: result.GM,
        cwp: result.Cwp,
        lcf_mm: result.waterplaneCentroidX,
        tpc: result.tpcTonnesPerCm,
      },
    },
    null,
    2,
  )
}

/**
 * A CSV cell: the value as text. Numbers keep their shortest exact spelling,
 * and a value is quoted only when the text needs it - every number and boolean
 * below never does, and the one string that can (`file_name`, a user's own
 * text) would otherwise break the row's five columns on a comma.
 */
const cell = (value: string | number | boolean): string => {
  const text = String(value)
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * The same solve as one flat table: `section,heel_deg,key,value,unit`.
 *
 * One scalar per row, which is what a spreadsheet can read without a parser -
 * so the three triples (`lcb`, `lcg`, `pivot`) are spelled as `_x`/`_y`/`_z`
 * rows rather than packed into one cell, and the curve's heel lives in its own
 * column rather than being repeated inside a key. The curve's optional
 * `min_freeboard` row follows the same rule as the JSON's: absent rather than
 * zeroed.
 *
 * The `record` section comes first because it is what makes the table
 * evidence: the format version, the model's hash and the file it was solved
 * from, without which the numbers below are a table about nothing. It takes
 * the same hash the JSON does, so a page that cannot hash the model can write
 * neither spelling.
 *
 * LF line endings throughout, including the last line, so a `wc -l`-style count
 * is the number of rows and an appended row lands on its own line.
 */
export function runExportCsv(
  targets: SlotInputs,
  result: TrimSolveResult,
  modelHash: string,
  fileName: string,
): string {
  requireHash(modelHash)
  requireAscendingCurve(result)
  const lines: string[] = ['section,heel_deg,key,value,unit']

  const row = (
    section: string,
    key: string,
    value: string | number | boolean,
    unit: string,
    heelDeg?: number,
  ): void => {
    lines.push(
      [section, heelDeg === undefined ? '' : cell(heelDeg), key, cell(value), unit].join(','),
    )
  }

  row('record', 'format_version', RUN_EXPORT_FORMAT_VERSION, '')
  row('record', 'model_hash', modelHash, '')
  row('record', 'file_name', fileName, '')

  row('targets', 'weight_kg', targets.weightKg, 'kg')
  row('targets', 'lcg_pct_lwl', targets.lcgPctLwl, '%')
  row('targets', 'kg_mm', targets.kgMm, 'mm')
  row('targets', 'heel_deg', targets.heelDeg, 'deg')
  row('targets', 'water', targets.water, '')

  row('results', 'draft_mm', result.draftMm, 'mm')
  row('results', 'trim_deg', result.trimDeg, 'deg')
  row('results', 'lwl_mm', result.LWL, 'mm')
  row('results', 'bwl_mm', result.BWL, 'mm')
  row('results', 'volume_liters', result.displacedVolumeMm3 / MM3_PER_LITER, 'L')
  row('results', 'lcb_x', result.lcb.x, 'mm')
  row('results', 'lcb_y', result.lcb.y, 'mm')
  row('results', 'lcb_z', result.lcb.z, 'mm')
  row('results', 'lcg_x', result.lcg.x, 'mm')
  row('results', 'lcg_y', result.lcg.y, 'mm')
  row('results', 'lcg_z', result.lcg.z, 'mm')
  row('results', 'lcb_lcg_offset_mm', result.lcbLcgOffsetMm, 'mm')
  row('results', 'pivot_x', result.pivot.x, 'mm')
  row('results', 'pivot_y', result.pivot.y, 'mm')
  row('results', 'pivot_z', result.pivot.z, 'mm')
  row('results', 'bow_freeboard_mm', result.bowFreeboardMm, 'mm')
  row('results', 'stern_freeboard_mm', result.sternFreeboardMm, 'mm')
  row('results', 'waterline_z_mm', result.waterlineZ, 'mm')
  row('results', 'planes_evaluated', result.planesEvaluated, '')
  row('results', 'converged', result.converged, '')

  row('coefficients', 'cb', result.Cb, '')
  row('coefficients', 'cp', result.Cp, '')
  row('coefficients', 'cm', result.Cm, '')
  row('coefficients', 'kb_mm', result.KB, 'mm')
  row('coefficients', 'bm_mm', result.BM, 'mm')
  row('coefficients', 'km_mm', result.KM, 'mm')
  row('coefficients', 'gm_mm', result.GM, 'mm')
  row('coefficients', 'cwp', result.Cwp, '')
  row('coefficients', 'lcf_mm', result.waterplaneCentroidX, 'mm')
  row('coefficients', 'tpc', result.tpcTonnesPerCm, 't/cm')

  for (const point of result.gzCurve) {
    row('gz', 'gz', point.GZ, 'mm', point.heelDeg)
    if (point.minFreeboardMm !== undefined) {
      row('gz', 'min_freeboard', point.minFreeboardMm, 'mm', point.heelDeg)
    }
  }

  return `${lines.join('\n')}\n`
}

/**
 * Why this run cannot be exported right now, or null when it can.
 *
 * The panel reads this to decide what the export row says, so the conditions
 * are checked in the order a user would act on them: no hull, no answer, no
 * record of the conditions it answered, no identity. Returning a string rather
 * than throwing means the UI can state the reason instead of failing a click,
 * and `runExportJson` still refuses on its own - a caller that skips this
 * check gets the same wall.
 */
export function exportBlockedReason(
  mesh: ExportableMesh | null,
  result: TrimSolveResult | null,
  solvedInputs: SlotInputs | null,
): string | null {
  if (mesh === null) return 'Load a hull before saving a run.'
  if (result === null) return 'Solve the hull before saving a run.'
  if (solvedInputs === null) {
    return 'The conditions this run was solved at are unknown — solve again before saving.'
  }
  if (mesh.sha256Hex === '') {
    return 'This page could not hash the model (it must be served over https or localhost), and a run record is not written without one.'
  }
  if (!SHA256_HEX_PATTERN.test(mesh.sha256Hex)) {
    return `"${mesh.sha256Hex}" is not a SHA-256 hash, and a run record is not written without one.`
  }
  return null
}

/**
 * The file a run is saved as: local date and time, zero-padded, plus the
 * model's hash.
 *
 * LOCAL parts (`getFullYear`, not `toISOString`): a run is a record of what the
 * user did at the time on their own clock, and a UTC name would read as the
 * wrong day to a paddler half a world from Greenwich.
 *
 * The hash prefix is the model's, not a collision-avoidance counter: two
 * hulls saved in the same second are two different files, while two saves of
 * the SAME hull in the same second legitimately overwrite each other - a save
 * button, not a version history. It is also the reason a saved run is
 * identifiable in the folder without opening it, because it is the same
 * `model_hash` the record carries.
 */
export function exportFileName(
  kind: RunExportKind,
  modelHash: string,
  now: Date = new Date(),
): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  return `kayak-run_${date}_${time}_${modelHash.slice(0, 6)}.${kind}`
}
