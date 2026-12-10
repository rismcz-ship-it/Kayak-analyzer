# One `tauri dev` boot — the checklist

Status: **to run on Richard's machine.** Written 2026-12-02 from the re-measurement round. One
real boot closes the last two open items, and no suite in `npm run ci` can close either of them:
there is no Rust toolchain in CI, and nothing in CI runs a browser.

## 0. Boot

```
npm.cmd run tauri dev
```

(`npm.ps1` is blocked by this machine's execution policy — use `npm.cmd`. `npx` is blocked too.)
From the repo root, which is itself the non-ASCII-path test case. If port 5173 is taken the dev
command fails first; free it and retry.

## 1. Which path does the app run — the fleet, or the silent serial fallback?

**Why this is open:** the nested `worker_threads` measurement proves the coordinator and the
1.74× under Node only. Nested module workers *RUNNING in WebView2/Chromium* has never been
observed, and the fallback is silent — a refused `new Worker` produces bit-identical answers at
6.15 s instead of 3.54 s. This is open question 2 in `docs/notes/tauri-port.md`.

**How to tell them apart:**

1. Pick `tests/test-kayak.stl` in the native dialog (Browse files).
2. Wait for the mesh to render, then click **Calculate** and time the wait until the results
   appear.
3. | wait | verdict |
   | --- | --- |
   | **~3.5–4.5 s** | the fleet ran — nested module workers work in WebView2 |
   | **~6–7 s** | the silent serial fallback ran — nested module workers are refused |

Corroboration if wanted: DevTools (right-click → Inspect) → the worker threads. Serial shows one;
the fleet shows the nested per-job threads. The answers are identical either way, so the wall
clock is the only honest tell.

**Record the number** (and which path) back into the re-measurement table in
`docs/notes/tauri-port.md` and the "Measured speedup" section of `docs/notes/solver-fleet.md` —
that is what turns open question 2 into a closed one.

## 2. The atomic `write_settings` (review finding F2)

**Why this is open:** `write_settings` in `src-tauri/src/main.rs` writes a sibling
`settings.json.tmp` and then renames it over the target, so a crash mid-write can never leave a
truncated blob. No suite reaches the shell, so the behaviour is only observable on a real boot.

**How to exercise it:**

1. Change something that persists: any Settings field — water, units, default conditions,
   the models folder (all written into the one `settings.json` bag), or save a run export
   from the results panel (the models folder's `Kayak Analyzer runs` sub-folder).
2. Let the write happen, then look at `%APPDATA%\com.kayak.analyzer\`:

   | observation | expected |
   | --- | --- |
   | files in the directory | exactly `settings.json` — **no `settings.json.tmp` left behind** |
   | `settings.json` | valid JSON, complete (not truncated, closing brace present) |
3. Close and re-open the app: the changed values are restored (this also exercises
   `read_settings`' first-run/`null` branch in reverse).
4. Repeat the write a few times in a row; the `.tmp` must never accumulate and the file must stay
   valid JSON each time.

A failed rename is not reproducible on demand — the observable contract is the absence of
corruption and the absence of a stray `.tmp`.

## 3. Already verified 2026-12-02 — do not re-do

Real shell boot, native dialog, end-to-end solve reproducing the baseline (trim +3.60°, draft
127.9 mm, bow FB 222.2 / stern FB 22.3 mm, GM 106.9 mm, AVS ≈ 40.7°), `crypto.subtle` under the
live origin, the roster record written to disk with its `modelHash`, and the web build still
working in a tab. All in "What is verified" in `docs/notes/tauri-port.md`.

Note (2026-12-10): the roster that record belonged to is gone — Compare is two live slots and
nothing persists, so the stored roster is purged once at boot. What replaces it is the explicit
run export (results panel → Save JSON / Save CSV), which lands in the models folder's
`Kayak Analyzer runs` sub-folder on the desktop and is a download in a tab. Section 2's step 1
now exercises `save_run_export`'s atomic write instead.