import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import {
  type CompareOverlaySlot,
  columnIsStale,
  compareOverlayCaption,
  conditionsDiffer,
  inputsProblem,
  inputsUsable,
  type SlotInputs,
} from '../lib/compare'
import type { TrimSolveResult, WaterKind } from '../lib/hydrostatics'
import type { DefaultConditions, UnitSystem } from '../lib/settings'
import { SlotSolver } from '../lib/slot-solver'
import CompareDifference from './CompareDifference'
import CompareGzChart from './CompareGzChart'
import CompareStage from './CompareStage'
import CompareTable, { type CompareColumn } from './CompareTable'
import SlotPanel from './SlotPanel'
import { useUnits } from './UnitsProvider'
import type { LoadedMesh } from './Upload'

/**
 * The Compare tab: two live slots over one shared water surface, and the
 * difference between them. Nothing here outlives a reload — the roster that
 * used to sit in this tab was removed, so a slot holds its STL, its own
 * conditions and its own live solve, and nothing else.
 *
 * What lives here rather than in the panels:
 *
 *  - the slot state itself, because two slots, the table and the stage all
 *    read the same slot and must never hold two copies of it;
 *  - one `SlotSolver` per slot (`lib/slot-solver.ts`), so editing slot A can
 *    never cancel slot B's worker;
 *  - the slot logic over ONE session-wide geometry cache, which App owns and
 *    shares with the home tab (keyed by the STL's hash): a slot shows the
 *    stage when it has its mesh, and shows its numbers and asks for the STL
 *    when it does not.
 *
 * The LAYOUT is the Compare tab's argument: the stage owns the width, the
 * panel owns the numbers. The panel leads with the six metrics that decide a
 * comparison and keeps the full table behind one button, because a 23-row
 * table read as the page's headline makes the comparison unreadable.
 *
 * The OPENING is the Analyze tab's own: the stage carries the SAME `Upload`
 * card with its Browse button OFF (one component spells the look, so the two
 * cannot drift; but this tab's hulls are loaded through the slots in the side
 * panel, and a second Browse control on the stage would be a second front door
 * to them) over the drafting grid the loaded stage draws on, and the panel
 * opens on the skeleton of the readout it becomes - em-dash rows over empty
 * tracks, a righting-arm plate with axes and no curve - rather than on a
 * sentence about paperwork.
 */

/**
 * Pinned here for Task 7's wire-in (the plan's Step 1 asks for the final
 * shape). App owns the mesh and the conditions; this component owns the slots
 * and nothing above them.
 */
interface CompareViewProps {
  /**
   * The global water setting, for slots that are EMPTY: one following the
   * setting means a change made while a slot is waiting for its STL is the
   * water that slot eventually solves at. A slot that HAS a water keeps it:
   * its answer came from that water, and re-watering it would solve a
   * different run than the one on screen. One rule for both, stated here
   * rather than at each call site.
   */
  water: WaterKind
  /**
   * The Settings page's default conditions, pushed live into BOTH slots and
   * used to construct a fresh or cleared one. Editing them in Settings
   * overwrites each slot's three numeric conditions (keeping heel and water)
   * and bumps `pickSeq` so the panel's raw strings re-seed; a loaded slot then
   * re-solves through its existing debounce.
   */
  defaults: DefaultConditions
  /**
   * The Settings page's models folder, handed to each panel's native STL
   * dialog as its start folder. Empty means the system default.
   */
  modelsPath?: string
}

/** What one slot holds: its mesh, its conditions, and its own live solve. */
export interface SlotState {
  /** The slot's own STL; null while the dropzone is showing. */
  mesh: LoadedMesh | null
  /** The slot's conditions, editable; never frozen, because they are its own. */
  inputs: SlotInputs
  /** The live solve result; null until a solve has answered this session. */
  live: TrimSolveResult | null
  /**
   * The conditions `live` was solved at - null exactly when `live` is null.
   *
   * An edit does not drop `live` (the table would go blank mid-typing), so
   * `inputs` move on while `live` still answers to the OLD ones. Every
   * consumer that shows the pair together - the table, the conditions note,
   * the stage - reads the result's own conditions, never the edited ones.
   */
  liveInputs: SlotInputs | null
  solving: boolean
  progress: { done: number; total: number } | null
  error: string | null
  /**
   * Bumped whenever the slot's fields must fall back to its conditions, so
   * the panel remounts: a key on the inputs alone would let a re-seeded slot
   * keep whatever was typed into the strings while it showed the old ones.
   */
  pickSeq: number
}

/** ~300 ms of quiet between an edit and the re-solve it triggers. */
const SOLVE_DEBOUNCE_MS = 300

/**
 * A slot with nothing in it, seeded from ONE constructor so a settings
 * change and a fresh slot can never disagree.
 *
 * The water comes from the caller (the global setting), and the three numbers
 * from the Settings page's default conditions bag, threaded down from App -
 * one list of defaults in the app, read where it is set rather than out of a
 * module constant. Heel is not in that bag: a new slot is upright.
 */
function emptySlot(water: WaterKind, defaults: DefaultConditions): SlotState {
  return {
    mesh: null,
    // The documented defaults: they only ever surface through an empty slot,
    // and no such slot has numbers to solve.
    inputs: {
      weightKg: defaults.weightKg,
      lcgPctLwl: defaults.lcgPctLwl,
      kgMm: defaults.kgMm,
      heelDeg: 0,
      water,
    },
    live: null,
    liveInputs: null,
    solving: false,
    progress: null,
    error: null,
    pickSeq: 0,
  }
}

function positionsOf(mesh: LoadedMesh): Float32Array {
  return mesh.geometry.getAttribute('position').array as Float32Array
}

/**
 * The red line a slot's panel shows, or null while it may solve.
 *
 * Derived per render, not stored in the slot: the band quotes a range in the
 * session's own unit, and a stored copy kept the spelling it was written in
 * until the next solve ran - the one line in the tab that named the rules and
 * went stale on a units switch, while the fields beside it re-spelled on the
 * spot. The gates are read in the same order the flow reads them, so an open
 * hull names its edge count rather than a field.
 *
 * A slot with no STL in memory has no band: its solve effect returns at the
 * mesh check, nothing is being held back, and the panel's own "no STL is
 * loaded" note already says the conditions are solved once one is.
 */
function slotBand(slot: SlotState, units: UnitSystem): string | null {
  if (slot.mesh === null) return null
  const { watertight, openEdgeCount } = slot.mesh.stats.watertight
  if (!watertight) return `${openEdgeCount} open edges - the solver needs a closed hull.`
  return inputsProblem(slot.inputs, units)
}

/**
 * What one slot contributes to the stage, from the two facts the picture is
 * built from: an STL in memory and a result to pose it with.
 *
 * The stage draws a hull only with BOTH, and with the roster gone a result in
 * a slot is always that slot's OWN live solve — so a drawn hull is always the
 * solved hull, and there is no third state between them.
 */
function overlaySlot(hasMesh: boolean, hasResult: boolean): CompareOverlaySlot {
  if (hasMesh && hasResult) return 'shown'
  if (hasMesh) return 'loaded'
  return 'empty'
}

/**
 * Is this slot's displayed answer out of date with its own conditions?
 *
 * Two ways to be out of date, and the table says so in both: a re-solve is in
 * flight, or the conditions have moved on and the new solve has not answered
 * yet (the ~300 ms debounce, and the frame before the solver even starts).
 * The test is the LIVE answer's own conditions against the slot's current
 * ones - never the numbers being typed into, which are the slot's `inputs`.
 *
 * Exported for the display suite: it drives real slot states through this and
 * renders the note the Difference block then shows, because the join between
 * the table's flag and the block's note is the thing a pinned string factory
 * cannot see. Two reads of one flag, not two derivations of it.
 */
export function columnStale(slot: SlotState): boolean {
  return columnIsStale(slot.liveInputs, slot.solving, slot.inputs)
}

/**
 * One slot's live solve session.
 *
 * An edit schedules a re-solve ~300 ms later; the next edit cancels the run
 * that was in flight, and only THAT slot's — the other keeps its worker. A
 * `cancelled` rejection is swallowed rather than shown: it is this hook's own
 * supercession, and its replacement run already owns the status line.
 *
 * When the slot's inputs fall outside the form's gate the slot stops solving
 * and DROPS its live result, so what stays on screen is nothing rather than
 * a number that no longer answers to the conditions being edited. An open
 * (non-watertight) hull is the same kind of stop, checked first: it names
 * the open-edge count instead of an input.
 */
function useSlotSolve(
  slot: SlotState,
  setSlot: Dispatch<SetStateAction<SlotState>>,
  solver: SlotSolver,
) {
  // The five usable inputs (the water included), destructured so the effect's
  // captures ARE its dependency list: depending on `slot.inputs` (a fresh
  // object per edit) or on the whole object would re-solve on every write,
  // and a progress tick must never restart the debounce.
  const { mesh } = slot
  const { weightKg, lcgPctLwl, kgMm, heelDeg, water } = slot.inputs
  useEffect(() => {
    if (!mesh) return
    const conditions = { weightKg, lcgPctLwl, kgMm, heelDeg, water }
    // The hull's own gate comes first, exactly as the home flow's does (App
    // checks the open edges before it checks the inputs): an open hull must
    // not reach solveTrim on this path either. The slot stops rather than
    // reporting a clipped hull the solver could not close.
    //
    // Neither gate WRITES a message here. The panel's band is derived per
    // render from the conditions now on screen (`inputsProblem`, plus the open
    // -edge count) - a stored copy kept the spelling it was written in until
    // the next solve ran, so the one line that names the rules was the one
    // line that went stale on a units switch. `error` belongs to a solve that
    // actually threw, which is why the stop path clears it: a stale band or a
    // stale failure message must not outlive the render it described.
    if (!mesh.stats.watertight.watertight || !inputsUsable(conditions)) {
      setSlot((prev) =>
        prev.error === null && prev.live === null && prev.liveInputs === null && !prev.solving
          ? prev
          : {
              ...prev,
              error: null,
              live: null,
              liveInputs: null,
              solving: false,
              progress: null,
            },
      )
      return
    }
    let alive = true
    setSlot((prev) => (prev.solving ? prev : { ...prev, solving: true, error: null }))
    const timer = setTimeout(() => {
      solver
        .solve(positionsOf(mesh), conditions, (p) => {
          if (!alive) return
          setSlot((prev) => ({ ...prev, progress: { done: p.done, total: p.total } }))
        })
        .then(
          (result) => {
            if (!alive) return
            setSlot((prev) => ({
              ...prev,
              live: result,
              // The conditions this answer belongs to, captured before any
              // later edit could move `inputs` out from under it.
              liveInputs: conditions,
              solving: false,
              progress: null,
              error: null,
            }))
          },
          (err: unknown) => {
            if (!alive) return
            if (err instanceof Error && err.message === 'cancelled') return
            setSlot((prev) => ({
              ...prev,
              solving: false,
              progress: null,
              live: null,
              liveInputs: null,
              error: err instanceof Error ? err.message : 'The solve failed.',
            }))
          },
        )
    }, SOLVE_DEBOUNCE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
      solver.cancel()
    }
    // The usable inputs - water included, so an edit to it re-solves at the
    // slot's own water - the mesh identity, and the stable setter and solver
    // are the whole trigger. Nothing else is: the session's units are not a
    // condition a solve runs at, only a spelling of what is on screen, so a
    // units change re-spells the panel's own strings and re-derives the band
    // per render without spending a worker run on it.
  }, [mesh, weightKg, lcgPctLwl, kgMm, heelDeg, water, setSlot, solver])
}

/**
 * The empty righting-arm plate: axes, no curve, both slots named.
 *
 * The Analyze tab's readout opens on this same shape, and it is the size of
 * the chart that replaces it so the panel does not jump when a run lands. It
 * carries no numbers: a placeholder holding values would be a claim about a
 * sweep that never ran.
 */
function EmptyGzPlate() {
  const { units } = useUnits()
  return (
    <div className="relative h-[190px] rounded-lg border border-dashed border-line-2 bg-white/[0.01]">
      <span className="absolute left-3 top-2 text-[11px] text-ink-3">
        GZ ({units === 'imperial' ? 'in' : 'mm'})
      </span>
      <div className="absolute inset-x-3 bottom-2 flex justify-between border-t border-line-2 pt-1 text-[11px] text-ink-3">
        <span>0</span>
        <span>15°</span>
        <span>30°</span>
        <span>45°</span>
      </div>
    </div>
  )
}

export default function CompareView({ water, defaults, modelsPath = '' }: CompareViewProps) {
  /**
   * BOTH slots in ONE piece of state, so the stage's "Swap A / B" is a swap
   * and not a copy: two separate states would need their contents exchanged
   * one after the other, and a re-render in between would show the same hull
   * in both slots.
   */
  const [slots, setSlots] = useState<[SlotState, SlotState]>(() => [
    emptySlot(water, defaults),
    emptySlot(water, defaults),
  ])
  const [slotA, slotB] = slots
  // One solver per slot, created once: `SlotSolver` spawns no worker until it
  // solves, so an idle Compare tab costs nothing.
  const [solvers] = useState<[SlotSolver, SlotSolver]>(() => [new SlotSolver(), new SlotSolver()])
  // Stable per-index setters: the solve effect names its setter in its own
  // dependency list, so a setter rebuilt per render would re-solve on every
  // progress tick.
  const setSlot = useCallback((index: 0 | 1, update: SetStateAction<SlotState>) => {
    setSlots((prev) => {
      const next = [...prev] as [SlotState, SlotState]
      next[index] = typeof update === 'function' ? update(prev[index]) : update
      return next
    })
  }, [])
  const setSlotA = useCallback((update: SetStateAction<SlotState>) => setSlot(0, update), [setSlot])
  const setSlotB = useCallback((update: SetStateAction<SlotState>) => setSlot(1, update), [setSlot])
  // The full table is behind one button, exactly as "All values" is on the
  // Analyze tab.
  const [tableOpen, setTableOpen] = useState(false)

  // The session's unit, for the two strings that spell a quantity out: a
  // slot's field labels and the band a slot's panel shows when its conditions
  // fall outside the form's gate. It is a re-spelling throughout - the slot
  // inputs it labels are unit-free (kg / mm / %), so switching units renames
  // what is on screen and changes nothing it answers to.
  const { units } = useUnits()

  useSlotSolve(slotA, setSlotA, solvers[0])
  useSlotSolve(slotB, setSlotB, solvers[1])

  /**
   * Default conditions follow the settings edit into the slot's own inputs.
   *
   * Both slots take the three new numbers, preserving each slot's heel and
   * water, and bump `pickSeq` so its panel remounts and its raw field strings
   * show the new defaults (a slot with a half-typed string never lifted them).
   * `useSlotSolve` watches the three conditions, so a loaded slot re-solves at
   * the new values through its existing debounce; an empty slot has nothing
   * to solve. Identity on `defaults` is the trigger - every Settings edit
   * hands down a fresh object, while a units change alone does not.
   */
  const lastDefaults = useRef(defaults)
  useEffect(() => {
    if (lastDefaults.current === defaults) return
    lastDefaults.current = defaults
    setSlots(
      (prev) =>
        prev.map((slot) => ({
          ...slot,
          inputs: {
            ...slot.inputs,
            weightKg: defaults.weightKg,
            lcgPctLwl: defaults.lcgPctLwl,
            kgMm: defaults.kgMm,
          },
          pickSeq: slot.pickSeq + 1,
        })) as [SlotState, SlotState],
    )
  }, [defaults])

  /**
   * An empty slot follows the global water setting.
   *
   * A settings change made while a slot is waiting for its STL must be the
   * water that slot eventually solves at, so the change is written straight
   * into the slot's inputs — and because `useSlotSolve` names the water in
   * its own dependency list, the existing debounce-and-re-solve does the
   * rest, with no new mechanism.
   *
   * "No answer yet" is the whole of the rule: a slot with a live solve holds
   * the water its answer came from, and dragging it onto the new setting
   * would leave a fresh-water answer on screen labelled salt. An empty slot
   * holds no answer, so there is no stale flag to raise here — there is
   * nothing on screen to be stale against.
   */
  useEffect(() => {
    setSlots(
      (prev) =>
        prev.map((slot) =>
          slot.liveInputs === null && slot.inputs.water !== water
            ? { ...slot, inputs: { ...slot.inputs, water } }
            : slot,
        ) as [SlotState, SlotState],
    )
  }, [water])

  // Unmount retires both in-flight solves. The solve effect's own cleanup does
  // the same on every re-run, so this only covers the whole tab going away;
  // StrictMode's double mount is harmless because cancelling a solver that is
  // not solving is a no-op (`SlotSolver` spawns no worker until it solves).
  useEffect(() => {
    return () => {
      for (const solver of solvers) solver.cancel()
    }
  }, [solvers])

  /**
   * Pick an STL for a slot: it becomes this slot's mesh, and `pickSeq`
   * advances so the panel remounts and its field strings fall back to the
   * slot's own conditions instead of whatever was typed in while the previous
   * hull was showing.
   */
  const attachMesh = useCallback(
    (index: 0 | 1, mesh: LoadedMesh) => {
      // The new geometry invalidates the live answer: until its own solve
      // lands there is nothing to pose it with, and nothing on screen may
      // keep reading the previous hull's numbers off it.
      setSlot(index, (prev) => ({
        ...prev,
        mesh,
        live: null,
        liveInputs: null,
        solving: false,
        progress: null,
        error: null,
      }))
    },
    [setSlot],
  )

  /**
   * Forget a slot's STL, on the panel's explicit "Clear model": the dropzone
   * comes back and the live answer goes, while the typed conditions stay. A
   * hull is CHANGED through "Replace STL" - the picker opens - so this is the
   * unload, not the swap.
   */
  const clearMesh = useCallback(
    (index: 0 | 1) => {
      setSlot(index, (prev) => ({
        ...prev,
        mesh: null,
        live: null,
        liveInputs: null,
        solving: false,
        progress: null,
        error: null,
      }))
    },
    [setSlot],
  )

  /** Empty a slot completely: its hull, its numbers and its answer all go. */
  const clearSlot = useCallback(
    (index: 0 | 1) => {
      // Re-seeded through the same constructor, at the current global water:
      // a cleared slot is an empty slot, and empty slots follow the setting.
      setSlot(index, emptySlot(water, defaults))
    },
    [setSlot, water, defaults],
  )

  /** Exchange the two slots, hulls and all. */
  const swapSlots = useCallback(() => {
    setSlots((prev) => [prev[1], prev[0]])
  }, [])

  const editInputs = (index: 0 | 1, inputs: SlotInputs) => {
    setSlot(index, (prev) => ({ ...prev, inputs }))
  }

  // What each column DISPLAYS: the slot's own live solve, or nothing. The
  // stage reads the same pair.
  const resultA = slotA.live
  const resultB = slotB.live
  // The conditions that pair ANSWERS to: the live solve's own while it is
  // live (an edit moves `inputs` without invalidating the answer on screen).
  // Never the edited fields: the note compares what is displayed, and pairing
  // displayed results with edited targets would assert a solve at conditions
  // that never ran.
  const shownInputs = (slot: SlotState): SlotInputs => slot.liveInputs ?? slot.inputs
  const columnA: CompareColumn = {
    // The live answer's own mesh names the column: after a "Replace STL"
    // re-pick the old answer is gone, so a name over the numbers is always
    // the file those numbers were solved on.
    name: slotA.mesh?.fileName ?? null,
    result: resultA,
    // Conditions only when the column has numbers to pair them with: a mesh
    // whose solve has not landed (or failed) has no result, and a "different
    // conditions" note about a column without numbers asserts a comparison
    // that does not exist.
    inputs: resultA !== null ? shownInputs(slotA) : null,
    // A re-solve is in flight, or the conditions have moved on and the new
    // solve has not answered yet: the numbers on screen still answer to the
    // previous conditions, and the table says so instead of letting the delta
    // column imply they are the current ones.
    stale: columnStale(slotA),
  }
  const columnB: CompareColumn = {
    name: slotB.mesh?.fileName ?? null,
    result: resultB,
    inputs: resultB !== null ? shownInputs(slotB) : null,
    stale: columnStale(slotB),
  }

  // The conditions the two DISPLAYED results differ in. The note is a claim
  // about a comparison, so it only appears when both columns have numbers.
  const conditions =
    columnA.inputs && columnB.inputs ? conditionsDiffer(columnA.inputs, columnB.inputs) : []
  const caption = compareOverlayCaption({
    a: overlaySlot(slotA.mesh !== null, resultA !== null),
    b: overlaySlot(slotB.mesh !== null, resultB !== null),
  })
  const nameA = slotA.mesh?.fileName ?? null
  const nameB = slotB.mesh?.fileName ?? null
  const anyResult = resultA !== null || resultB !== null

  return (
    <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
      <CompareStage
        meshA={slotA.mesh}
        meshB={slotB.mesh}
        resultA={resultA}
        resultB={resultB}
        nameA={nameA}
        nameB={nameB}
        caption={caption}
        onSwap={swapSlots}
        onLoadMesh={(mesh) => (slotA.mesh ? attachMesh(1, mesh) : attachMesh(0, mesh))}
        modelsPath={modelsPath}
      />

      <aside className="flex w-full shrink-0 flex-col border-t border-line bg-page lg:w-[420px] lg:border-t-0 lg:border-l">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {/* Conditions: the two slots, side by side. */}
          <p className="mb-2 text-[11px] font-medium text-ink-3">Conditions</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SlotPanel
              key={`A#${slotA.pickSeq}#${units}`}
              label="A"
              slot={slotA}
              band={slotBand(slotA, units)}
              onInputs={(inputs) => editInputs(0, inputs)}
              onMesh={(mesh) => attachMesh(0, mesh)}
              onClearMesh={() => clearMesh(0)}
              onClearSlot={() => clearSlot(0)}
              modelsPath={modelsPath}
            />
            <SlotPanel
              key={`B#${slotB.pickSeq}#${units}`}
              label="B"
              slot={slotB}
              band={slotBand(slotB, units)}
              onInputs={(inputs) => editInputs(1, inputs)}
              onMesh={(mesh) => attachMesh(1, mesh)}
              onClearMesh={() => clearMesh(1)}
              onClearSlot={() => clearSlot(1)}
              modelsPath={modelsPath}
            />
          </div>

          {/*
            The comparison block, MOUNTED ALWAYS.

            With no run on screen it is a SKELETON rather than a sentence: the
            six rows stand as em-dashes over empty tracks, dimmed by the
            block's own `both` rule, and the righting-arm plate below is axes
            with no curve. The Analyze tab's readout opens on exactly this
            shape, so both tabs open the same way - as the readout they become
            rather than as paperwork - and one component answers for both the
            empty frame and the loaded one, so the two can never drift apart.
          */}
          <CompareDifference
            a={resultA}
            b={resultB}
            conditions={conditions}
            staleA={columnA.stale}
            staleB={columnB.stale}
          >
            {/*
              The two righting-arm curves, drawn between the metrics and the
              sentence that reads them: the numbers say which is bigger, the
              curves show the shape behind it, and the verdict says what it
              means.

              B's chip is named once its slot has a curve - and while the plate
              stands for BOTH slots' curves, because a legend with one chip
              reads as the single-hull chart this tab never is.
            */}
            <div className="mt-4">
              <div className="mb-2 flex items-center gap-2">
                <h2 className="text-[11px] font-medium text-ink-3">Righting arm (GZ)</h2>
                <span className="flex-1" />
                <span className="flex items-center gap-3 text-[11px] text-ink-2">
                  <span className="flex items-center gap-1">
                    <i className="h-0.5 w-3 rounded-full bg-[#38bdf8]" />A
                  </span>
                  {(resultB !== null || !anyResult) && (
                    <span className="flex items-center gap-1">
                      <i className="h-0.5 w-3 rounded-full bg-[#fb923c]" />B
                    </span>
                  )}
                </span>
              </div>
              {anyResult ? <CompareGzChart a={resultA} b={resultB} /> : <EmptyGzPlate />}
            </div>
          </CompareDifference>

          {tableOpen && (
            <div className="mt-4 border-t border-line pt-3">
              <CompareTable a={columnA} b={columnB} />
            </div>
          )}
        </div>

        {/* The footer is OUTSIDE the scroll area, so nothing can slide under
            it - the same shape as the Analyze tab's "All values". */}
        <div className="border-t border-line px-5 py-2">
          <button
            type="button"
            onClick={() => setTableOpen((open) => !open)}
            aria-expanded={tableOpen}
            className="flex w-full items-center justify-between text-[12px] text-ink-2 transition-colors hover:text-ink active:scale-[0.98]"
          >
            <span>All metrics</span>
            <span className="text-[11px]">{tableOpen ? '▴' : '▾'}</span>
          </button>
        </div>
      </aside>
    </div>
  )
}
