# Tauri v2 port — decision brief

Status: **decided, not started.** Written 2026-12-01. Owner: Richard (product decisions), agent (implementation).
Plan go-ahead from Richard 2026-12-01.

## The decision

Port kayak-analyzer from a pure web app to a **Tauri v2 desktop app** that keeps the
webview UI.

- The frontend (~8,600 lines of React 19 / TypeScript / Three.js / Recharts) is
  **unchanged**.
- The solver, `src/lib/**`, and all 23 assertion suites are **unchanged**. The frozen
  spec (`verify-orientation.ts`, the published baseline 2714.4 × 613.1 × 325.1 mm,
  trim +3.60°, LCB–LCG 1.68 mm) is **not re-pinned**.
- Only three things change: the shell (`src-tauri/`, ~150 lines of Rust), the file input
  (`Upload.tsx`), and settings storage (`localStorage` → a JSON file on disk).
- New runtime dependencies, named per AGENTS.md rule 5: `@tauri-apps/api`,
  `@tauri-apps/cli`. Rust crates: `tauri`, `serde`, `tauri-plugin-store`, `notify`.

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

**Consequence: the port will not make loading feel fast.** It fixes the workflow
(real paths, no dialogs, folder watch), and that is real, but the 9-second wait is
CPU-bound in `solveTrim` and needs its own fix.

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

## Toolchain state on Richard's machine (as of 2026-12-01)

| prerequisite | status |
| --- | --- |
| Windows 11 Home 10.0.26200 | ✅ WebView2 ships with it |
| Node 22.22.3 / npm 10.9.8 | ✅ |
| Rust 1.100.1 (rustup, `x86_64-pc-windows-msvc`) | ✅ installed via winget |
| Windows 11 SDK 10.0.26100.0 | ✅ added to VS 18 Community |
| MSVC C++ build tools (`cl.exe` / `link.exe`) | ❌ installing — component `Microsoft.VisualStudio.Component.VC.Tools.x86.x64` |
| Git-for-Windows `link.exe` | ⚠️ first on PATH — shadows MSVC's; the build may need the MSVC bin dir prepended |

VS 18 Community is a minimal 38-package install (no C++ workload). Hello-world `rustc`
build fails until the MSVC component lands, then must be re-verified.

## Open questions

1. **Sequencing** — solver-first (recommended) / port-first / both. The two don't overlap
   in files. Not yet answered. The solver work needs no toolchain, so it can start while
   Rust finishes installing.
2. **Will anyone but Richard run this app?** Gates packaging and signing, not the
   architecture.

## Next steps

1. Finish the MSVC install, verify `rustc` hello-world, restart OpenCode so `cargo` is on
   PATH.
2. Scaffold `src-tauri/` (`tauri.conf.json` with `useHttpsScheme: true`, `main.rs` ~5
   commands, capabilities, `Cargo.toml`).
3. Move file access behind one seam so the shell is swappable, then swap `Upload.tsx`
   and `App.tsx` storage.
4. Build and run all 23 suites **on Richard's machine**, and specifically re-check
   `sha256Hex` and the Compare roster under the real origin.
5. Only then decide on the folder watcher and save-to-disk (`references/` schemas still
   have no producer — that export was removed 2026-11-26).