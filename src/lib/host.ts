/**
 * The host seam: the only module in the app that knows it can run somewhere
 * other than a browser tab.
 *
 * Two things used to be done with browser globals and are now done through this
 * module, each behind the same detection so the web build keeps working
 * unchanged:
 *
 * 1. **Picking and reading an STL.** On the desktop that is a native file dialog
 *    (`@tauri-apps/plugin-dialog`) plus a `fs::read` in the Rust shell
 *    (`src-tauri/src/main.rs`); in a browser tab it stays the hidden
 *    `<input type="file">` the app has always had. Only `pickStl` lives here —
 *    the parse pipeline (hashing, orientation, stats) is the component's and is
 *    shared by both paths. `pickModelsFolder` sits beside it: the native
 *    DIRECTORY dialog the Settings page's "Browse" opens, answering a path
 *    string (no reading, no parsing, nothing else).
 * 2. **Settings storage.** On the desktop that is one JSON blob in
 *    `%APPDATA%\com.kayak.analyzer\settings.json`, written through the shell's
 *    `write_settings`; in a browser tab it is `localStorage` exactly as before.
 * 3. **Saving a run export.** On the desktop the shell writes the file into the
 *    models folder's runs sub-folder (`save_run_export`); in a browser tab the
 *    same body is a download.
 *
 * The seam is deliberately NOT an abstraction over "files": it exposes the
 * operations the app actually performs, so there is no capability to keep in
 * sync and nothing here needs a mock to be understood. `verify-host.ts` drives
 * the settings store against an injected transport, which is all of its logic
 * that is not the browser/Tauri branch.
 *
 * One rule holds the storage side together: the app reads through
 * `StorageReader`/`StorageWriter` exactly as it did with `localStorage`, so the
 * keys and their validation stay where their suites already reach them
 * (`lib/settings.ts`, `lib/inputs.ts`). This module only changes WHERE the
 * strings go.
 */
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { StorageReader } from './inputs'

/** True inside the Tauri shell, false in a browser tab (`npm run dev` still works). */
export function isDesktop(): boolean {
  return isTauri()
}

/** A picked STL: enough to gate on, and the path the bytes are then read from. */
export interface StlPick {
  name: string
  sizeBytes: number
  path: string
}

/**
 * Native "open an STL" dialog. Null when the user cancels, which is not an
 * error: the caller simply does nothing, as a cancelled `<input type="file">`
 * never did.
 *
 * `modelsPath` is the Settings page's models folder, handed to the dialog as
 * its `defaultPath` so the picker opens where the user keeps hulls. It is
 * passed only when non-empty: an empty string is not a path, and a dialog
 * given one resolves nothing sensible, so the no-argument call's options stay
 * byte-identical to what they have always been.
 */
export async function pickStl(modelsPath = ''): Promise<StlPick | null> {
  if (!isDesktop()) return null
  const path = await openDialog({
    multiple: false,
    directory: false,
    filters: [{ name: 'STL', extensions: ['stl'] }],
    title: 'Open a kayak STL',
    ...(modelsPath === '' ? {} : { defaultPath: modelsPath }),
  })
  // `multiple: false` above, so a real pick is one path string. The array and
  // null spellings are dismissed rather than cast away, so a plugin change
  // cannot silently hand the app an array where it expects a path.
  if (typeof path !== 'string') return null
  const meta = await invoke<{ name: string; size_bytes: number; path: string }>('stl_meta', {
    path,
  })
  return { name: meta.name, sizeBytes: meta.size_bytes, path: meta.path }
}

/**
 * Native "choose a folder" dialog, answering the folder's path — the Settings
 * page's Models folder, which is nothing but the STL dialog's start folder.
 *
 * Null when the user cancels, on the same rule as `pickStl`: a dismissed dialog
 * is not an error and not a new setting. There is deliberately no reading and
 * no listing here; the app stores the path and hands it to `pickStl`.
 */
export async function pickModelsFolder(): Promise<string | null> {
  if (!isDesktop()) return null
  const path = await openDialog({
    directory: true,
    title: 'Choose the folder your models live in',
  })
  // `directory: true` answers one path string, or null for a cancel. The array
  // and the empty-string spellings are dismissed rather than cast away, for the
  // same reason `pickStl` dismisses them.
  if (typeof path !== 'string' || path === '') return null
  return path
}

/**
 * The picked file's raw bytes, as an `ArrayBuffer` — the same shape
 * `File.arrayBuffer()` gives the browser path, so both feed one parse function.
 */
export async function readStlBytes(path: string): Promise<ArrayBuffer> {
  const bytes = await invoke<ArrayBuffer>('read_stl_bytes', { path })
  return bytes
}

/** The sub-folder inside the models folder that saved runs live in. */
export const RUNS_FOLDER_NAME = 'Kayak Analyzer runs'

/** One run export, spelled for the shell's `save_run_export` command. */
export interface RunExportFile {
  /** The Settings page's models folder — the runs folder is created inside it. */
  modelsFolder: string
  /** The leaf name only, never a path: the shell refuses one. */
  fileName: string
  /** The whole file body, exactly as `runExportJson`/`runExportCsv` wrote it. */
  contents: string
}

/**
 * Write one run export, answering the full path the shell wrote.
 *
 * On the desktop the file lands in
 * `<modelsFolder>/Kayak Analyzer runs/<fileName>` — inside the folder the user
 * already chose for the app's models, because that is the one folder they have
 * told the app they own, and a "Save" dialog would be a third place to keep
 * hulls and runs apart. The shell creates the runs folder and writes
 * atomically.
 *
 * In a browser tab there is no shell and no folder, so the file is downloaded
 * exactly as the app has always saved anything: an object URL on a synthetic
 * anchor. The answer there is `null` — a download has no path to report — and
 * the caller says "Downloaded <name>" rather than inventing a location.
 */
export async function saveRunExport(file: RunExportFile): Promise<string | null> {
  if (!isDesktop()) {
    downloadInTab(file.fileName, file.contents)
    return null
  }
  return invoke<string>('save_run_export', {
    modelsFolder: file.modelsFolder,
    folderName: RUNS_FOLDER_NAME,
    fileName: file.fileName,
    contents: file.contents,
  })
}

/** The browser tab's save: one click on a synthetic, never-mounted anchor. */
function downloadInTab(fileName: string, contents: string): void {
  const blob = new Blob([contents], {
    type: fileName.endsWith('.json') ? 'application/json' : 'text/csv',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Revoking after a delay, not on the next line: the download has only been
  // REQUESTED when `click()` returns, and a tab that reads the blob later
  // (Firefox, Safari) would find it already gone and save nothing - while the
  // status line still reports "Downloaded". One minute is longer than any
  // browser takes to start the write, and the URL dies with the document.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---------------------------------------------------------------------------
// Settings storage
// ---------------------------------------------------------------------------

/**
 * The read, write and removal the app's storage modules need, and no more.
 *
 * `read` is `inputs.ts`'s own `StorageReader` - the shape
 * `localStorage.getItem` satisfied there before the port - imported rather than
 * re-declared, so the store is typed against the very contract the modules that
 * consume it already publish.
 *
 * `write` is a `StorageWriter` (a `(key, value) => void` accepts any return
 * type, so a settings write-through takes it unchanged) PLUS the promise that
 * settles once this write has reached the transport. That promise is the whole
 * point of it: the storage behind the store is asynchronous now, so the caller
 * that needs to know the outcome cannot catch it.
 *
 * `remove` deletes one key from storage. It exists for the one-shot purges an
 * app runs when a key it no longer reads is still sitting in a user's storage:
 * the caller cannot leave the stale value behind and cannot do the deletion
 * itself, because the bag's actual location is the transport's business.
 */

export interface SettingsStore {
  read: StorageReader
  write: (key: string, value: string) => Promise<void>
  remove: (key: string) => Promise<void>
}

/**
 * Where the strings actually live: a whole-bag read, a whole-bag write, and a
 * one-key removal. `remove` is expressed against the SAME storage the other two
 * use - `localStorage.removeItem` in a tab, a bag rewritten without the key on
 * the desktop - so the in-memory bag and the stored one cannot disagree about a
 * key just because two different APIs were used to change it.
 */
export interface SettingsTransport {
  read: () => Promise<Record<string, string>>
  write: (bag: Record<string, string>) => Promise<void>
  remove: (key: string) => Promise<void>
}

/**
 * What the app reports when a settings write or removal fails, with the KEY that
 * was being written - the key is what lets the caller's report name what never
 * reached storage. There is one warning for every key now: the general
 * "settings never reached disk" banner.
 */
export type WriteFailure = (key: string, cause: string) => void

/**
 * A synchronous key/value store over an asynchronous whole-bag transport.
 *
 * The read side is HYDRATED before the app renders anything: the settings bag
 * and the home form's seed both read through it in state initialisers, and
 * returning defaults until a disk read resolved would boot the app with the
 * wrong conditions and then change them under the user. So `App.tsx` awaits
 * this before mounting the shell.
 *
 * The write side is write-through: the bag is updated in memory immediately and
 * the transport is scheduled right behind it. It never THROWS - the transport
 * is asynchronous, so there is nobody left on the stack to catch it by the time
 * it settles - so a caller that needs to know the outcome takes the promise
 * `write` returns, and a caller that does not care simply ignores it (the
 * rejection is already handled, so it is not an unhandled rejection). The
 * `onFailure` report is the other half: it is how the app finds out about a
 * write NOBODY AWAITED.
 *
 * `remove` is the write side's mirror and nothing more: the key leaves the
 * in-memory bag first, the transport is asked to drop it behind that through
 * the SAME chain, and its failure is reported exactly as a write's is. A
 * removal nobody awaited is still not an unhandled rejection.
 *
 * Writes are serialised through ONE promise chain, and the chain's shape is the
 * whole trick: each write appends exactly one link to the tail it can currently
 * see, and that link both performs the write and handles its own failure, so it
 * always resolves. There is no separate catch step to reassign `queue`, hence
 * nothing a failing link's handler can orphan: a write issued after a failure,
 * or from inside a failure handler itself, still joins the same chain in write
 * order. The earlier design caught the rejection on the OUTSIDE and reset
 * `queue` there, which dropped every link appended meanwhile onto a fresh
 * chain - two overlapping transports, and the older bag landing last.
 */
export async function createStore(
  transport: SettingsTransport,
  onFailure?: WriteFailure,
): Promise<SettingsStore> {
  let bag = await transport.read()
  let queue: Promise<void> = Promise.resolve()

  // One link on the chain, shared by `write` and `remove`: the operation is
  // performed, the chain's own continuation handles the failure (on a COPY, so
  // the next link still runs after one), and the report goes out on the
  // original. The bag in memory is NOT rolled back - the app is working from
  // it, and this is what tells the user the change never reached storage.
  const settle = (key: string, perform: () => Promise<void>): Promise<void> => {
    const settled = queue.then(perform)
    queue = settled.catch(() => {})
    settled.catch((err: unknown) => {
      const cause = err instanceof Error ? err.message : String(err)
      onFailure?.(key, cause)
    })
    return settled
  }

  const write = (key: string, value: string): Promise<void> => {
    bag = { ...bag, [key]: value }
    // The whole bag, snapshotted now: a later write in this same tick builds
    // its own, larger snapshot, so the transport sees the writes in order and
    // the last one carries everything.
    const next = { ...bag }
    return settle(key, () => transport.write(next))
  }

  const remove = (key: string): Promise<void> => {
    // The key leaves the bag BEFORE the snapshot, so the transport is never
    // handed a bag that still carries it: a write of the whole bag after a
    // removal would otherwise restore the value just deleted.
    const next = { ...bag }
    delete next[key]
    bag = next
    return settle(key, () => transport.remove(key))
  }

  const read = (key: string): string | null => bag[key] ?? null
  return { read, write, remove }
}

/** The browser tab's own store: `localStorage`, unchanged. */
export function localTransport(): SettingsTransport {
  return {
    remove: async (key) => {
      // The one key, and a REACHING refusal: `removeItem` throws on a disabled
      // API exactly as `setItem` does, and a purge's caller would otherwise
      // watch its `.catch` settle over a value that was never deleted.
      localStorage.removeItem(key)
    },
    read: async () => {
      const bag: Record<string, string> = {}
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i)
          if (key === null) continue
          const value = localStorage.getItem(key)
          if (value !== null) bag[key] = value
        }
      } catch {
        // Private mode, a disabled storage API: an empty bag is a first run.
      }
      return bag
    },
    write: async (bag) => {
      // A faithful `setItem` mirror, so a browser tab's own refusal REACHES the
      // caller: `localStorage.setItem` throws on a full quota and on a disabled
      // API, and the banner above is the one thing the port had to keep
      // working. Swallowing it here would make a tab's storage failure
      // invisible again. (Keys are written in insertion order and one throw
      // abandons the rest, which is exactly what a bare `localStorage.setItem`
      // call did before the port.)
      for (const [key, value] of Object.entries(bag)) {
        localStorage.setItem(key, value)
      }
    },
  }
}

/** The desktop's store: one JSON blob behind the shell's two fs commands. */
export function diskTransport(): SettingsTransport {
  return {
    // There is no `remove_key` in the shell and no need for one: the bag is
    // already read whole and written whole, so removing a key is a write of
    // the same bag without it. A fresh read first, because the caller's own
    // copy could be stale - this transport is the store's, and the store's bag
    // is what it snapshots from.
    remove: async (key) => {
      const bag = await invoke<string | null>('read_settings')
      if (bag === null) return
      let parsed: unknown
      try {
        parsed = JSON.parse(bag)
      } catch {
        // A corrupted bag is a first run, and there is no key to remove from
        // one: nothing to do, and no failure to report.
        return
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return
      const next = { ...(parsed as Record<string, string>) }
      delete next[key]
      await invoke('write_settings', { json: JSON.stringify(next) })
    },
    read: async () => {
      try {
        const text = await invoke<string | null>('read_settings')
        if (text === null) return {}
        const parsed: unknown = JSON.parse(text)
        // An array is `typeof 'object'` and not null, so it needs its own
        // dismissal: a `["x"]`-shaped corrupted file must not expose "0" as a
        // storage key.
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
        return parsed as Record<string, string>
      } catch {
        // No shell, a hand-corrupted file: treat it as a first run rather than
        // refusing to boot, exactly as a throwing `localStorage` was.
        return {}
      }
    },
    write: async (bag) => {
      await invoke('write_settings', { json: JSON.stringify(bag) })
    },
  }
}

/**
 * The store the app boots with. Awaited before the shell mounts so the first
 * render already reads the user's own inputs.
 *
 * It NEVER REJECTS, and `App.tsx`'s boot has no fallback because of it: both
 * transports guard their own read (an unreadable bag is a first run) and
 * `isTauri()` only reads a boolean. A transport that throws outside its own
 * guard would hang the boot on "Loading settings" - that is the one invariant
 * to keep when adding a third transport.
 */
export async function loadSettingsStore(onFailure?: WriteFailure): Promise<SettingsStore> {
  const transport = isDesktop() ? diskTransport() : localTransport()
  return createStore(transport, onFailure)
}
