import { useCallback, useEffect, useRef, useState } from 'react'
import AnalyzeStage from './components/AnalyzeStage'
import CompareView from './components/CompareView'
import ConditionsPanel from './components/ConditionsPanel'
import Rail, { SETTINGS_GEAR_ID, type TabKey } from './components/Rail'
import ResultsPanel from './components/ResultsPanel'
import SettingsOverlay from './components/SettingsOverlay'
import { UnitsProvider } from './components/UnitsProvider'
import { type LoadedMesh, rememberMesh, rescaleMesh } from './components/Upload'
import { calculateLook } from './lib/analysis-currency'
import {
  addRosterRecord,
  COMPARE_STORAGE_KEY,
  canonicalRecord,
  deleteRecord,
  type RunRecord,
  readRoster,
  recordFromSolve,
  rosterWriteRisk,
  type SlotInputs,
  writeRoster,
} from './lib/compare'
import { loadSettingsStore, type SettingsStore } from './lib/host'
import type { TrimSolveResult } from './lib/hydrostatics'
import { WATER_DENSITY_KG_PER_M3 } from './lib/hydrostatics'
import { defaultInputFields, type InputFields, parseInputs, respellInputFields } from './lib/inputs'
import {
  type AppSettings,
  encodeAppSettings,
  readAppSettings,
  SETTINGS_STORAGE_KEY,
} from './lib/settings'
import { focusReturnIsUsable } from './lib/settings-overlay'
import { MAX_TRIM_DEG, TRIM_STEP_DEG } from './lib/solve-params'
import { SolverClient } from './lib/solver-client'
// The two warnings built below name a volume, a mass and two lengths, so they
// read through the same helpers the readouts do — never `fmt` plus a typed unit.
import { lengthMm, massKg, volumeLiters } from './lib/units'

function positionsOf(mesh: LoadedMesh): Float32Array {
  return mesh.geometry.getAttribute('position').array as Float32Array
}

export interface AppShellProps {
  /** The host's settings store: a JSON file on disk in the desktop app, `localStorage` in a tab. */
  store: SettingsStore
  /**
   * The DESKTOP settings write's refusal, reported by the store after the fact
   * (one file, one IPC, so it cannot come back through a try/catch). Separate
   * from `rosterError` because the two are raised by different writes at
   * different times: the roster effect clears ITS OWN banner on every
   * successful roster write, and one state for both meant it wiped this one
   * almost as soon as it appeared.
   */
  settingsError: string | null
  /** The roster write's refusal, classified here from the synchronous throw. */
  rosterError: string | null
  onRosterError: (message: string | null) => void
}

/**
 * The shell, ALREADY hydrated.
 *
 * Everything below reads and writes settings through `store.read` / `store.write`
 * instead of the `localStorage` global. That is the whole of the storage port:
 * the keys, their validation and both persistence rules stay where their suites
 * already reach them (`lib/inputs.ts`, `lib/compare.ts`), so no behaviour here
 * depends on which shell is running except WHERE the strings end up.
 */
export function AppShell({ store, settingsError, rosterError, onRosterError }: AppShellProps) {
  const [mesh, setMesh] = useState<LoadedMesh | null>(null)
  const [trimResult, setTrimResult] = useState<TrimSolveResult | null>(null)
  /**
   * The conditions the result ON SCREEN was solved at — the stamp the
   * out-of-date flag and the results panel's water line both read from.
   *
   * It is the run's OWN values, built once in the `.then` and shared with the
   * roster record, so the flag and the record cannot drift apart: a second
   * literal built from the FORM's fields would describe whatever is typed now
   * rather than what the solver consumed, and an edit mid-flight would then
   * mark an answer stale against conditions it never saw.
   *
   * NO TIMESTAMPS and NO MESH TERM: a mesh load already blanks the result
   * (`handleLoaded`), so a stale answer can never survive one, and comparing
   * geometry would need a hash the page cannot always produce. That is why the
   * stamp is cleared beside EVERY `setTrimResult(null)` — the three sites below
   * — and why it holds five numbers and nothing else.
   */
  const [solvedInputs, setSolvedInputs] = useState<SlotInputs | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [isCalculating, setIsCalculating] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  // The settings bag: water, units, default conditions, models folder. Read
  // ONCE at mount, in a state initialiser — NOT a `useMemo` keyed on `store`:
  // a memo re-evaluates whenever its dependency's identity changes, and the
  // store's identity is not guaranteed for the shell's lifetime, so a re-read
  // would reset a user's edited settings back to disk. It sits ABOVE the
  // inputs read so the two initialisers see one bag and the boot does not
  // flash defaults and then swap them. The settings WINDOW (opened by the
  // rail's gear) changes it through `patchSettings` below, and the
  // write-through effect after it writes every change straight through to
  // storage.
  const [settings, setSettings] = useState<AppSettings>(() => readAppSettings(store.read))
  // A NEW object per patch, never a mutation of the current one: the
  // write-through effect below compares IDENTITIES, so a patched-in-place bag
  // would leave the user's saved settings on disk one change behind forever.
  //
  // A units change re-spells the three field strings IN THE SAME UPDATE. The
  // alternative - an effect watching `settings.units` - left a one-render
  // window where the fields still held the OLD spelling while `parseInputs`
  // above read them in the NEW unit: a metric session's `75` parsed as
  // seventy-five POUNDS for one render, and nothing on screen could then
  // disagree about what that number was. Two `setState` calls in one event
  // handler batch into a single render, so folding the respell in closes the
  // window - and it covers any future units control, not just the Settings
  // page's. `respellInputFields` is the one place a typed value changes unit,
  // and a partial or unparseable field passes through byte-identical, so
  // nobody's typing is rewritten.
  const patchSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const nextUnits = patch.units
      if (nextUnits !== undefined && nextUnits !== settings.units) {
        setInputs((fields) => ({
          ...fields,
          ...respellInputFields(fields, settings.units, nextUnits),
        }))
      }
      setSettings((prev) => ({ ...prev, ...patch }))
    },
    [settings.units],
  )

  // Raw strings: what the user typed is state, the numbers are derived from
  // it. That is what stops an empty field becoming 0. The form starts from the
  // settings bag's default conditions on EVERY launch — session values are not
  // persisted, so reopening never lands on the previous session's numbers.
  const [inputs, setInputs] = useState<InputFields>(() =>
    defaultInputFields(settings.defaults, settings.units),
  )
  const parsedInputs = parseInputs(inputs, settings.units)
  const weightKg = parsedInputs.weightKg
  const lcgPercent = parsedInputs.lcgPercent
  const kgMm = parsedInputs.kgMm
  const inputError = parsedInputs.inputError
  // The heel the solve APPLIES, spelled once for the whole shell: the slider's
  // value while the fixed-heel toggle is on, 0 while it is off (the slider is a
  // LEFTOVER then, and its number is not a condition). `calculateDraft` hands it
  // to the run, the viewer poses the hull with it, and the stamp below carries
  // it — one rule, three readers, so none of them can apply the raw slider.
  const appliedHeel = inputs.showHeelInput ? inputs.heelDeg : 0

  // The session's conditions are deliberately NOT written anywhere: the Settings
  // bag is the app's one durable conditions store, and every launch starts from
  // it. A write-through here would be the bug this replaced — it re-persisted
  // the session's KG over the saved default, so the next launch restored the
  // stale value and no edit to the default could move it.

  // Write the settings bag through on every change — the same `store.write`
  // the settings read used, with the same rule (no try/catch, the promise
  // dropped): a refused DESKTOP write is already reported by the store's
  // `onFailure`, and the banner above reports every key except the roster's,
  // so this third key is covered without touching that list.
  //
  // The first run is SKIPPED: it can only rewrite the bytes just read, and
  // after a degraded read (a held key, a rejected field) it would persist
  // the recovered defaults over a file that still holds the user's JSON.
  // That skip is an IDENTITY check, not a run counter: React StrictMode
  // double-invokes mount effects in the dev build (setup, cleanup, setup
  // again), so a counter would flip on the first pass and write on the
  // second - and the dev build of the desktop app writes the same
  // settings.json the shipped one reads. The state object's identity is
  // stable until the settings window changes something, which is exactly when
  // the write belongs.
  const initialSettings = useRef(settings)
  useEffect(() => {
    if (initialSettings.current === settings) return
    void store.write(SETTINGS_STORAGE_KEY, encodeAppSettings(settings))
  }, [store, settings])

  const calcToken = useRef(0)
  const clientRef = useRef<SolverClient | null>(null)
  const mountedRef = useRef(true)

  // Which surface is on screen. Both tabs stay MOUNTED for the whole session
  // (the main block below hides one with display:none): a tab's state - the
  // Compare slots above all - dies with its component, and a remount on every
  // switch wiped it. The price is deliberate: two live WebGL contexts, and a
  // hidden tab's render loop keeps running (painting the same frame) instead
  // of being torn down.
  const [tab, setTab] = useState<TabKey>('analyze')
  // The settings WINDOW's state. It is not a third tab: it sits over whichever
  // page is on screen, so both tabs stay mounted and an in-flight solve still
  // lands while the window is open.
  const [settingsOpen, setSettingsOpen] = useState(false)
  // What opened it, remembered so closing can put focus back. A dialog that
  // leaves focus nowhere strands the user's next Tab at the top of the
  // document, and the gear is a button nobody can find again from there.
  const settingsTrigger = useRef<Element | null>(null)
  const openSettings = useCallback(() => {
    // Read at the OPEN site, not the close one: by then the window's own
    // focus effect has already moved focus into the dialog.
    //
    // What was focused is NOT always the gear: an engine that does not focus a
    // button on mousedown (WebKit leaves `activeElement` on `<body>`) would
    // store `<body>`, and restoring THAT focuses nothing while looking like a
    // completed restore. The seam's rule names the unusable cases, and the gear
    // - the only control that opens this window - is the fallback, so the
    // restore is the same on every engine.
    const from = document.activeElement
    settingsTrigger.current = focusReturnIsUsable(from, document)
      ? from
      : document.getElementById(SETTINGS_GEAR_ID)
    setSettingsOpen(true)
  }, [])
  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    const back = settingsTrigger.current
    if (focusReturnIsUsable(back, document)) back.focus()
    else document.getElementById(SETTINGS_GEAR_ID)?.focus()
  }, [])
  // The Compare tab's roster: the only Compare state that outlives a reload.
  // Records are immutable snapshots, and the roster de-duplicates by the run's
  // CONTENT: the same run arriving twice (a re-import, a re-solve of the same
  // conditions) keeps ONE entry, and the entry already there keeps its id.
  const [roster, setRoster] = useState<RunRecord[]>(() => readRoster(store.read))
  // The same array in a ref, so `addRecord`/`removeRecord` can read it while
  // they are also replacing it. A `setRoster(prev => ...)` updater alone cannot
  // answer WITH the entry it stored — the updater's return is the next state,
  // not a value the caller can use — and the Compare import needs that answer
  // to point a slot at the record the roster actually kept. Keeping the ref in
  // step with the state (and the initial state with the ref) is what makes the
  // answer true.
  const rosterRef = useRef<RunRecord[]>(roster)

  const addRecord = useCallback((record: RunRecord) => {
    const next = addRosterRecord(rosterRef.current, record)
    rosterRef.current = next
    setRoster(next)
    // The entry the roster KEEPS: the stored one when this run is already
    // there (it keeps its id, so every slot that picked it still resolves).
    return canonicalRecord(next, record)
  }, [])

  const removeRecord = useCallback((id: string) => {
    const next = deleteRecord(rosterRef.current, id)
    rosterRef.current = next
    setRoster(next)
  }, [])

  /**
   * A roster write that failed (private mode, quota, a refused settings write)
   * is SURFACED, not swallowed: the runs stay in memory and the app keeps
   * working, but a saved run that silently never persisted is a lie the user
   * finds out about at the next reload. The cause travels with the warning - a
   * quota error and a refused write mean very different things to whoever
   * reads it.
   *
   * This is every refusal, browser and desktop alike: the store's write is
   * asynchronous in both worlds now, so the refusal arrives as the rejection of
   * the promise `writeRoster` returns and is classified here - which is why
   * `localTransport().write` must let a `setItem` error through instead of
   * swallowing it. The one exception is the store's own `onFailure` report for
   * the DESKTOP write, which goes to `App` and the separate `settingsError`
   * banner for every key EXCEPT this one.
   */
  // The ids the last SUCCESSFUL write put in storage, seeded from the restored
  // roster (which came out of storage). "Nothing to lose" is a question about
  // ids, not lengths: a restored roster that cannot be re-written is NOT lost
  // on reload, and the old length comparison said it was. A refusal right
  // after a REMOVAL is the opposite - `writeRoster` always writes, so the
  // deleted runs are still stored and come back on reload, and only this
  // banner can say so.
  const persistedIds = useRef<Set<string> | null>(null)
  useEffect(() => {
    // First run: whatever `readRoster` restored is what storage holds.
    const known = persistedIds.current ?? new Set(roster.map((record) => record.id))
    persistedIds.current = known
    // The write is AWAITED, not caught. The store's write never throws
    // synchronously - both transports run behind its promise chain - so the
    // pre-port `try`/`catch` around it could never fire, and a refusal
    // (browser quota, a refused desktop write) arrives as a rejection on the
    // promise `writeRoster` hands back. Classifying THAT is what keeps the
    // banner meaningful; the classification itself is unchanged.
    void writeRoster(roster, store.write).then(
      () => {
        persistedIds.current = new Set(roster.map((record) => record.id))
        onRosterError(null)
      },
      (err: unknown) => {
        const cause = err instanceof Error ? err.message : String(err)
        const risk = rosterWriteRisk(
          roster.map((record) => record.id),
          known,
        )
        if (risk.kind === 'deletion') {
          onRosterError(
            `This browser refused to save the run roster - the deletion did not stick, so the runs you removed are still stored and will come back on reload. (${cause})`,
          )
        } else if (risk.kind === 'volatile') {
          const which =
            risk.count === 1 ? 'the run you just added is' : `${risk.count} runs you just added are`
          onRosterError(
            `This browser refused to save the run roster - ${which} in memory only and will be lost on reload. (${cause})`,
          )
        } else {
          // Every record on screen is already stored, so a refusal lost nothing.
          onRosterError(null)
        }
      },
    )
  }, [roster, store, onRosterError])

  /**
   * The session's `modelHash -> mesh` cache, SHARED by both tabs.
   *
   * The Map is created once and never replaced, so `meshCacheRef.current` is a
   * stable object for the component's whole life — safe to pass as a prop and
   * to name in a dependency list. It is filled on every successful home solve
   * (below) and on every Compare slot's re-pick (`rememberMesh` in both
   * places, which also bounds its size), and it dies with the session, exactly
   * as a record does: a reloaded roster shows its numbers and asks for its STL.
   */
  const meshCacheRef = useRef<Map<string, LoadedMesh>>(new Map())

  /**
   * Retire whatever is in flight: bump the token so its late continuation is
   * dropped, and stop its worker. The promise rejects with 'cancelled', which
   * the stale token check above discards.
   */
  const retireRun = useCallback(() => {
    calcToken.current++
    clientRef.current?.cancel()
  }, [])

  const handleLoaded = useCallback(
    (next: LoadedMesh) => {
      // A solve in flight now answers for a mesh that is no longer on screen.
      retireRun()
      // Released at the call site rather than inside the updater below. Updaters
      // must be pure, and React double-invokes them under StrictMode, so a
      // release in there runs twice per load in development. three.js dispose
      // is idempotent, so nothing is broken today — but Viewer3D deliberately
      // leaves the hull geometry alone, so this is the only owner it has.
      if (mesh) mesh.geometry.dispose()
      setMesh(next)
      // Invalidate stale hydrostatics immediately. No auto-calculation here —
      // the user must orient the hull then click "Calculate Draft".
      setTrimResult(null)
      // The stamp dies with the result: a mesh load already blanks the answer,
      // which is why the out-of-date flag needs no mesh term of its own.
      setSolvedInputs(null)
      setDraftError(null)
      setProgress(null)
      setIsCalculating(false)
    },
    [retireRun, mesh],
  )

  // The client owns the worker, so the worker dies with the component. The
  // flag is re-armed on every mount because StrictMode mounts, unmounts and
  // mounts again — without that, development would never apply a result.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clientRef.current?.cancel()
    }
  }, [])

  const runCalculation = useCallback(
    (weightKg: number, lcgPercent: number, kgMm: number, heelDeg: number, current: LoadedMesh) => {
      const token = ++calcToken.current
      setIsCalculating(true)
      setProgress(null)
      setDraftError(null)
      try {
        const positions = positionsOf(current)
        if (positions.length === 0) {
          throw new Error('Empty mesh — the STL contained no triangles.')
        }
        // Belt and braces with the disabled Calculate button: a hull with open
        // edges cannot reach solveTrim, whatever path calls this.
        if (!current.stats.watertight.watertight) {
          throw new Error(
            `${current.stats.watertight.openEdgeCount} open edges — the solver needs a closed hull.`,
          )
        }
        if (!Number.isFinite(weightKg) || weightKg <= 0) {
          throw new Error(`Target weight must be > 0 (got ${massKg(weightKg, settings.units)}).`)
        }
        if (!Number.isFinite(kgMm) || kgMm <= 0) {
          throw new Error(`KG must be > 0 (got ${lengthMm(kgMm, settings.units)}).`)
        }
        // The solve runs in a worker: the main thread stays free to render the
        // hull and the progress bar while the waterplane sweep works.
        if (!clientRef.current) clientRef.current = new SolverClient()
        const client = clientRef.current
        client
          .run(
            {
              // Copied so this seam never hands the viewer's live buffer to the
              // client; SolverClient copies again inside run() and transfers
              // only its own copy (pinned by section 5 of
              // tests/verify-worker-protocol.ts), so the geometry's array is
              // never detached and the viewer keeps rendering.
              positions: new Float32Array(positions),
              targetKg: weightKg,
              targetLcgPercentFromBow: lcgPercent,
              kgMm,
              fixedHeelDeg: heelDeg,
              // The documented sweep, from the shared constants
              // (`src/lib/solve-params.ts`) the Compare slots import too: one
              // literal, so the two flows can never drift onto the solver's
              // narrower +-3.5 degrees fallback.
              maxTrimDeg: MAX_TRIM_DEG,
              trimStepDeg: TRIM_STEP_DEG,
              // The water this run floats in: the density mapping happens once,
              // inside solveInFleet, and every path shares it.
              water: settings.water,
            },
            (p) => {
              if (calcToken.current === token) setProgress({ done: p.done, total: p.total })
            },
          )
          .then(
            (trim) => {
              if (calcToken.current !== token || !mountedRef.current) return
              setTrimResult(trim)
              // The stamp: this run's OWN conditions — the four values the
              // closure was called with, the applied heel included, never the
              // form's fields, which may have moved on while the worker ran.
              // Built ONCE here and shared with the record below, so the
              // out-of-date flag and the roster entry cannot describe
              // different solves.
              const solved: SlotInputs = {
                weightKg,
                lcgPctLwl: lcgPercent,
                kgMm,
                heelDeg,
                water: settings.water,
              }
              setSolvedInputs(solved)
              setIsCalculating(false)
              setProgress(null)
              // The hull is now identified in the session cache, so picking
              // this solve's record in the Compare tab shows the overlay
              // without a re-upload.
              rememberMesh(meshCacheRef.current, current)
              // Auto-roster (design spec Part 1): every successful home solve
              // leaves a record behind; deleting stays manual. The inputs are
              // the stamp above — this run's OWN values — so the record
              // reproduces the result sitting beside it. An empty hash means the
              // page could not hash the file, so the record could never be
              // matched to its STL again and none is written.
              if (current.sha256Hex !== '') {
                try {
                  addRecord(recordFromSolve(current.fileName, current.sha256Hex, solved, trim))
                } catch {
                  // The roster is auxiliary: the solve succeeded and its
                  // numbers are on screen. The values reaching this path are
                  // the form's own parsed ones (Calculate is gated on them),
                  // so this only ever fires on a refusal the form already
                  // blocks — and an unwritten record costs nothing.
                }
              }
            },
            (err: unknown) => {
              // Tested before the guard below, so it stays the single authority:
              // a cancelled run clears the in-progress UI and nothing else —
              // neither an error panel nor the previous result on screen.
              // (retireRun also bumps the token, so this usually discards it
              // earlier still; that redundancy is deliberate, not a bug.)
              if (err instanceof Error && err.message === 'cancelled') {
                if (calcToken.current === token && mountedRef.current) {
                  setIsCalculating(false)
                  setProgress(null)
                }
                return
              }
              if (calcToken.current !== token || !mountedRef.current) return
              setTrimResult(null)
              // Beside every clear of the result: the stamp describes a result
              // that is no longer on screen, so an error must not leave it
              // behind for the flag to read as current.
              setSolvedInputs(null)
              setDraftError(err instanceof Error ? err.message : 'Draft calculation failed.')
              setIsCalculating(false)
              setProgress(null)
            },
          )
      } catch (err) {
        if (!mountedRef.current) return
        setTrimResult(null)
        setSolvedInputs(null)
        setDraftError(err instanceof Error ? err.message : 'Draft calculation failed.')
        setIsCalculating(false)
        setProgress(null)
      }
    },
    // settings.water and settings.units are read inside because this closure
    // hands the water to the worker and to the record's stamp, and spells the
    // two guard messages' values in the session's own unit; naming both here
    // keeps a settings change from being invisible to the next run.
    [addRecord, settings.water, settings.units],
  )

  const calculateDraft = useCallback(() => {
    if (!mesh) {
      setDraftError('Load an STL hull first.')
      return
    }
    // Belt and braces with the disabled button. The values are non-null here
    // exactly when the button is enabled, so this branch only runs if the
    // form is called by something else.
    if (weightKg === null || lcgPercent === null || kgMm === null) {
      setDraftError(inputError ?? 'The inputs must be numbers.')
      return
    }
    // The water reaches the solve through `runCalculation` below, which names
    // it in its own list — so a settings change rebuilds that closure and this
    // one with it, without this list carrying a term it never reads.
    runCalculation(weightKg, lcgPercent, kgMm, appliedHeel, mesh)
  }, [
    mesh,
    // `appliedHeel` carries the two `inputs` terms this closure used to name:
    // the toggle and the slider reach it through the one hoisted rule, so the
    // list gets shorter rather than longer.
    appliedHeel,
    weightKg,
    lcgPercent,
    kgMm,
    inputError,
    runCalculation,
  ])

  const cancelCalculation = useCallback(() => {
    retireRun()
    setProgress(null)
    setIsCalculating(false)
  }, [retireRun])

  /**
   * The only path that ever changes geometry: an explicit Apply on the
   * metres notice. rescaleMesh copies into a new buffer (the viewer keeps
   * drawing the old one until handleLoaded swaps it), and handleLoaded
   * disposes that old geometry — so nothing is mutated in place, and the new
   * mesh id remounts the viewer.
   */
  const applyScale = useCallback(() => {
    const advice = mesh?.scaleAdvice
    if (!mesh || !advice || advice.kind !== 'metres') return
    handleLoaded(rescaleMesh(mesh, advice.factor))
  }, [mesh, handleLoaded])

  const s = mesh?.stats
  // A litre of displaced water carries its own density in kg, so the same
  // hull's ceiling rises 2.5% in salt — the plan's one allowed app-side
  // mass conversion, and it goes through the named constant.
  const maxKg = s ? (s.volumeLiters * WATER_DENSITY_KG_PER_M3[settings.water]) / 1000 : null
  // Largest extent in mm — the Hull section's unit notice reads this.
  const maxDim = s ? Math.max(s.bounds.size.x, s.bounds.size.y, s.bounds.size.z) : 0

  // Warnings, not errors: both still produce a solve, just one whose numbers
  // nobody should trust. Neither blocks Calculate, per the plan.
  const weightOverCapacity =
    weightKg !== null && maxKg !== null && weightKg > maxKg
      ? settings.water === 'fresh'
        ? `Heavier than the hull's ${volumeLiters(maxKg, settings.units)} volume — it would sink.`
        : `Heavier than the hull's ${massKg(maxKg, settings.units)} capacity in salt water (ρ ${WATER_DENSITY_KG_PER_M3.salt} kg/m³) — it would sink.`
      : null
  // KG is a height above the keel, so the hull's depth is the only ceiling
  // that means anything, and it is read from this mesh rather than assumed.
  const kgAboveDeck =
    kgMm !== null && s !== undefined && kgMm > s.bounds.size.z
      ? `KG ${lengthMm(kgMm, settings.units)} is above the deck (${lengthMm(s.bounds.size.z, settings.units)} of hull) — GM stops meaning anything up there.`
      : null

  // The conditions NOW on screen, in the shape the flag compares — null when
  // any of the three numbers is missing, because an empty field is not a
  // condition: there is nothing to be current against, so an incomplete form
  // reads 'off' rather than 'stale'. The heel and the water here are the two
  // values a run would consume, not the raw slider, which is what makes this an
  // honest pair with the stamp.
  const currentInputs: SlotInputs | null =
    weightKg !== null && lcgPercent !== null && kgMm !== null
      ? { weightKg, lcgPctLwl: lcgPercent, kgMm, heelDeg: appliedHeel, water: settings.water }
      : null
  // Derived per render from the stamp against the form — nothing is stored
  // between them, and a units change cannot reach it (`SlotInputs` carries no
  // unit system). With no stamp the look is 'off': the accent-filled button,
  // unchanged from before the indicator, and it stays enabled so a first solve
  // is still one click away.
  const look = calculateLook(currentInputs, solvedInputs)

  // The one gate the Calculate button and the run share: a hull, a closed one,
  // three usable numbers, and no solve already in flight.
  const canCalculate =
    mesh !== null && s?.watertight.watertight === true && inputError === null && !isCalculating

  return (
    <div className="flex h-full overflow-hidden">
      <Rail tab={tab} onTab={setTab} onOpenSettings={openSettings} settingsOpen={settingsOpen} />
      <main className="flex min-w-0 flex-1 flex-col">
        {/*
          The storage warnings sit ABOVE both tabs on purpose: they are raised
          by the ANALYZE tab (every home solve auto-rosters its run), so a
          Compare-only banner tells the user about a loss they have already
          caused, only once they happen to switch.

          Two banners, not one: the roster one clears itself on every
          SUCCESSFUL roster write, and a single shared state meant that
          clearing also wiped the desktop settings write's refusal, which is
          raised asynchronously and is the only record that the user's saved
          state never reached disk. */}
        {[settingsError, rosterError]
          .filter((message): message is string => message !== null)
          .map((message) => (
            <p
              key={message}
              className="shrink-0 border-b border-warn/40 bg-warn/10 px-4 py-2 text-[11px] text-warn"
              role="status"
            >
              {message}
            </p>
          ))}
        {/*
          Both tabs stay MOUNTED for the whole session - switching only hides one
          (and the settings WINDOW stays mounted beside them, hidden by its own
          class when closed). A tab's state dies with its component (the Compare slots,
          their loaded hulls and live solves, above all), so the old conditional
          render wiped everything on every switch. A hidden tab costs one
          idle render loop; its ResizeObserver re-fits it when shown again.

          INSIDE the provider: every readout in every pane is one spelling of
          the millimetres and kilograms the solver produced, so all of them read
          the same unit system instead of each choosing its own.
        */}
        <UnitsProvider units={settings.units}>
          <div
            className={tab === 'analyze' ? 'flex min-h-0 flex-1 flex-col lg:flex-row' : 'hidden'}
          >
            <AnalyzeStage
              mesh={mesh}
              result={trimResult}
              heelDeg={appliedHeel}
              onLoaded={handleLoaded}
              modelsPath={settings.modelsPath}
            />
            <ConditionsPanel
              inputs={inputs}
              parsed={parsedInputs}
              onChange={(patch) => setInputs((prev) => ({ ...prev, ...patch }))}
              onCalculate={calculateDraft}
              onCancel={cancelCalculation}
              isCalculating={isCalculating}
              progress={progress}
              canCalculate={canCalculate}
              look={look}
              hasMesh={mesh !== null}
              watertight={s?.watertight.watertight ?? true}
              openEdgeCount={s?.watertight.openEdgeCount ?? 0}
              draftError={draftError}
              weightOverCapacity={weightOverCapacity}
              kgAboveDeck={kgAboveDeck}
              scaleAdvice={mesh?.scaleAdvice}
              maxDim={maxDim}
              onApplyScale={applyScale}
            >
              <ResultsPanel
                result={trimResult}
                solvedWater={solvedInputs?.water ?? null}
                mesh={mesh}
                solving={isCalculating}
              />
            </ConditionsPanel>
          </div>
          <div className={tab === 'compare' ? 'flex min-h-0 flex-1' : 'hidden'}>
            <CompareView
              roster={roster}
              onAddRecord={addRecord}
              onDeleteRecord={removeRecord}
              meshCache={meshCacheRef.current}
              water={settings.water}
              defaults={settings.defaults}
              modelsPath={settings.modelsPath}
            />
          </div>
          {/*
            The settings window, mounted for the whole session like the two
            tabs and hidden by its own class when closed - the same
            stay-mounted rule, for a sharper reason here: the pane holds three
            raw field strings, and an unmount would throw away a half-typed
            default and re-seed it from the bag, which reads as the settings
            having reverted. It sits INSIDE the provider because the pane
            spells its numbers in the session's unit.
          */}
          <SettingsOverlay
            settings={settings}
            onChange={patchSettings}
            onClose={closeSettings}
            open={settingsOpen}
          />
        </UnitsProvider>
      </main>
    </div>
  )
}

/**
 * Boot: the only place left that knows which host it is on.
 *
 * The settings bag is read BEFORE the shell mounts. `defaultInputFields` and
 * `readRoster` run in state initialisers, so on the desktop — where the bag is
 * one IPC round trip to a JSON file — rendering first would show the defaults
 * and then swap them under the user. Everything after the await is the same
 * shell a browser tab mounts.
 */
export default function App() {
  const [store, setStore] = useState<SettingsStore | null>(null)
  // A refused settings write IS surfaced rather than swallowed: the runs stay in
  // memory and the app keeps working, but a saved run that never reached disk is
  // a lie the user finds out about at the next launch. This is the DESKTOP
  // write's refusal, reported here after the fact; the roster's own refusal is
  // classified by the shell into the separate roster banner, which is why there
  // are two states and not one.
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [rosterError, setRosterError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    // No `.catch` here on purpose: `loadSettingsStore` never rejects (both
    // transports guard their own read and `isTauri()` only reads a boolean), and
    // a fallback that cannot run is dead code that hides the real contract -
    // see the note on `loadSettingsStore` itself.
    loadSettingsStore((key, cause) => {
      if (!live) return
      // The roster key is NOT reported here: the shell's own effect already
      // classifies that refusal through `rosterWriteRisk`, which says whether
      // the runs are really lost or merely still stored. A second, general
      // banner for the same write would be noise on top of the accurate one.
      if (key === COMPARE_STORAGE_KEY) return
      setSettingsError(
        `Settings were not written to disk - they are held in memory only and will be lost. (${cause})`,
      )
    }).then((next) => {
      if (live) setStore(next)
    })
    return () => {
      live = false
    }
  }, [])

  if (store === null) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-[12px] text-ink-3">Loading settings…</p>
      </div>
    )
  }

  return (
    <AppShell
      store={store}
      settingsError={settingsError}
      rosterError={rosterError}
      onRosterError={setRosterError}
    />
  )
}
