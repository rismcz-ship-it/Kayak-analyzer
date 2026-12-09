# Settings Overlay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Settings from a separate page into a **window over the current one** — a centered dialog on a dimmed backdrop that opens from a new gear button, and closes on an outside click, the Escape key or its own × button. The four settings groups and all seven controls keep exactly the behaviour they have (write-through, no re-solve); only the frame changes.

**Architecture:** one new pure module (`src/lib/settings-overlay.ts` — the dismiss/focus decisions, DOM-free, following the `viewer-context.ts` seam precedent), one new component (`src/components/SettingsOverlay.tsx` — the backdrop, the window, the dismissal wiring), and edits to `Rail.tsx` + `App.tsx`. The existing `SettingsPanel.tsx` is **not touched** in this delivery. No new runtime dependencies.

**Tech Stack:** React 19 + TypeScript + Vite, plain DOM event handling and Tailwind classes already in use. **No new runtime dependencies**, no `@types/node`, no server, no modal library — the house pattern is a hand-rolled dialog behind a pure seam with a `verify-*` suite.

**Spec:** `docs/superpowers/specs/2026-12-07-settings-tab-redesign.md` (the audit of the page's CONTENT — its seven fixes A–G are the NEXT delivery, unchanged by this one) and this plan.

**Richard's four decisions (2026-12-08):**

1. Entry: a **new gear button** opens the overlay; its exact home is his call after seeing it (this plan puts it where the Rail's Settings entry already sits, which is the 2026-12-03 plan's original "reserved rail gear" position — moving it to a header bar later is a one-file change).
2. Shape: **centered window on a dimmed backdrop**.
3. Dismiss: **outside click + Escape + × button**.
4. Scope: **the overlay now, the seven content fixes next** — they still wait on the report's five open §7 calls.

## Global Constraints

- Work on the current branch `feat/tauri-desktop-port` (HEAD `9e3272c`). Never push. Per-task commits on this branch are covered by approval; **ask before committing anything outside a task step, and never push without being told.**
- Gate: `npm.cmd run ci` exits 0 (`npm.ps1` and `npx` are blocked on this machine). Biome writes its summary to stderr, so a successful run can render red under `2>&1` — **check the exit code.** While working, run `npm.cmd run typecheck` plus `npm.cmd exec -- biome check --write <touched files>` after each file; the full gate runs **once, at the very end** (per the 2026-11-17 cadence note in AGENTS.md).
- **The FROZEN SPEC does not move:** Z-up / X = LOA / bow +X, trim `+` = bow up, heel `+` = −Y side down, KG as a HEIGHT, the solver in mm / mm² / mm³, the documented coarse-then-fine sweep. No solver, geometry or math file is opened by this plan.
- No solver preset, advanced-number, theme, app-data-row, bow/stern-swap, search, left-nav or Save-button scope re-enters. The settings panel itself gains **no new control** in this delivery.
- The overlay subtree is **mounted once and hidden when closed**, never conditionally unmounted — the same rule the three tabs already follow (`App.tsx:182-187`, `:655-664`): a remount would reset the three default-condition fields and re-type the models path, which reads as the settings having reverted.
- New code is pure frontend; `src/lib/**` takes no React import (there are none today — keep it that way), so the dialog shell lives in `src/components/`.
- New suites follow the house `verify-*` style (print `FAIL`, exit non-zero on failure) and are appended to the `npm test` chain in `package.json`, the `tests/README.md` table and the `AGENTS.md` matrix in the task that creates them.
- All of it must work from `C:\Users\Richard Malán\projects\kayak-analyzer` (non-ASCII path), LF line endings, UTF-8 without BOM.
- **Review gate:** when the code work is complete, load the `review-delegation` skill and cross-review the whole diff with MiniMax M3.1-Flash (thinking). Fix every delivered finding, re-run the gate, report back. Richard's plan approval covers the commits inside the task steps below.

## Review Focus

Failure modes this UI change can produce that no single task's tests naturally cover — each pinned by the named step:

1. **Dismissal must not fire from inside the window.** A drag-select of a field's text that ends on the backdrop must not close the dialog, and a click on a control inside must not reach the backdrop handler. Pinned by Task 1's `outsideClickWantsClose` cases (inside target, null dialog, textarea child) and Task 2's `onMouseDown` (not `onClick`) choice, which is what makes a drag-select safe.
2. **A keyboard user must be able to leave.** Tab must cycle inside the window, not walk into the page behind it; Escape must close; focus must return to the gear that opened it. Pinned by Task 1's `nextTabTarget` cases and Task 2's focus-restore step.
3. **Closing must not lose typed settings.** The fields are local state seeded at mount; unmount-on-close would blank a half-typed weight. Pinned by Task 3's mount-once rule and the regression check in Task 4.
4. **Opening must not disturb the analysis.** The two tabs stay mounted behind the backdrop with their live WebGL loops and any in-flight solve; a solve that finishes while the overlay is open must still land. Pinned by Task 3's "nothing behind the overlay unmounts" assertion and the browser check.
5. **The overlay must not become a settings-v2.** Every claim the panel already makes (no re-solve, desktop-only Browse, display-only units) must survive the move; the report's audit items are the next delivery and are NOT silently half-done here. Pinned by `verify-settings-panel.tsx` staying green **without edit**.

## Task 1 — the pure seam + its suite

Files: `src/lib/settings-overlay.ts` (new), `tests/verify-settings-overlay.ts` (new), `package.json`, `tests/README.md`, `AGENTS.md`.

- [x] 1.1 Create `src/lib/settings-overlay.ts` — no React, no DOM globals, three exports:
  - `keyDismisses(key: string): boolean` — true only for `'Escape'` (the overlay's one keyboard exit; Tab and Enter stay inside the window).
  - `nextTabTarget(ids: readonly string[], currentId: string | null, backward: boolean): string | null` — the focus-trap's index math: next id, wrapping at both ends, `null` for an empty or unknown list. `ids` is the ordered list of the window's focusable ids the caller reads from the DOM.
  - `outsideClickWantsClose(target: EventTarget | null, dialog: ContainsTarget | null): boolean` — where `ContainsTarget` is the minimal `{ contains(node: unknown): boolean }` shape. True when there IS a dialog and the target is not the dialog and not inside it; false for a null dialog (closed) or a null target.
- [x] 1.2 Create `tests/verify-settings-overlay.ts` (house style, no mesh, no browser): `keyDismisses` (Escape only — Enter, Tab, 'a', 'Escape ' with whitespace are all false); `nextTabTarget` (forward, backward, wrap both directions, single-element list, empty list, unknown current id, null current id, duplicate-free order preserved); `outsideClickWantsClose` (outside target true; a child of the dialog false; the dialog itself false; null dialog false even with a target; null target false). Assert the module imports no React by reading its source text (the pattern `verify-inputs.ts` uses for its own module).
- [x] 1.3 Append the suite to the `npm test` chain in `package.json` after `verify-settings-panel.tsx`, add its row to the `tests/README.md` table and the `AGENTS.md` matrix (group: assert, trigger: viewer/UI overlay seam, validates: the three functions above).
- [x] 1.4 Scoped check: `npm.cmd run typecheck`, `npm.cmd exec -- biome check --write src/lib/settings-overlay.ts tests/verify-settings-overlay.ts`, then `npm.cmd exec -- tsx tests/verify-settings-overlay.ts` exits 0.

## Task 2 — the dialog shell

Files: `src/components/SettingsOverlay.tsx` (new), `tests/verify-settings-panel.tsx` (EXTEND — one new section).

- [x] 2.1 Create `src/components/SettingsOverlay.tsx`. Props: `settings: AppSettings`, `onChange: (patch: Partial<AppSettings>) => void`, `onClose: () => void`, and `open: boolean`. Structure:
  - the OUTER wrapper is always in the tree, toggled by `open` with the `hidden` class (not a conditional render — Task 3 keeps it mounted);
  - a `fixed inset-0 z-40 flex items-center justify-center p-4` container with `onMouseDown={dismiss}`;
  - the backdrop `absolute inset-0 bg-ink/60` with `aria-hidden="true"` (a click on it closes — the container's own handler catches the mousedown, and `stopPropagation` on the window's own `onMouseDown` keeps inside clicks in);
  - the window: `role="dialog"` `aria-modal="true"` `aria-labelledby="settings-dialog-title"`, `w-[min(560px,92vw)]`, `max-h-[85vh]`, the house panel surface (rounded border, `bg-panel`), a header row with the title `<h2 id="settings-dialog-title">Settings</h2>` and the × button (`aria-label="Close settings"`), then `<SettingsPanel>` as the body (its own `overflow-y-auto` wrapper provides the scroll inside the max height);
  - the × button is the window's first focusable; opening focuses it (`autoFocus` is enough here — no imperative ref needed) and closing returns focus to the caller (Task 3 hands the trigger's element back through `onClose` from a captured ref at the open site);
  - `onKeyDown` on the window: `keyDismisses` closes; Tab cycles via `nextTabTarget` over the window's own focusable ids (`button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])` read once per keypress) — focus lands on that id's element.
- [x] 2.2 Do NOT add a document-level keydown/mousedown listener — every handler is on the dialog's own nodes, so there is nothing to clean up and no listener can outlive the overlay.
- [x] 2.3 Extend `tests/verify-settings-panel.tsx` with a section that renders `<SettingsOverlay>` statically (the suite already renders the panel itself — the overlay is the same pane-in-a-window, so it is the same suite, same file) through EXISTING fakes: assert `role="dialog"`, `aria-modal`, `aria-labelledby` resolving to the visible title text, the × button present with its accessible name, and that the window node is the one carrying the stop-propagation mousedown (asserted on the node tree the render produces, per the suite's existing style). The existing assertions keep passing **unmodified** — the panel's markup did not move.
- [x] 2.4 Scoped check: typecheck, biome on the touched files, then the two suites: `npm.cmd exec -- tsx tests/verify-settings-panel.tsx` exits 0.

## Task 3 — the shell wires it: gear in, tab out

Files: `src/components/Rail.tsx`, `src/App.tsx`. (No test changes — no suite asserts the Rail or the tab set; verified 2026-12-08.)

- [x] 3.1 `Rail.tsx`: `TabKey` becomes `'analyze' | 'compare'` (Settings is no longer a destination — Richard's core request). Replace the foot's sliders "Settings" `NavButton` with the **gear** glyph (same position, `label="Settings"`, `title` unchanged), driven by new props `onOpenSettings: () => void` and `settingsOpen: boolean`; it is styled `active` while open and, being a toggle of a dialog, takes `aria-expanded` rather than `aria-current`. Update the component's doc comment: three destinations became two, and the foot is the preferences entry that opens the settings window.
- [x] 3.2 `App.tsx`: add `const [settingsOpen, setSettingsOpen] = useState(false)`; delete the settings tab's `div` and render the overlay inside `UnitsProvider` (the panel reads the units context) beside the two tab divs. The overlay stays mounted for the session and is hidden when closed — with the same one-line comment style the tab block already carries. Pass `settings`, `patchSettings`, `setSettingsOpen`. The gear's focus return: capture `document.activeElement` at the open site in a ref and restore it in the close handler — one `useRef`, no library.
- [x] 3.3 Keep everything else identical: the write-through effect, both banners, the two mounted tabs, the solver client. Nothing behind the overlay unmounts, so an in-flight solve still lands while the window is open.
- [x] 3.4 Scoped check: typecheck, biome on both files, `npm.cmd test` (all suites — this is the task where the whole chain is cheap insurance that removing `'settings'` broke nothing), and a build `npm.cmd run build` (the desktop app bundles the same sources; a broken import would only show here).

## Task 4 — docs, then the review gate

Files: `docs/superpowers/specs/2026-12-07-settings-tab-redesign.md`, `AGENTS.md`.

- [x] 4.1 Add an amendment note to the report's header (same shape as its two existing ones): the settings PAGE became a centered dialog window on 2026-12-08 per Richard's call; the audit and the seven fixes stand; the specific re-spellings the next delivery must apply are listed (the "page title as `h1`" of §3 B becomes the dialog's `aria-labelledby` title — an `h2` inside a modal, no `h1` on the page behind it; §2 B's "one flat grouped page" conclusion is about the CONTENT and survives inside the window; §7 item 5's browser models row is unchanged; §6's browser-check bullet gains the overlay's own outside-click/Escape round trip).
- [x] 4.2 `AGENTS.md`: add `src/components/SettingsOverlay.tsx` and `src/lib/settings-overlay.ts` to the repo-layout lists (Task 1 already added the test row).
- [x] 4.3 Load the `review-delegation` skill and cross-review the full diff (the four tasks' changes against `9e3272c`) with MiniMax M3.1-Flash (thinking). Fix every delivered finding on this lane, re-run the gate.
- [x] 4.4 Full gate, once: `npm.cmd run ci` exits 0.
- [x] 4.5 Hand back to Richard: what shipped, the review's findings and their fixes, and the one open call he reserved — the gear's home (Rail foot as built, or a header bar). No commit outside the task steps without asking; no push.

## What this plan deliberately does NOT do

- It does not change the settings panel's content, copy, controls or assertions — the report's seven fixes are the next delivery and still wait on the five §7 calls.
- It does not make the window draggable or resizable (Richard's simplicity rule; a fixed centered window has no z-order or reposition work).
- It does not animate beyond a plain CSS transition class; no motion library, no focus-trap dependency, no portal (the dialog renders inside `UnitsProvider` in the normal tree).
- It does not touch the solver, the geometry, the worker/fleet, the storage bag, the roster or the frozen spec.

## Amendments after execution (2026-12-08, Richard's two visual calls)

- **The backdrop is `bg-rail/70`, not the `bg-ink/60` written above.** `ink` is this dark theme's near-white TEXT tone (`#e8edf1`), so an ink scrim painted a milky veil and the page behind the window looked LIGHTER, not dimmed. `rail` is the palette's dark tone and the dim it was meant to be. `tests/verify-settings-panel.tsx` asserts the scrim is `rail` and is NOT `ink`, so the light-veil bug stays shut.
- **The rail's Settings entry keeps its ORIGINAL icon** (three rules with three knobs), not the gear drawn above. The delivery that turned the tab into a window drew a gear; Richard asked for the original back and it is restored verbatim, so the icon is unchanged from the pre-window rail. "Gear" survives only as the informal name of the control — its DOM id and `SETTINGS_GEAR_ID` identifier were kept to leave the source-read assertions and the focus-restore handle alone.