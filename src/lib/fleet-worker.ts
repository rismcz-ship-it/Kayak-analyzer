// One job at a time, on a nested worker.
//
// The trim sweep and the GZ curve are batches of independent angle solves. This
// module is the unit of work for ONE of those solves: the coordinator
// (src/lib/solver-fleet.ts) sends it an init carrying the decimated mesh plus
// the scalars an angle needs, then a stream of tiny angle jobs. It answers with
// the same object the serial path would have built for that angle, so the
// coordinator adds no arithmetic of its own.
//
// The job bodies are deliberately plain exports (`runFleetJob`) that can be
// driven from Node: the per-job numbers are the part of the fleet that can
// drift, and driving them through `structuredClone` catches a frame that cannot
// survive a real worker boundary. The browser wiring at the bottom is the part
// only a browser shows.

import type { GZPoint, GzAngleFrame, TrimAngleFrame, TrimCandidate } from './hydrostatics'
import { evaluateTrimAngle, gzPointAt } from './hydrostatics'

/** The two frames one nested worker needs, sent once at init. */
export interface FleetFrames {
  trimFrame: TrimAngleFrame
  gzFrame: GzAngleFrame
}

export interface FleetTrimJob {
  kind: 'trim'
  /** 1-based position across the whole sweep, including failed angles. */
  index: number
  angleDeg: number
  phase: 'coarse' | 'fine'
}

export interface FleetGzJob {
  kind: 'gz'
  /** 0-based position in the GZ angle list. */
  index: number
  angleDeg: number
}

export type FleetJob = FleetTrimJob | FleetGzJob

export type FleetJobOutcome =
  | { kind: 'trim'; index: number; ok: true; candidate: TrimCandidate }
  | {
      kind: 'trim'
      index: number
      ok: false
      angleDeg: number
      phase: 'coarse' | 'fine'
      message: string
    }
  | { kind: 'gz'; index: number; ok: true; point: GZPoint }
  | { kind: 'gz'; index: number; ok: false; message: string }

/** What the coordinator sends: one init per worker, then jobs. */
export type FleetHostMessage = { type: 'init'; frames: FleetFrames } | FleetJob

/** What a worker posts back for one job. */
export type FleetWorkerMessage = FleetJobOutcome

/**
 * Run one job against a frame set and return the outcome — never a throw.
 *
 * A trim angle may legitimately fail: the serial sweep swallows an extreme
 * angle that cannot bracket, so that becomes `ok: false` and the coordinator
 * treats it as a failed candidate. A GZ failure is different: the serial curve
 * lets it escape, so the outcome is a message the coordinator turns into an
 * abort (and a serial fallback, which will raise the same error at the same
 * point in the solve).
 */
export function runFleetJob(frames: FleetFrames, job: FleetJob): FleetJobOutcome {
  try {
    if (job.kind === 'trim') {
      return {
        kind: 'trim',
        index: job.index,
        ok: true,
        candidate: evaluateTrimAngle(frames.trimFrame, job.angleDeg, job.phase),
      }
    }
    return {
      kind: 'gz',
      index: job.index,
      ok: true,
      point: gzPointAt(frames.gzFrame, job.angleDeg),
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (job.kind === 'trim') {
      return {
        kind: 'trim',
        index: job.index,
        ok: false,
        angleDeg: job.angleDeg,
        phase: job.phase,
        message,
      }
    }
    return { kind: 'gz', index: job.index, ok: false, message }
  }
}

// --- browser wiring ----------------------------------------------------------
//
// Same worker-vs-window test as solver-worker.ts: install the handler only in a
// worker global, so the module stays importable under Node/tsx and never runs a
// hydrostatics solve because a page posted it a message.

const ctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<FleetHostMessage>) => void) | null
  postMessage: (msg: unknown) => void
  importScripts?: unknown
}

let frames: FleetFrames | null = null

if (typeof ctx.importScripts === 'function' && !ctx.onmessage) {
  ctx.onmessage = (e) => {
    const data = e.data
    if ('type' in data && data.type === 'init') {
      // Structured clone of the frames happens on the post boundary: the
      // coordinator's mesh is detached from this copy by the browser, which is
      // exactly the boundary the pure path is tested against.
      frames = data.frames
      return
    }
    if (!('kind' in data)) return
    if (!frames) return
    ctx.postMessage(runFleetJob(frames, data))
  }
}
