// The desktop seam (library only, no shell): the branch that decides which of
// two worlds the app runs in, and the store that keeps the settings behind one
// read/write pair whichever world that is.
//
// `src/lib/host.ts` is the only module in the app that knows there is a second
// world at all. Everything else was already browser code and stayed browser
// code; this file holds the two things that could not: picking and reading an
// STL through the native dialog, and the settings bag. So the risk is entirely
// in the DESKTOP branch and in the store, and that is what this suite pins:
//
//  1. THE DETECTION. `isDesktop()` is the switch every other check here drives
//     through, so a wrong answer in either direction is checked directly: true
//     inside the shell, false in a tab. The browser branch matters more than it
//     looks - it is what keeps `npm run dev` and a deployed web build working,
//     so `pickStl` must return null there WITHOUT touching the plugin: with no
//     `window` at all, `openDialog` would throw instead.
//
//  2. THE DIALOG SHAPE. A pick is a contract with `src-tauri/src/main.rs`:
//     single file, no directories, `.stl` only - and the result is
//     `{ name, sizeBytes, path }`, where `size_bytes` arrives snake_case from
//     Rust and must be MAPPED, not passed through. Upload.tsx enforces the
//     25 MB cap from `sizeBytes`, so a slip there is silent. The Settings
//     page's models folder rides the SAME dialog as `defaultPath`, so it is
//     pinned here too: present on the call that supplied it, ABSENT on the
//     no-argument call every other picker site makes. `pickModelsFolder` is
//     the other direction through the same plugin - a DIRECTORY dialog that
//     answers one path and nothing else.
//
//  3. THE CANCELLED PICK. A cancelled dialog resolves null, and null must not
//     reach `stl_meta`: the browser path treats "no file" as a no-op, so this
//     one has to behave identically or the app reports an error the user never
//     caused. The same goes for the array spelling, which a plugin change could
//     hand back where the app expects one path.
//
//  4. THE STORE'S ONE RULE. `createStore` is a SYNC key/value store over an
//     ASYNC whole-bag transport, and it earns its keep on the write side: the
//     bag updates in memory immediately (the app re-reads its own write without
//     awaiting anything), the transport writes are serialised so two
//     overlapping writes cannot land out of order on disk, and a FAILED write
//     must not cancel the next one - the app writes on every accepted edit, and
//     one quota error must not stop the settings from ever being saved again.
//     Serialisation is checked past the failure too: a write issued after a
//     failed one, and one issued from INSIDE `onFailure`, must still land in
//     write order. That is the check whose absence let a chain-resetting catch
//     orphan the links appended behind it.
//     The failure's OTHER route is pinned with it: `write` returns the promise
//     that settles once the write reached the transport (a rejection for the
//     caller that awaits it, already-handled for the one that drops it), and
//     `onFailure` receives the KEY as well as the cause, which is what lets the
//     report say which key never reached storage.
//  4b. REMOVE. `remove` is the write side's mirror and nothing more: the key
//     leaves the in-memory bag IMMEDIATELY (it is a purge, the app must not go
//     on reading the value it just deleted), the transport is asked to drop it
//     behind that through the SAME chain, and its failure is reported exactly
//     as a write's is - one report, naming the key. The bag it snapshots must
//     already be without the key, or a later write of the whole bag would put
//     the deleted value straight back.
//
//  5. THE THREE TRANSPORTS. `localTransport` must read what a real
//     `localStorage` holds and degrade to an empty bag when the API throws
//     (private mode), never crash the boot. `diskTransport` must parse the Rust
//     command's JSON and treat a first run, a hand-corrupted file and a
//     non-object payload as the same thing: a first run.
//
// The `verify-*` suites run in Node with no browser, so the shell is faked the
// only way it can be: `@tauri-apps/api/core`'s `invoke` is
// `window.__TAURI_INTERNALS__.invoke` and `isTauri()` is
// `!!(globalThis || window).isTauri`, so setting those two globals IS the shell
// as far as this module can tell. Everything checked here is the module's own
// logic; the Rust side was verified by hand against the real shell and is not
// exercised by this file.
//
// Run: npm.cmd exec -- tsx tests/verify-host.ts

import {
  createStore,
  diskTransport,
  isDesktop,
  loadSettingsStore,
  localTransport,
  pickModelsFolder,
  pickStl,
  readStlBytes,
  type SettingsTransport,
} from '../src/lib/host.js'

let fails = 0
let checks = 0
const check = (label: string, ok: boolean, detail: string) => {
  checks++
  if (!ok) fails++
  console.log(`  ${label.padEnd(40)} ${detail}  ${ok ? 'ok' : '<<< FAIL'}`)
}

/** An awaited call that reports a throw as text instead of killing the suite. */
async function settles(promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise
  } catch (error) {
    return `threw: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Let everything already scheduled settle; macrotask, so microtasks drain too. */
const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

// --- the faked shell ---------------------------------------------------------

interface ShellCall {
  cmd: string
  args: Record<string, unknown>
}

let calls: ShellCall[] = []
/** What the fake shell answers with; the default is "the shell did nothing". */
let answer: (call: ShellCall) => unknown = () => null

const invoke = (cmd: string, args: Record<string, unknown> = {}): Promise<unknown> => {
  calls.push({ cmd, args })
  return Promise.resolve(answer({ cmd, args }))
}

interface FakeGlobals {
  isTauri?: boolean
  window?: {
    __TAURI_INTERNALS__: {
      invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>
    }
  }
}

const globals = () => globalThis as unknown as FakeGlobals

/** Install or uninstall the shell. Both sides are read at CALL time, so a
 *  handler can be swapped between checks without touching them again. */
function shell(on: boolean): void {
  calls = []
  answer = () => null
  if (on) {
    globals().isTauri = true
    globals().window = { __TAURI_INTERNALS__: { invoke } }
  } else {
    delete globals().isTauri
    delete globals().window
  }
}

/** A `localStorage` stand-in: the enumeration the transport actually uses. */
class FakeStorage {
  map = new Map<string, string>()
  throwOnRead = false
  quotaBlocked = new Set<string>()

  get length(): number {
    if (this.throwOnRead) throw new Error('the storage API is unavailable')
    return this.map.size
  }

  key(index: number): string | null {
    const keys = [...this.map.keys()]
    return index >= 0 && index < keys.length ? keys[index] : null
  }

  getItem(key: string): string | null {
    if (this.throwOnRead) throw new Error('the storage API is unavailable')
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.quotaBlocked.has(key)) throw new Error('QuotaExceededError')
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    // A disabled storage API refuses `removeItem` exactly as it refuses
    // `setItem`. Without this the purge's caller watched its own `.catch`
    // settle over a key that was never removed.
    if (this.throwOnRead) throw new Error('the storage API is unavailable')
    this.map.delete(key)
  }

  clear(): void {
    this.map.clear()
  }
}

let installedStorage: FakeStorage | null = null

const installStorage = (storage: FakeStorage): void => {
  installedStorage = storage
  ;(globalThis as { localStorage?: unknown }).localStorage = storage
}

const restoreStorage = (): void => {
  installedStorage = null
  delete (globalThis as { localStorage?: unknown }).localStorage
}

const bagKeys = (bag: Record<string, string>): string => Object.keys(bag).sort().join('+')

// --- 1. the detection --------------------------------------------------------

console.log('\n=== isDesktop: the branch everything else goes through ===')

shell(false)
check('isDesktop() is false in a browser tab', isDesktop() === false, 'no marker, no window')
shell(true)
check('isDesktop() is true inside the shell', isDesktop() === true, 'the webview marker is set')

{
  shell(false)
  // A tab has no `window.__TAURI_INTERNALS__` at all. If the guard were missing,
  // this would throw on `window` rather than resolve null - the web build would
  // break exactly where the port was supposed to be invisible.
  const picked = await settles(pickStl())
  check(
    'in a tab pickStl resolves null without touching the plugin',
    picked === null,
    `-> ${JSON.stringify(picked)}`,
  )
}

// --- 2. the native dialog ----------------------------------------------------

console.log('\n=== pickStl: the dialog, the meta command, the bytes ===')

{
  shell(true)
  answer = (call) => {
    if (call.cmd === 'plugin:dialog|open') return 'C:\\hulls\\kayak.stl'
    if (call.cmd === 'stl_meta') {
      return { name: 'kayak.stl', size_bytes: 2459264, path: call.args.path }
    }
    return null
  }
  const pick = await pickStl()
  check(
    'a pick is { name, sizeBytes, path }',
    pick !== null &&
      pick.name === 'kayak.stl' &&
      pick.sizeBytes === 2459264 &&
      pick.path === 'C:\\hulls\\kayak.stl',
    `-> ${JSON.stringify(pick)}`,
  )
  check(
    "Rust's snake_case size_bytes is mapped, not passed through",
    pick !== null && Object.isExtensible(pick) && 'sizeBytes' in pick && !('size_bytes' in pick),
    `keys: ${pick ? Object.keys(pick).join(', ') : 'none'}`,
  )

  const dialog = calls.find((c) => c.cmd === 'plugin:dialog|open')
  const options = dialog?.args.options as
    | {
        multiple?: boolean
        directory?: boolean
        filters?: Array<{ name: string; extensions: string[] }>
        title?: string
      }
    | undefined
  check(
    'the dialog is single-file, never multi, never a directory',
    options?.multiple === false && options?.directory === false,
    `multiple=${String(options?.multiple)}, directory=${String(options?.directory)}`,
  )
  check(
    "the dialog filters to .stl under the app's own title",
    options?.filters?.length === 1 &&
      options.filters[0].name === 'STL' &&
      options.filters[0].extensions.length === 1 &&
      options.filters[0].extensions[0] === 'stl' &&
      options.title === 'Open a kayak STL',
    `filters=${JSON.stringify(options?.filters)} title="${String(options?.title)}"`,
  )
  check(
    'the chosen path is forwarded to stl_meta',
    calls.some((c) => c.cmd === 'stl_meta' && c.args.path === 'C:\\hulls\\kayak.stl'),
    `invokes: ${calls.map((c) => c.cmd).join(' -> ')}`,
  )
}

{
  shell(true)
  answer = () => null // a cancelled dialog
  const cancelled = await pickStl()
  check('a cancelled dialog resolves null', cancelled === null, `-> ${JSON.stringify(cancelled)}`)
  check(
    'a cancelled dialog never reaches stl_meta',
    calls.every((c) => c.cmd !== 'stl_meta'),
    `invokes: ${calls.map((c) => c.cmd).join(', ') || 'none'}`,
  )
}

{
  shell(true)
  answer = () => ['one.stl', 'two.stl'] // a plugin change that answers in the plural
  const plural = await pickStl()
  check(
    'an array spelling is dismissed, not cast to a path',
    plural === null && calls.every((c) => c.cmd !== 'stl_meta'),
    `-> ${JSON.stringify(plural)}`,
  )
}

{
  // The Settings page's models folder reaches the dialog as `defaultPath`, and
  // ONLY on a call that supplied one: the no-argument call every other picker
  // site makes must keep the exact options it has always had, which means the
  // key is ABSENT rather than present-and-undefined.
  shell(true)
  answer = (call) => {
    if (call.cmd === 'plugin:dialog|open') return 'C:\\hulls\\kayak.stl'
    if (call.cmd === 'stl_meta') {
      return { name: 'kayak.stl', size_bytes: 2459264, path: call.args.path }
    }
    return null
  }
  await pickStl('C:\\models')
  const withPath = calls.find((c) => c.cmd === 'plugin:dialog|open')?.args.options as
    | { defaultPath?: string }
    | undefined
  check(
    'the models path rides as defaultPath on the call that supplied it',
    withPath?.defaultPath === 'C:\\models',
    `defaultPath=${String(withPath?.defaultPath)}`,
  )
  shell(true)
  await pickStl()
  const without = calls.find((c) => c.cmd === 'plugin:dialog|open')?.args.options as
    | { defaultPath?: string }
    | undefined
  check(
    'the no-argument call carries no defaultPath key at all',
    without !== undefined && !('defaultPath' in without),
    `keys: ${without ? Object.keys(without).join(', ') : 'none'}`,
  )
  shell(true)
  answer = (call) => {
    if (call.cmd === 'plugin:dialog|open') return 'C:\\hulls\\kayak.stl'
    if (call.cmd === 'stl_meta') {
      return { name: 'kayak.stl', size_bytes: 2459264, path: call.args.path }
    }
    return null
  }
  const emptyPath = await pickStl('')
  check(
    'an empty models path is not handed to the dialog as a path',
    emptyPath !== null &&
      !(
        'defaultPath' in
        ((calls.find((c) => c.cmd === 'plugin:dialog|open')?.args.options ?? {}) as object)
      ),
    `pick=${String(emptyPath)}, options=${JSON.stringify(
      calls.find((c) => c.cmd === 'plugin:dialog|open')?.args.options,
    )}`,
  )
}

// --- 2b. the models folder ---------------------------------------------------

console.log('\n=== pickModelsFolder: the DIRECTORY dialog behind Settings ===')

{
  shell(false)
  const picked = await settles(pickModelsFolder())
  check(
    'in a tab pickModelsFolder resolves null without touching the plugin',
    picked === null,
    `-> ${JSON.stringify(picked)}`,
  )
}

{
  shell(true)
  answer = (call) => (call.cmd === 'plugin:dialog|open' ? 'C:\\Users\\kayaker\\models' : null)
  const folder = await pickModelsFolder()
  check(
    'a pick answers the folder path string',
    folder === 'C:\\Users\\kayaker\\models',
    `-> ${JSON.stringify(folder)}`,
  )
  const options = calls.find((c) => c.cmd === 'plugin:dialog|open')?.args.options as
    | { directory?: boolean; title?: string; multiple?: boolean }
    | undefined
  check(
    'the dialog is a directory dialog, never multi-file',
    options?.directory === true && options?.multiple === undefined,
    `directory=${String(options?.directory)}, multiple=${String(options?.multiple)}`,
  )
  check(
    'the dialog names what it is choosing',
    typeof options?.title === 'string' && options.title.length > 0,
    `title=${String(options?.title)}`,
  )
}

{
  shell(true)
  answer = () => null // a cancelled dialog
  const cancelled = await pickModelsFolder()
  check(
    'a cancelled folder dialog resolves null',
    cancelled === null,
    `-> ${JSON.stringify(cancelled)}`,
  )
}

{
  shell(true)
  // The empty string is not a folder: a dialog that answers it must not become
  // a setting whose defaultPath resolves nothing.
  answer = () => ''
  const empty = await pickModelsFolder()
  check('an empty answer is dismissed, not stored', empty === null, `-> ${JSON.stringify(empty)}`)
}

{
  shell(true)
  const bytes = new TextEncoder().encode('solid kayak').buffer
  answer = (call) => (call.cmd === 'read_stl_bytes' ? bytes : null)
  const read = await readStlBytes('C:\\hulls\\kayak.stl')
  check(
    'readStlBytes returns the very ArrayBuffer the shell hands back',
    read === bytes && read.byteLength === bytes.byteLength,
    `identity=${String(read === bytes)}, bytes=${read.byteLength}`,
  )
  check(
    'readStlBytes forwards the path under "path"',
    calls.length === 1 &&
      calls[0].cmd === 'read_stl_bytes' &&
      calls[0].args.path === 'C:\\hulls\\kayak.stl',
    `invokes: ${calls.map((c) => c.cmd).join(', ')}`,
  )
}

// --- 3. the store ------------------------------------------------------------

console.log('\n=== createStore: a sync store over an async transport ===')

{
  const seen: Array<Record<string, string>> = []
  const transport: SettingsTransport = {
    read: async () => ({ 'kayak-analyzer.inputs.v1': '{"weight":75}' }),
    write: async (bag) => {
      seen.push(bag)
    },
    remove: async () => {},
  }
  const store = await createStore(transport)
  check(
    'the store boots hydrated from the transport',
    store.read('kayak-analyzer.inputs.v1') === '{"weight":75}',
    `-> ${store.read('kayak-analyzer.inputs.v1')}`,
  )
  check(
    'a missing key reads null, not undefined',
    store.read('nope') === null,
    `-> ${String(store.read('nope'))}`,
  )

  store.write('kayak-analyzer.inputs.v1', '{"weight":80}')
  store.write('kayak-analyzer.settings.v1', '[]')
  check(
    'a write is visible to the very next read, with no await',
    store.read('kayak-analyzer.inputs.v1') === '{"weight":80}' &&
      store.read('kayak-analyzer.settings.v1') === '[]',
    `-> ${store.read('kayak-analyzer.inputs.v1')}, ${store.read('kayak-analyzer.settings.v1')}`,
  )
  store.write('kayak-analyzer.inputs.v1', '')
  check(
    'a stored empty string is a value, not a missing key',
    store.read('kayak-analyzer.inputs.v1') === '',
    `-> JSON ${JSON.stringify(store.read('kayak-analyzer.inputs.v1'))}`,
  )
  store.write('kayak-analyzer.inputs.v1', '{"weight":80}')

  await flush()
  check(
    'each write reaches the transport exactly once',
    seen.length === 4,
    `transport saw ${seen.length} writes`,
  )
  check(
    'the last write carried the whole bag, not one key',
    seen.length === 4 &&
      seen[3]['kayak-analyzer.inputs.v1'] === '{"weight":80}' &&
      seen[3]['kayak-analyzer.settings.v1'] === '[]' &&
      Object.keys(seen[3]).length === 2,
    `last bag: ${bagKeys(seen[3] ?? {})}`,
  )
}

// --- 3b. the write side's mirror: remove --------------------------------------

console.log('\n=== createStore: remove is the write side, mirrored ===')

{
  // A purge is not a write: the value must be gone from memory IMMEDIATELY,
  // because the app reads through the same store and would otherwise go on
  // reading a key it had already removed (App.tsx's legacy roster purge is
  // exactly that caller).
  const seen: Array<Record<string, string>> = []
  const removed: string[] = []
  const transport: SettingsTransport = {
    read: async () => ({
      'kayak-analyzer.inputs.v1': '{"weight":75}',
      'kayak-analyzer.compare.v1': '["run-1"]',
    }),
    write: async (bag) => {
      seen.push(bag)
    },
    remove: async (key) => {
      removed.push(key)
    },
  }
  const store = await createStore(transport)
  const removal = store.remove('kayak-analyzer.compare.v1')
  check(
    'a removal is visible to the very next read, with no await',
    store.read('kayak-analyzer.compare.v1') === null,
    `-> ${String(store.read('kayak-analyzer.compare.v1'))}`,
  )
  check(
    'the rest of the bag is untouched',
    store.read('kayak-analyzer.inputs.v1') === '{"weight":75}',
    `-> ${String(store.read('kayak-analyzer.inputs.v1'))}`,
  )
  await removal
  check(
    'the removal reaches the transport as its key',
    removed.join() === 'kayak-analyzer.compare.v1',
    `removed: ${removed.join(', ') || 'none'}`,
  )

  // The one thing that makes a removal a purge rather than a blind write: a
  // write of the whole bag AFTER it must not resurrect the deleted value. If
  // the in-memory bag still carried the key, the transport would be handed it
  // again on the next write and the deletion would last exactly until the next
  // accepted edit.
  store.write('kayak-analyzer.inputs.v1', '{"weight":80}')
  await flush()
  check(
    'a later write does not resurrect the removed key',
    seen.length === 1 && !('kayak-analyzer.compare.v1' in seen[0]),
    `bag: ${bagKeys(seen[0] ?? {})}`,
  )
  check(
    'the write still carried the key the user edited',
    seen[0]?.['kayak-analyzer.inputs.v1'] === '{"weight":80}',
    `bag: ${bagKeys(seen[0] ?? {})}`,
  )
}

{
  // A removal nobody awaited, and one whose transport refuses, are the same
  // two shapes a write has: the promise carries the failure to a caller that
  // wants it, `onFailure` hears about the one that does not, and ONE report
  // names the key.
  const removed: string[] = []
  const reported: Array<[string, string]> = []
  let attempt = 0
  const transport: SettingsTransport = {
    read: async () => ({ kept: 'from-disk' }),
    write: async () => {},
    remove: async () => {
      attempt += 1
      if (attempt === 1) throw new Error('cannot remove')
      removed.push('kept')
    },
  }
  const store = await createStore(transport, (key, cause) => reported.push([key, cause]))
  await settles(store.remove('kept'))
  void store.remove('also-kept')
  await flush()
  check(
    'a failed removal is reported to onFailure by its message',
    reported[0]?.[1] === 'cannot remove',
    `reported: ${reported.map(([key, cause]) => `${key}=${cause}`).join(' | ') || 'nothing'}`,
  )
  check(
    'the report names the KEY that was being removed',
    reported.length === 1 && reported[0]?.[0] === 'kept',
    `keys: ${reported.map(([key]) => key).join(', ') || 'none'}`,
  )
  check(
    'exactly one report per refusal, nothing extra',
    reported.length === 1,
    `reports: ${reported.length}`,
  )
  check(
    'the removal after the refusal still reaches the transport',
    removed.length === 1,
    `removals: ${removed.length}`,
  )
}

{
  // A removal is a link on the SAME chain, in write order: a write, a removal
  // and another write must reach the transport in the order the app issued
  // them, and the removal's snapshot must be without its key - the failure the
  // old chain-resetting design produced here would be an out-of-order bag.
  const order: string[] = []
  const transport: SettingsTransport = {
    read: async () => ({}),
    write: async (bag) => {
      order.push(`write:${bagKeys(bag)}`)
    },
    remove: async (key) => {
      order.push(`remove:${key}`)
    },
  }
  const store = await createStore(transport)
  store.write('a', '1')
  store.remove('b')
  store.write('c', '3')
  await flush()
  check(
    'a removal shares the chain and lands between its writes',
    order.join(' -> ') === 'write:a -> remove:b -> write:a+c',
    `order: ${order.join(' -> ') || 'nothing'}`,
  )
}

{
  const landed: string[] = []
  let release: (() => void) | undefined
  const parked = new Promise<void>((done) => {
    release = done
  })
  const transport: SettingsTransport = {
    read: async () => ({}),
    write: async (bag) => {
      if (landed.length === 0) await parked
      landed.push(bagKeys(bag))
    },
    remove: async () => {},
  }
  const store = await createStore(transport)
  store.write('a', '1')
  store.write('b', '2')
  // One write already in flight and parked: a second that had NOT been queued
  // behind it would land on disk first and leave the older bag on top of it.
  await flush()
  check(
    'an in-flight write parks the queue behind it',
    landed.length === 0,
    `landed: ${landed.join(', ') || 'nothing'}`,
  )
  release?.()
  await flush()
  check(
    'the pair lands in the order the app wrote it',
    landed.join(' -> ') === 'a -> a+b',
    `landed: ${landed.join(' -> ') || 'nothing'}`,
  )
  check(
    'neither write is lost while the first is slow',
    landed.length === 2,
    `writes: ${landed.length}`,
  )
}

{
  const landed: string[] = []
  const reported: Array<[string, string]> = []
  let attempt = 0
  const transport: SettingsTransport = {
    read: async () => ({ kept: 'from-disk' }),
    write: async (bag) => {
      attempt += 1
      if (attempt === 1) throw new Error('disk full')
      if (attempt === 2) throw 'plain string failure'
      landed.push(bagKeys(bag))
    },
    remove: async () => {},
  }
  const store = await createStore(transport, (key, cause) => reported.push([key, cause]))
  // The returned promise is AWAITED here as well as ignored below: a caller
  // that needs the outcome (the roster effect) reads it off the promise, and
  // one that does not (the inputs effect) drops it.
  await settles(store.write('a', '1'))
  store.write('b', '2')
  await settles(store.write('c', '3'))
  await flush()
  check(
    'a failed write is reported to onFailure by its message',
    reported[0]?.[1] === 'disk full',
    `reported: ${reported.map(([key, cause]) => `${key}=${cause}`).join(' | ') || 'nothing'}`,
  )
  check(
    'the report names the KEY that was being written',
    reported[0]?.[0] === 'a' && reported[1]?.[0] === 'b',
    `keys: ${reported.map(([key]) => key).join(', ') || 'nothing'}`,
  )
  check(
    'a non-Error rejection is reported as its text',
    reported[1]?.[1] === 'plain string failure',
    `reported: ${reported.map(([key, cause]) => `${key}=${cause}`).join(' | ') || 'nothing'}`,
  )
  check(
    'exactly one report per failure, nothing extra',
    reported.length === 2,
    `reports: ${reported.length}`,
  )
  check(
    'the write after two failures still lands, with the whole bag',
    landed.length === 1 && landed[0] === 'a+b+c+kept',
    `landed: ${landed.join(', ') || 'nothing'}`,
  )
  check(
    'the in-memory bag survived the failures',
    store.read('a') === '1' && store.read('b') === '2' && store.read('c') === '3',
    'a, b and c all readable',
  )
}

{
  // No `onFailure` supplied: the rejection must still be HANDLED, not left to
  // crash the process as an unhandled rejection, and the queue must continue.
  // (The counter is per ATTEMPT, not per success: a condition keyed on the
  // successes alone would fail every write after the first and prove nothing.)
  const landed: string[] = []
  let attempt = 0
  const transport: SettingsTransport = {
    read: async () => ({}),
    write: async () => {
      attempt += 1
      if (attempt === 1) throw new Error('denied')
      landed.push('written')
    },
    remove: async () => {},
  }
  const store = await createStore(transport)
  const refused = await settles(store.write('a', '1'))
  check(
    'the promise write returns carries the failure to its caller',
    refused === 'threw: denied',
    `write -> ${String(refused)}`,
  )
  // Dropped without an await, exactly as the inputs effect drops it: the
  // store has already handled this rejection, so it is not an unhandled one.
  void store.write('b', '2')
  await flush()
  check(
    'a failure with no onFailure still leaves a working store',
    landed.length === 1 && store.read('b') === '2',
    `landed: ${landed.join(', ') || 'nothing'}`,
  )
}

{
  // The serialisation check that was MISSING: every write above is issued before
  // any failure has been reported. The chain used to catch the rejection on the
  // outside and reassign `queue` there, so a link appended while the rejection
  // was still travelling was dropped onto a fresh chain - two transports in
  // flight at once, and the older bag landing LAST. Both of those write sites
  // are real: the app writes right after a refused write, and a failure handler
  // can issue one too.
  const landed: string[] = []
  const reported: string[] = []
  let attempt = 0
  // Set before the queue drains (all three writes below are issued in this one
  // tick), so the call reaches the handler as it runs, not after.
  let fromHandler: (() => void) | undefined
  const transport: SettingsTransport = {
    read: async () => ({}),
    write: async (bag) => {
      attempt += 1
      if (attempt === 1) throw new Error('first fails')
      landed.push(bagKeys(bag))
    },
    remove: async () => {},
  }
  const store = await createStore(transport, (key, cause) => {
    reported.push(`${key}=${cause}`)
    fromHandler?.()
  })
  store.write('a', '1') // attempt 1: fails, and reports while the queue runs
  store.write('b', '2') // attempt 2: must land second, not first
  fromHandler = () => store.write('c', '3') // attempt 3: queued from inside onFailure
  await flush()
  store.write('d', '4') // issued after every failure has been reported
  await flush()
  check(
    'the write queued from inside onFailure lands in write order',
    landed[0] === 'a+b' && landed[1] === 'a+b+c' && landed[2] === 'a+b+c+d',
    `landed: ${landed.join(' -> ') || 'nothing'}`,
  )
  check(
    'the failure is reported exactly once, not once per later write',
    reported.length === 1 && reported[0] === 'a=first fails',
    `reported: ${reported.join(' | ') || 'nothing'}`,
  )
  check(
    'the in-memory bag still reads everything, including the failed write',
    store.read('a') === '1' && store.read('d') === '4',
    `a=${String(store.read('a'))}, d=${String(store.read('d'))}`,
  )
}

// --- 4. the browser transport ------------------------------------------------

console.log('\n=== localTransport: the browser tab, unchanged ===')

{
  const storage = new FakeStorage()
  storage.map.set('kayak-analyzer.inputs.v1', '{"weight":75}')
  storage.map.set('kayak-analyzer.settings.v1', '["run-1"]')
  installStorage(storage)
  const bag = await localTransport().read()
  check(
    'reads every key a real localStorage holds',
    Object.keys(bag).length === 2 &&
      bag['kayak-analyzer.inputs.v1'] === '{"weight":75}' &&
      bag['kayak-analyzer.settings.v1'] === '["run-1"]',
    `keys: ${bagKeys(bag)}`,
  )

  await localTransport().write({
    'kayak-analyzer.inputs.v1': '{"weight":80}',
    'kayak-analyzer.settings.v1': '["run-2"]',
  })
  check(
    'writes every entry of the bag back',
    storage.map.get('kayak-analyzer.inputs.v1') === '{"weight":80}' &&
      storage.map.get('kayak-analyzer.settings.v1') === '["run-2"]',
    `storage: ${storage.map.size} keys`,
  )
  restoreStorage()
}

{
  const storage = new FakeStorage()
  storage.throwOnRead = true
  installStorage(storage)
  const bag = await localTransport().read()
  check(
    'a throwing localStorage degrades to a first run',
    Object.keys(bag).length === 0,
    `-> ${JSON.stringify(bag)}`,
  )
  restoreStorage()
}

{
  const storage = new FakeStorage()
  storage.quotaBlocked.add('kayak-analyzer.settings.v1')
  installStorage(storage)
  const error = await settles(
    localTransport().write({
      'kayak-analyzer.inputs.v1': '{"weight":75}',
      'kayak-analyzer.settings.v1': '[]',
    }),
  )
  // The refusal must REACH the caller: it is what the settings report surfaces
  // as "settings never reached storage", and a transport that swallowed it here
  // (which is what this one used to do) would make that report dead code.
  check(
    "a browser tab's quota error propagates to the caller",
    String(error).includes('QuotaExceededError'),
    `write -> ${String(error)}`,
  )
  check(
    'the keys before the blocked one still land, as setItem left them',
    storage.map.get('kayak-analyzer.inputs.v1') === '{"weight":75}' &&
      !storage.map.has('kayak-analyzer.settings.v1'),
    `storage: ${bagKeys(Object.fromEntries(storage.map))}`,
  )
  restoreStorage()
}

// --- 4b. the browser removal ---------------------------------------------------

console.log('\n=== localTransport: a purge is one removeItem ===')

{
  const storage = new FakeStorage()
  storage.map.set('kayak-analyzer.inputs.v1', '{"weight":75}')
  storage.map.set('kayak-analyzer.settings.v1', '["run-1"]')
  installStorage(storage)
  await localTransport().remove('kayak-analyzer.settings.v1')
  check(
    'the key is gone and the rest of the bag is untouched',
    storage.map.has('kayak-analyzer.settings.v1') === false &&
      storage.map.get('kayak-analyzer.inputs.v1') === '{"weight":75}' &&
      storage.map.size === 1,
    `storage: ${bagKeys(Object.fromEntries(storage.map))}`,
  )
  restoreStorage()
}

{
  const storage = new FakeStorage()
  storage.throwOnRead = true
  installStorage(storage)
  const error = await settles(localTransport().remove('kayak-analyzer.settings.v1'))
  // `removeItem` throws on a disabled API exactly as `setItem` does, and the
  // purge's caller is watching its own `.catch`: a removal that resolved over a
  // key that was never deleted would leave the stale value in place with
  // nothing on screen saying so.
  check(
    'a disabled storage API propagates the refusal to the caller',
    String(error).includes('the storage API is unavailable'),
    `remove -> ${String(error)}`,
  )
  restoreStorage()
}

// --- 5. the disk transport ---------------------------------------------------

console.log('\n=== diskTransport: one JSON blob behind two fs commands ===')

{
  shell(true)
  answer = () => JSON.stringify({ 'kayak-analyzer.inputs.v1': '{"weight":75}' })
  const bag = await diskTransport().read()
  check(
    'reads the settings blob as a bag of keys',
    Object.keys(bag).length === 1 && bag['kayak-analyzer.inputs.v1'] === '{"weight":75}',
    `keys: ${bagKeys(bag)}`,
  )
  check(
    'read_settings is called with no arguments',
    calls.length === 1 &&
      calls[0].cmd === 'read_settings' &&
      Object.keys(calls[0].args).length === 0,
    `invokes: ${calls.map((c) => c.cmd).join(', ') || 'none'}`,
  )
}

{
  shell(true)
  // A first run, a hand-corrupted file and a payload that is not a settings bag
  // at all must all boot as a first run rather than refusing to start.
  const texts = ['', null, 'null', '42', '"just text"', '{"broken":', '[]', '["a", "bag"]']
  for (const text of texts) {
    answer = () => text
    const bag = await diskTransport().read()
    check(
      `an unreadable blob (${JSON.stringify(text)}) is a first run`,
      Object.keys(bag).length === 0,
      `-> ${JSON.stringify(bag)}`,
    )
  }
}

{
  shell(true)
  answer = () => null
  await diskTransport().write({
    'kayak-analyzer.inputs.v1': '{"weight":75}',
    'kayak-analyzer.settings.v1': '[]',
  })
  const wrote = calls.find((c) => c.cmd === 'write_settings')
  const json = wrote?.args.json
  check(
    'the whole bag crosses as one JSON string under "json"',
    typeof json === 'string' &&
      JSON.stringify(JSON.parse(json)) ===
        JSON.stringify({
          'kayak-analyzer.inputs.v1': '{"weight":75}',
          'kayak-analyzer.settings.v1': '[]',
        }),
    `json=${String(json)}`,
  )
  check(
    'the write path never reads the blob first',
    calls.every((c) => c.cmd !== 'read_settings'),
    `invokes: ${calls.map((c) => c.cmd).join(', ')}`,
  )
}

{
  // There is no `remove_key` in the shell and no need for one: the bag already
  // crosses whole in both directions, so removing a key is a write of the same
  // bag without it. The read is FRESH because the caller's own copy could be
  // stale - a removal that wrote back an in-memory bag would silently delete
  // whatever had been written since.
  shell(true)
  answer = () =>
    JSON.stringify({
      'kayak-analyzer.inputs.v1': '{"weight":75}',
      'kayak-analyzer.settings.v1': '["run-1"]',
      'kayak-analyzer.compare.v1': '["legacy"]',
    })
  await diskTransport().remove('kayak-analyzer.compare.v1')
  const wrote = calls.filter((c) => c.cmd === 'write_settings')
  const json = JSON.parse(String(wrote[0]?.args.json))
  check(
    'a removal writes the whole bag back without the key',
    Object.keys(json).length === 2 &&
      json['kayak-analyzer.inputs.v1'] === '{"weight":75}' &&
      json['kayak-analyzer.settings.v1'] === '["run-1"]' &&
      !('kayak-analyzer.compare.v1' in json),
    `json=${String(wrote[0]?.args.json)}`,
  )
  check(
    'the read is fresh, not a replay of a cached bag',
    calls.filter((c) => c.cmd === 'read_settings').length === 1,
    `invokes: ${calls.map((c) => c.cmd).join(' -> ')}`,
  )
}

// No blob, an unparseable one and a payload that is not a bag: there is no
// key to remove from any of them, so the purge is a NO-OP that RESOLVES -
// a first run has nothing stale in it, and reporting a failure for it would
// put a warning on screen for a user who never had the key at all.
for (const text of [null, 'null', '42', '"text"', '{"broken":', '[]', '["bag"]']) {
  shell(true)
  answer = () => text
  const error = await settles(diskTransport().remove('kayak-analyzer.compare.v1'))
  check(
    `an unreadable blob (${JSON.stringify(text)}) removes nothing and does not fail`,
    error === undefined && calls.every((c) => c.cmd !== 'write_settings'),
    `remove -> ${String(error)}, invokes: ${calls.map((c) => c.cmd).join(', ') || 'none'}`,
  )
}

// --- 6. the boot store -------------------------------------------------------

console.log('\n=== loadSettingsStore: the store the app actually boots with ===')

{
  shell(true)
  answer = () => JSON.stringify({ 'kayak-analyzer.inputs.v1': 'from-disk' })
  const store = await loadSettingsStore()
  check(
    'on the desktop the boot store reads the disk blob',
    store.read('kayak-analyzer.inputs.v1') === 'from-disk',
    `-> ${store.read('kayak-analyzer.inputs.v1')}`,
  )
  store.write('kayak-analyzer.inputs.v1', 'saved')
  await flush()
  const wrote = calls.find((c) => c.cmd === 'write_settings')
  check(
    'a boot-store write reaches the disk blob',
    JSON.parse(String(wrote?.args.json))['kayak-analyzer.inputs.v1'] === 'saved',
    `json=${String(wrote?.args.json)}`,
  )
}

{
  // THE boot-time purge: the store the app actually boots with is the one that
  // removes a legacy key a user still has in storage, so it has to go through
  // the SAME chain - `write` and `remove` must not race each other onto the
  // blob. The answer here leaves no roster key at all, so the removal is a
  // no-op and the settings the boot just wrote must still be there.
  shell(true)
  answer = () => JSON.stringify({ 'kayak-analyzer.inputs.v1': 'from-disk' })
  const store = await loadSettingsStore()
  const purge = store.remove('kayak-analyzer.compare.v1')
  check(
    'a purged key reads null on the very next read',
    store.read('kayak-analyzer.compare.v1') === null,
    `-> ${String(store.read('kayak-analyzer.compare.v1'))}`,
  )
  await purge
  const after = calls.filter((c) => c.cmd === 'write_settings')
  check(
    'the purge leaves every other key in the blob',
    after.length === 1 &&
      JSON.parse(String(after[0]?.args.json))['kayak-analyzer.inputs.v1'] === 'from-disk' &&
      !('kayak-analyzer.compare.v1' in JSON.parse(String(after[0]?.args.json))),
    `json=${String(after[0]?.args.json)}`,
  )
}

{
  // The boot's own failure report carries the KEY, which is what lets the
  // report say which key never reached storage: there is one warning for
  // every key now, and it has to name the key.
  shell(true)
  answer = () => {
    throw new Error('the shell refused the write')
  }
  const reported: Array<[string, string]> = []
  const store = await loadSettingsStore((key, cause) => reported.push([key, cause]))
  void store.write('kayak-analyzer.inputs.v1', 'never lands')
  await flush()
  check(
    'a boot-store failure reports the key that was being written',
    reported.length === 1 &&
      reported[0]?.[0] === 'kayak-analyzer.inputs.v1' &&
      String(reported[0]?.[1]).includes('the shell refused the write'),
    `reported: ${reported.map(([key, cause]) => `${key}=${cause}`).join(' | ') || 'nothing'}`,
  )
}

{
  const storage = new FakeStorage()
  storage.map.set('kayak-analyzer.settings.v1', '["from-storage"]')
  installStorage(storage)
  shell(false)
  const store = await loadSettingsStore()
  check(
    'in a tab the boot store reads localStorage',
    store.read('kayak-analyzer.settings.v1') === '["from-storage"]',
    `-> ${store.read('kayak-analyzer.settings.v1')}`,
  )
  store.write('kayak-analyzer.settings.v1', '["written-from-tab"]')
  check(
    'a tab boot-store write is visible to the next read, with no await',
    store.read('kayak-analyzer.settings.v1') === '["written-from-tab"]',
    `-> ${store.read('kayak-analyzer.settings.v1')}`,
  )
  await flush()
  check(
    'the same write lands in localStorage once the transport runs',
    storage.map.get('kayak-analyzer.settings.v1') === '["written-from-tab"]',
    `-> ${storage.map.get('kayak-analyzer.settings.v1')}`,
  )
  restoreStorage()
}

// --- leave the runtime as the suites found it --------------------------------

shell(false)
if (installedStorage !== null) restoreStorage()

console.log(`\n${checks} checks, ${fails} failed`)
if (fails > 0) {
  console.log('FAIL: the desktop host seam regressed')
  process.exit(1)
}
console.log('ALL HOST SEAM CHECKS PASS')
