# Tauri v2 port — decision brief

Status: **implemented and verified in the real Tauri shell** (2026-12-02). Written 2026-12-01.
Owner: Richard (product decisions), agent (implementation). Plan go-ahead from Richard 2026-12-01.

## The decision

Port kayak-analyzer from a pure web app to a **Tauri v2 desktop app** that keeps the
webview UI.

- The frontend (~8,600 lines of React 19 / TypeScript / Three.js / Recharts) is
  **unchanged**.
- The solver, `src/lib/**`, and all 25 assertion suites are **unchanged** (plus one new:
  `tests/verify-host.ts`, the seam's own suite). The frozen
  spec (`verify-orientation.ts`, the published baseline 2714.4 × 613.1 × 325.1 mm,
  trim +3.60°, LCB–LCG 1.68 mm) is **not re-pinned**.
- Only four things change: the shell (`src-tauri/`, ~150 lines of Rust), the file input
  (`Upload.tsx`), settings storage (`localStorage` → a JSON file on disk), and the one new
  seam module `src/lib/host.ts` that the other two talk through.
- New runtime dependencies, named per AGENTS.md rule 5: npm `@tauri-apps/api`,
  `@tauri-apps/plugin-dialog` + dev `@tauri-apps/cli`. Rust crates: `tauri`, `serde`,
  `tauri-plugin-dialog`. **`tauri-plugin-store` was dropped** — two `std::fs` commands
  (`read_settings` / `write_settings`) hold the whole blob, so a store plugin would only
  re-implement them. **`notify` is out of scope this pass** (no folder watch).

## What was rejected, and why

| option | why not |
| --- | --- |
| **Electron** | bundles a second Chromium (~80 MB installer, 300–450 MB idle RAM) on a machine that also runs Fusion 360 |
| **Native Rust UI** (egui/iced/Slint/Dioxus) | deletes `Viewer3D.tsx` (658 lines) and the two GZ charts (351 lines) and every React component, and re-pins `verify-viewer-scene.ts` + 30 `verify-gz-marks` checks by hand. 2026 survey: **nine of ten Rust UI frameworks hand-roll charts**. Measured native RAM (egui 185 MB, iced 152 MB) is *in* the Tauri webview range, so the "native is lean" argument evaporates. |
| **Wails v2/v3** | same architecture, gentler language, but thinner ecosystem and no plugin equivalent |
| **Rust/WASM clipper** | puts the frozen baseline at risk for speed we don't need — a different language re-derives the last digits of plane clipping |
| **PWA / browser persistence** | gets "installed, no tab, auto-load" for zero port, but no folder watch and no real files on disk |

The original trigger for the port was a *perceived slow Windows file picker*. Measurement
disproved it — see below — so the port is now justified on its own merits, not on that
misdiagnosis. Say so out loud whenever this port is discussed.

## The measured evidence (test hull `tests/test-kayak.stl`, real code path, Node 22)

First measured 2026-12-01, while the fleet work was landing. Absolute numbers on this
machine moved between rounds (the serial solve was 6.2 s in one and 9.3 s in another
under different machine load), so the table below is kept for its SHAPE and the
single-run figures are superseded by the re-measurement further down.

| stage | time | share |
| --- | --- | --- |
| disk read | 23.5 ms | 0.2% |
| `STLLoader().parse` | 106.1 ms | 1.1% |
| `autoOrientToZUp` + `centerToOrigin` + `analyzeMesh` | 374.0 ms | 3.9% |
| `sha256Hex` | 14.1 ms | 0.1% |
| **`solveTrim` + GZ curve** | **8,980.8 ms** | **94.6%** |

Trim came out at 3.60° and `planesEvaluated` at 991 — the real solver, matching the
published baseline. Everything touching the file is **517 ms (5%)**; the 9 s is the
solver. The orient stage also runs on the main thread, which is the UI freeze on every
load.

### Re-measured 2026-12-02 on `feat/tauri-desktop-port` @ `807cb4c` (after the fleet)

Same hull, same app default pose (75 kg, LCG 52%, KG 280 mm, heel 0°, ±4.5° at 0.1°),
same machine, ONE process: serial `solveTrim` and the fleet's `solveInFleet` timed
back to back, three runs each after a discarded warm-up, min reported. The fleet ran
through the REAL coordinator with REAL nested `worker_threads` behind a `Worker` shim
(only the worker runtime differs from a browser's) and its result was compared
field-by-field against the serial one: **identical**.

| stage | serial path (min) | fleet path (min) | fleet share of a load |
| --- | --- | --- | --- |
| disk read | 1.6 ms | 1.6 ms | 0.0% |
| `sha256Hex` | 4.7 ms | 4.7 ms | 0.1% |
| `STLLoader().parse` | 49.6 ms | 49.6 ms | 1.3% |
| `autoOrientToZUp` | 5.4 ms | 5.4 ms | 0.1% |
| `computeBounds` + `centerToOrigin` | 3.6 ms | 3.6 ms | 0.1% |
| `computeVertexNormals` | 5.4 ms | 5.4 ms | 0.1% |
| `analyzeMesh` | 196.6 ms | 196.6 ms | 5.2% |
| **the solve** | **6,150.9 ms** | **3,539.9 ms** | **93.0%** |
| **a load, end to end** | **6.42 s** | **3.81 s** | |

**1.74×**, and `prepareSolveContext` (the decimate, 40,212 → 12,000 triangles) is
865 ms of structurally serial work in BOTH paths — the pool parallelises the 30
candidate angles and the 10 GZ angles, not the decimate or the final
`findDraft0Trim`. Every result reproduced the baseline: trim 3.60°, draft 127.9 mm,
991 planes, GM 106.9 mm, 10 GZ points, and the fleet's 30 progress messages in ladder
order.

**Consequence: the "8.98 s / 94.6%" line above is stale twice over.** The fleet
(`0586f61`) already cut the solve by 1.74× before the port began, so a load that cost
~9.5 s costs ~3.8 s today; and the SHARE is still ~93% — the solve remains the load,
just at a third of the size. The remaining ceilings, in order: the decimate (865 ms,
structurally serial), per-angle clipper cost, and the unproven part of the fleet —
nested module workers actually RUNNING in WebView2/Chromium, which no Node measurement
can show. If WebView2 refuses them, the app silently runs the 6.15 s serial path with
correct answers, so the only way to tell the two paths apart on Richard's machine is a
real `tauri dev` boot (see Open below).

## Known traps

1. **Tauri v2 changed the Windows frontend origin to `http://tauri.localhost`**
   (Tauri migration docs; Hoppscotch issue #6287, 2026-10). That resets IndexedDB /
   localStorage / cookies and has been reported to make `crypto.subtle` unavailable.
   For this repo it is fatal-in-slow-motion: `sha256Hex` throws
   `SECURE_CONTEXT_ERROR`, the mesh loads with an **empty hash**, and `recordFromSolve`
   silently refuses every Compare record. **Fix, and verify on Richard's box:**
   `app > windows > useHttpsScheme: true` in `tauri.conf.json`.
2. **Non-ASCII user path** — `C:\Users\Richard Malán\`. Excellent test case for webview
   path handling; do not test only from a plain ASCII path.
3. **Unsigned installer** → SmartScreen wall for anyone but Richard. Only matters if
   someone else installs it.
4. **`npm run ci` grows a second failure mode** — a Windows packaging step that is not a
   test failure. CI never has the toolchain for a cross-build unless a Windows runner is
   added.
5. **`Upload.tsx` is the file the whole complaint is about** — the `<input type="file">`
   becomes a native dialog plus a list, and `UploadHandle.open` (Compare's "Replace STL")
   has to work against whatever seam replaces it.
6. **Screen automation is DPI-virtualised unless you fix it first.** A PowerShell
   automation script that does not call `SetProcessDpiAwarenessContext(-4)` reads the
   screen through `GetSystemMetrics` as 1536×864 while the real one is 1920×1080 at 125%
   scaling, and `SendInput`'s absolute normalisation expects *physical* pixels — so every
   click lands at 0.8× the intended point and appears to "miss". DPI awareness must be the
   FIRST call in any click script; only then are screen coordinates comparable.
7. **A console-subsystem release binary gives the INSTALLED app a terminal window**
   (2026-12-09, found on the teacher build). It shipped once already: `main.rs` lacked
   `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`, so Windows
   gave the app a console, and closing that console killed the app. The dev build KEEPS
   its console on purpose — that is where `tauri dev` prints errors. The tell is the PE
   header: subsystem 2 = GUI, 3 = console. Read it with
   `[BitConverter]::ToUInt16($b, [BitConverter]::ToUInt32($b,0x3C)+92)`, and check the
   INSTALLED copy, not just the bundle output — the installer is the artifact that ships.

## What is verified (2026-12-02, Richard's machine, real shell)

| acceptance item | evidence |
| --- | --- |
| Rust toolchain | `cargo check` passes (rustc 1.100.1, MSVC link works despite Git-for-Windows `link.exe` first on PATH) |
| App boots | real Tauri window titled `Kayak Analyzer`, full UI rendered, no crash overlay |
| Native dialog | "Browse files" opens a real Windows picker titled **"Open a kayak STL"** with the **`STL (*.stl)`** filter set — `@tauri-apps/plugin-dialog` + `dialog:default` capability work |
| End-to-end solve | `tests/test-kayak.stl` picked from the native dialog → bounds 2,714.4 × 613.1 × 325.1 mm, watertight → Draft 127.9 mm, **Trim +3.6° bow up**, **Bow freeboard 222.2 mm**, **Stern freeboard 22.3 mm**, GM 106.9 mm, GZ_max 23.8 mm at 20°, AVS ≈ 40.7° — the baseline reproduced exactly |
| Disk storage | `%APPDATA%\com.kayak.analyzer\settings.json` (2251 bytes) holds `kayak-analyzer.compare.v1` = one real record, with `modelHash` `849e5a02…ced0626`, `trimDeg 3.6`, `bowFreeboardMm 222.2`, `planesEvaluated 991`, `converged true` |
| Disk storage, superseded 2026-12-10 | the Compare roster above was removed and that key is purged once at boot; run exports are written by hand into the models folder's `Kayak Analyzer runs` sub-folder (`save_run_export`), so nothing about a solve persists unless the user asks for it |
| `crypto.subtle` under the live origin | Node `crypto` independently confirms `sha256(tests/test-kayak.stl)` = `849e5a02…ced0626` — `useHttpsScheme: true` did its job, so a loaded model is identifiable and the run export can be written |
| Compare tab | rail "Compare" renders both slots and the empty state |
| Unit tests | all thirty assertion suites chained by `npm test` |
| Packaged build | `npm run build` exits 0; `dist/assets/fleet-worker-CiZFAytU.js` is emitted **self-contained** (no import/export statements) and both spawn sites (`solver-fleet.ts`, `solver-client.ts`) stay literal |
| Release bundle built, installed and launched | 2026-12-09: `npm run tauri build` → `bundle/nsis/Kayak Analyzer_0.1.0_x64-setup.exe` (2.37 MiB) + `bundle/msi/Kayak Analyzer_0.1.0_x64_en-US.msi` (3.37 MiB). Silent NSIS install on Richard's box; the installed exe launches titled "Kayak Analyzer", renders the full UI inside the packaged WebView2 (screenshot verified) and closes cleanly. NOT yet verified: a full solve through the installed binary (native dialog → Calculate → the baseline numbers) — the dev shell verified that 2026-12-02 and the shipped binary shares its Rust and its dist, so the teacher walkthrough doubles as that check. **Superseded 2026-12-10:** the NSIS and MSI bundles are gone — the installer is now Inno Setup, built by `npm run installer` into `bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe` (see `src-tauri/installer/README.md`). The old NSIS copy was uninstalled from Richard's box on the same day |
| Console-free launch (the teacher build) | 2026-12-09, found on the first shipped installer: the release binary was **console-subsystem**, so Windows opened a terminal window beside the app and closing that terminal closed the app. Fixed in `src-tauri/src/main.rs` with `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` — console in dev, GUI in release. Verified: PE subsystem 2 (GUI) in both the release exe and the installed copy; the reinstalled app launches titled "Kayak Analyzer" with **0 `conhost.exe` children**, renders the full UI, and exits cleanly. The teacher package's installer was refreshed with this build (SHA-256 `B750D322…B2C2A29`) |
| The web build still works | `isDesktop()` is false in a tab; the same `npm run dev` + `npm run build` are the browser ones |
| Load cost, re-measured 2026-12-02 | one Node process, HEAD `807cb4c`: serial `solveTrim` 6,150.9 ms vs the fleet's `solveInFleet` 3,539.9 ms (1.74×), results field-for-field identical, baseline reproduced (trim 3.60°, draft 127.9 mm, 991 planes, GM 106.9 mm) |

STL bytes cross the bridge as `tauri::ipc::Response` (an `ArrayBuffer`), not as a serde
`Vec<u8>` — a JSON array of numbers would be several times the size of the file. The 25 MB
cap is enforced in the frontend from `stl_meta`'s `size_bytes`, with a mirror check in
`read_stl_bytes` as the last line of defence only.

## Toolchain state on Richard's machine (as of 2026-12-02)

| prerequisite | status |
| --- | --- |
| Windows 11 Home 10.0.26200 | ✅ WebView2 ships with it |
| Node 22.22.3 / npm 10.9.8 | ✅ |
| Rust 1.100.1 (rustup, `x86_64-pc-windows-msvc`) | ✅ installed via winget |
| Windows 11 SDK 10.0.26100.0 | ✅ added to VS 18 Community |
| MSVC C++ build tools (`cl.exe` / `link.exe`) | ✅ installed — the component landed and `cargo check` + `npm run build` both link |
| Git-for-Windows `link.exe` | ⚠️ first on PATH — shadows MSVC's, but `cargo` still finds the right one; re-check if a link error ever appears |

VS 18 Community is a minimal 38-package install (no C++ workload); the C++ component was
added to it and is verified by a passing `cargo check`.

## Open questions

1. **Will anyone but Richard run this app?** Gates packaging and signing, not the
   architecture. **Answered 2026-12-09: yes — Richard's teacher gets the first installer.**
   Only the SmartScreen question that follows from an unsigned build remains (documented for
   the tester in `docs/teacher-quick-start.md`).
2. **Which path does the desktop app actually run — the fleet or the serial fallback?**
   The nested `worker_threads` measurement proves the coordinator and the speedup under
   Node; nested module workers RUNNING in WebView2/Chromium is still unmeasured (see
   "Measured speedup" in `docs/notes/solver-fleet.md`). One `tauri dev` boot settles it:
   the same hull solved in ~3.5 s proves the fleet, ~6.2 s proves the silent fallback,
   and the answers are identical either way, so the wall clock is the only tell.

## Next steps

1. **The distribution question is answered (2026-12-09: the teacher) and the first installer
   exists** — `src-tauri/target/release/bundle/inno/Kayak Analyzer_0.1.0_x64-setup.exe` (built by
   `npm run installer`; it was NSIS until 2026-12-10, when the whole wizard was rebuilt in Inno
   Setup so it could be black end to end).
   Signing is the only thing packaging still lacks: an unsigned installer shows the teacher a
   SmartScreen wall (trap 3, now real — see `docs/teacher-quick-start.md`). A code-signing
   certificate is the only honest fix and is a purchase, not code.
2. The folder watcher (`notify`) and a save-to-disk export (`references/` schemas still
   have no producer — that export was removed 2026-11-26) are both deliberately **not**
   built. Revisit them only if the workflow needs them.
3. The speed picture was re-measured 2026-12-02 after the fleet landed: a load is ~3.8 s
   end to end, of which the solve is ~3.5 s (93%). The port did not move that number and
   was never meant to; the fleet did. What is LEFT in the solve is the parity between
   this Node figure and the desktop app (nested module workers running in WebView2 —
   open question 2) and, underneath it, the decimate's 865 ms of structurally serial work.