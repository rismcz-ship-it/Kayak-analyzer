// Runs the verify-* assertion suites as parallel worker processes instead of a
// single `&&` chain. The suite list is NOT duplicated here: it is read from the
// package.json "test:suites" script, so that script stays the one place a new
// suite gets registered (and remains runnable serially on its own).
//
// Fail-fast, like the old chain: the first genuine non-zero exit aborts the run
// and kills the suites still in flight -- with their PROCESS TREES, because a
// sharded suite's children are grandchildren of this runner, and kill() reaches
// a direct child only. Suites are independent processes, so
// running them concurrently changes nothing about what is asserted -- only the
// wall time. A suite killed by that abort is a victim, not a failure; a suite
// that exceeds the timeout fails.
//
// Workers are scheduled, not batched: a finished suite's slot is refilled the
// moment it frees. Launching in waves (wait for a whole batch) idles every
// other worker on the wave's slowest member -- measured at ~34s of pure barrier
// on a 6-worker run, which is more than half of what was left to win.
//
// Run: node tests/run-suites.mjs  (or plain `npm test`, which calls this)

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const suites = []
for (const part of pkg.scripts['test:suites'].split('&&')) {
  const m = /tsx\s+tests\/(\S+\.tsx?)/.exec(part)
  if (!m) throw new Error(`cannot parse a suite out of: ${part.trim()}`)
  suites.push(m[1])
}

// Registration preflight: the list is read from package.json so it cannot
// drift from what runs, and this guards the drift that actually bites — a
// verify-* file on disk that nobody registered (so the run stays green
// without ever executing it), a registered name that no longer exists, or a
// duplicate entry running a suite twice.
const duplicates = suites.filter((name, i) => suites.indexOf(name) !== i)
const missingOnDisk = suites.filter((name) => !existsSync(join(root, 'tests', name)))
const registered = new Set(suites)
const unregistered = readdirSync(join(root, 'tests'))
  .filter((file) => /^verify-.*\.tsx?$/.test(file) && !registered.has(file))
  .sort()
if (duplicates.length > 0 || missingOnDisk.length > 0 || unregistered.length > 0) {
  const problems = [
    duplicates.length > 0 ? `duplicates: ${duplicates.join(', ')}` : '',
    missingOnDisk.length > 0 ? `missing files: ${missingOnDisk.join(', ')}` : '',
    unregistered.length > 0 ? `unregistered verify suites: ${unregistered.join(', ')}` : '',
  ].filter(Boolean)
  console.error(
    `suite registration preflight failed (${problems.join('; ')}) — ` +
      'register in package.json "test:suites"',
  )
  process.exit(1)
}

// 12, not 6: with thirty suites the stage is bounded by TOTAL work / workers,
// not by the single slowest suite (measured: 721 s of suite time over 6 workers
// packs to ~120 s and leaves 10 of this machine's 16 cores idle), so the cap is
// the lever, not the schedule. Headroom is left for the three sharded suites'
// children (3 each): a sharded suite's parent is idle while its children work,
// so the peak is 12 workers plus up to 9 grandchildren. A 2-core CI runner
// still gets 2.
const WORKERS = Math.min(12, availableParallelism())
const SUITE_TIMEOUT_MS = 600_000

// A stale KAYAK_*_SHARD marker in the caller's environment would start a
// sharded suite in CHILD mode, before any of its parent logic runs, and a
// child exits 0 after one slice -- the runner would then record a suite that
// passed on a third of its cases. Strip the markers from what suites inherit.
const SUITE_ENV = { ...process.env }
for (const marker of ['KAYAK_TRIM_SHARD', 'KAYAK_EXTRAS_SHARD', 'KAYAK_FLEET_SHARD']) {
  delete SUITE_ENV[marker]
}

const width = Math.max(...suites.map((s) => s.length))

const started = Date.now()
const since = (t0) => `${((Date.now() - t0) / 1000).toFixed(1)}s`
const elapsed = () => `[${since(started)}]`
const write = (text) => process.stdout.write(text)

let next = 0
let running = 0
let aborted = false
let failures = 0
let finished = 0
const running_children = new Set()

/**
 * Kill a suite and everything it spawned. `child.kill()` terminates the
 * suite only; a sharded suite's own children are grandchildren of this
 * runner, and an abort that leaves them alive keeps up to nine workers
 * burning CPU into a broken pipe until they finish on their own. The tree
 * goes instead: the suite's process GROUP on POSIX (each suite is spawned
 * detached so it leads one), `taskkill /T` on Windows.
 */
const killTree = (child) => {
  if (!child.pid) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // The group is already gone; the tree-kill is best effort either way.
  }
}

// A suite in its own process group no longer shares the terminal's Ctrl+C,
// so reap the trees here too, or an interrupted run would orphan them.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    aborted = true
    for (const child of running_children) killTree(child)
    process.exit(1)
  })
}

const runOne = (name) =>
  new Promise((resolve) => {
    // node --import tsx: the supported tsx entry for Node >= 20.6, so the
    // runner never shells out to a bin shim (the repo path has spaces).
    // detached on POSIX: the suite leads its own process group, so the
    // tree-kill reaches a sharded suite's grandchildren.
    const child = spawn(process.execPath, ['--import', 'tsx', join('tests', name)], {
      cwd: root,
      env: SUITE_ENV,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const t0 = Date.now()
    const onLine = (line) => write(`${elapsed()} [${name.padEnd(width)}] ${line}\n`)
    let pending = ''
    const onData = (chunk) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop()
      for (const line of lines) onLine(line)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)

    const timer = setTimeout(() => {
      onLine(`TIMEOUT after ${SUITE_TIMEOUT_MS / 1000}s`)
      killTree(child)
    }, SUITE_TIMEOUT_MS)

    // One child can fire both 'error' and 'close' (a spawn failure does), and
    // settling twice would corrupt the counters the run-end test reads.
    let settled = false
    const settle = (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      finished++
      running--
      resolve({ code, killedByAbort: child.abortKill === true })
    }

    child.on('error', (err) => {
      onLine(`spawn failed: ${err.message}`)
      settle(1)
    })

    child.on('close', (code) => {
      if (pending) onLine(pending)
      if (child.abortKill) {
        write(`${elapsed()} [${name.padEnd(width)}] killed by the abort (not counted)\n`)
      } else {
        write(`${elapsed()} [${name.padEnd(width)}] exit ${code} in ${since(t0)}\n`)
      }
      settle(code ?? 1)
    })

    running_children.add(child)
  })

const summary = () =>
  `${suites.length} suites, ${failures} failed, ` + `${since(started)} wall, ${WORKERS} workers`

// Free-worker scheduling: fill every idle slot as soon as one frees. The
// abort path (first genuine failure) stops the pump and kills what is in
// flight; the run ends when the last in-flight suite settles.
let endResolve
const end = new Promise((resolve) => {
  endResolve = resolve
})

const pump = () => {
  while (!aborted && next < suites.length && running < WORKERS) {
    const name = suites[next++]
    running++
    runOne(name).then(({ code, killedByAbort }) => {
      // settle() already decremented `running` when the child closed.
      if (code !== 0 && !killedByAbort) {
        failures++
        if (!aborted) {
          aborted = true
          write(`${elapsed()} FAIL ${name} (exit ${code}) -- aborting the run\n`)
          for (const child of running_children) {
            child.abortKill = true
            killTree(child)
          }
        } else {
          write(`${elapsed()} FAIL ${name} (exit ${code})\n`)
        }
      }
      if (finished >= suites.length || (aborted && running === 0)) endResolve()
      else pump()
    })
  }
  // Nothing left to launch: the run is over once the in-flight suites settle.
  if (next >= suites.length && running === 0) endResolve()
}

pump()
await end

if (failures > 0) {
  write(`\nFAIL: ${summary()}\n`)
  process.exit(1)
}
write(`\n${summary()} - all passed\n`)
