import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type AppSettings, DEFAULT_SETTINGS } from '../lib/settings'
import { keyDismisses, nextTabTarget, outsideClickWantsClose } from '../lib/settings-overlay'
import SettingsPanel from './SettingsPanel'

/**
 * The settings WINDOW: the preferences pane in a dialog over the page.
 *
 * Settings used to be a third destination on the rail, which cost the user
 * the hull they were inspecting to change the water or the units. It is a
 * window over the Analyze or Compare tab now - a centered pane on a dimmed
 * backdrop - left by clicking outside it, by Escape or by its own × button.
 *
 * The pane itself is `SettingsPanel`, mounted as the window's body, so every
 * group, control and claim the page made reads exactly as it did, and this
 * file owns only the frame. That is why the component holds no settings state
 * of its own and writes nothing: the only state here is the restore counter
 * that tells the pane to re-seed its raw fields after the header's Restore
 * defaults button patches the frozen defaults through. The pane carries its own left nav (its
 * sections are the pane's business, not the frame's), which is what sets the
 * window's width: the nav column plus a comfortable content column, where the
 * pane alone used to fit in 560 px.
 *
 * The rules the frame needs are borrowed from `src/lib/settings-overlay.ts`
 * rather than inlined - `keyDismisses`, `nextTabTarget` and
 * `outsideClickWantsClose` here, and `focusReturnIsUsable` in `App.tsx`'s
 * close path - so the decisions a browser would have to be open to observe are
 * the ones `tests/verify-settings-overlay.ts` pins without a browser.
 *
 * The wrapper is NEVER conditionally rendered - it stays mounted and hides
 * itself with the `hidden` class when closed. The pane holds three raw
 * strings in its own state, so an unmount would throw away a half-typed
 * weight and re-seed it from the bag on the way back in, which reads as the
 * settings having reverted.
 */

/**
 * The window's focusable controls, read off the DOM once per keypress.
 *
 * `:not([disabled])` is not decoration: a disabled control CANNOT take focus,
 * so trapping on one dead-ends the wrap. The pane's Browse button is disabled
 * outside the desktop shell, and with it in the stop list a Tab from the last
 * field would compute that button, `preventDefault()` would already have fired
 * and `focus()` would be a no-op - every further Tab repeating the same dead
 * move, and the wrap at both ends never happening in a browser build at all.
 */
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface SettingsOverlayProps {
  settings: AppSettings
  /** A patch into the settings bag; the parent owns the state and the write. */
  onChange: (patch: Partial<AppSettings>) => void
  /** Close the window. The caller restores focus to whatever opened it. */
  onClose: () => void
  open: boolean
}

export default function SettingsOverlay({
  settings,
  onChange,
  onClose,
  open,
}: SettingsOverlayProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // Bumped on every restore so the pane re-seeds its raw default-condition
  // strings. The bag alone cannot tell it: a field holding a half-typed value
  // that never lifted leaves the stored defaults unchanged, yet must still be
  // cleared back to the frozen ones when Restore defaults is pressed.
  const [restoreCount, setRestoreCount] = useState(0)

  // Opening moves focus INTO the window, onto the close button: focusing the
  // first focusable would land on Restore defaults, where an accidental second
  // Enter would wipe the user's settings. `autoFocus` is not enough here: the
  // caller keeps this component mounted for the session, so the attribute
  // fires once at mount and never again - leaving the keyboard behind the
  // backdrop on every reopen after the first.
  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
  }, [open])

  const restoreDefaults = () => {
    onChange(DEFAULT_SETTINGS)
    setRestoreCount((count) => count + 1)
  }

  /**
   * An outside click closes; a click on the window or anything in it never
   * reaches here, because the window stops the mousedown itself.
   *
   * MOUSEDOWN, not click: a drag-select that starts on a control and ends on
   * the backdrop fires a mousedown inside and a mouseup outside, and a click
   * handler would dismiss the window the drag began in.
   */
  const dismiss = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (outsideClickWantsClose(e.target, dialogRef.current)) onClose()
    },
    [onClose],
  )

  /**
   * Escape leaves. Tab cycles through the window's own focusables, wrapping at
   * both ends, so a keyboard user cannot walk into the page behind the
   * backdrop. The stops are addressed the way the seam's ids need them: a
   * control WITH an id by that id, one without (the × button) by its position
   * in the list - a focusable that cannot be addressed would be unreachable
   * to the keyboard however the browser's own Tab order ranked it.
   *
   * A focus that is not one of the stops answers `null` rather than a synthetic
   * `#-1` id, which is the seam's own unknown-current-id case, and it is a
   * fallback rather than a rescue: this handler lives on the dialog node, so a
   * keypress only reaches it while focus is inside the window. Nothing here can
   * pull focus back from the page behind the backdrop - the backdrop is what
   * stops it getting there.
   */
  const onWindowKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (keyDismisses(e.key)) {
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const dialog = dialogRef.current
      if (dialog === null) return
      // VISIBLE stops only. The pane keeps every section mounted and hides the
      // inactive ones, so this selector matches controls the user cannot see:
      // `focus()` on a `display:none` node is a no-op, and `preventDefault()`
      // would already have fired - the same dead-end Tab that a disabled
      // control makes, and the reason `:not([disabled])` is in the selector
      // above. A hidden node has no client rects, which is what separates it
      // from a control that merely sits outside the scroll viewport.
      const stops = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.getClientRects().length > 0,
      )
      const keys = stops.map((node, at) => node.id || `#${at}`)
      const active = document.activeElement
      const activeAt = active instanceof HTMLElement ? stops.indexOf(active) : -1
      const from =
        active instanceof HTMLElement && activeAt >= 0 ? active.id || `#${activeAt}` : null
      const at = nextTabTarget(keys, from, e.shiftKey)
      const next = at === null ? -1 : keys.indexOf(at)
      if (next < 0) return
      e.preventDefault()
      stops[next].focus()
    },
    [onClose],
  )

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the dimmed scrim is a mouse convenience, not the only way out - Escape and the × button both close this window and are keyboard-reachable, so no keyboard user depends on this node
    <div
      className={`fixed inset-0 z-40 flex items-center justify-center p-4${open ? '' : ' hidden'}`}
      onMouseDown={dismiss}
    >
      {/* The dimmed page. A click anywhere on it is an outside click, caught
          by this container's own mousedown; it carries no meaning of its own,
          so it stays out of the accessibility tree.

          The colour is `page`, NOT `ink`: this is a dark theme, and `ink` is
          the near-white TEXT tone (#e8edf1), so an `ink` scrim paints a milky
          veil that makes the page behind it look LIGHTER, not dimmed.

          It is the palette's darkest tone at 85%, not `rail` at 70%: the
          lighter, thinner veil left the stage's bright 3D canvas and its text
          legible through the scrim, which read as the page going slightly
          hazy rather than receding behind a window. A darker, denser dim
          drops the page back and makes the pane the only thing in focus. */}
      <div className="absolute inset-0 bg-page/85" aria-hidden="true" />

      <div
        ref={dialogRef}
        id="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        className="relative flex h-[min(560px,85vh)] w-[min(780px,94vw)] flex-col overflow-hidden rounded-xl border border-line-2 bg-panel shadow-2xl shadow-black/60"
        onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => event.stopPropagation()}
        onKeyDown={onWindowKeyDown}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
          <h2 id="settings-dialog-title" className="text-[13px] text-ink">
            Settings
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={restoreDefaults}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line-2 px-2.5 text-[11px] text-ink-2 transition-colors hover:bg-panel-2 hover:text-ink active:scale-[0.98]"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-3.5 w-3.5">
                <path
                  d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <path
                  d="M3 3v5h5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Restore defaults
            </button>
            <button
              ref={closeRef}
              type="button"
              aria-label="Close settings"
              onClick={onClose}
              className="rounded-md p-1 text-ink-3 transition-colors hover:bg-panel-2 hover:text-ink"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-4 w-4">
                <path
                  d="M6 6l12 12M18 6L6 18"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {/* The pane fills the rest of the fixed height: its own `min-h-0
            flex-1` root is what lets the content column scroll inside it. */}
        <SettingsPanel settings={settings} onChange={onChange} restoreCount={restoreCount} />
      </div>
    </div>
  )
}
