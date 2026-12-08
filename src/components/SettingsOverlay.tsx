import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { useCallback, useEffect, useRef } from 'react'
import type { AppSettings } from '../lib/settings'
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
 * The pane itself is UNTOUCHED: `SettingsPanel` is mounted as the window's
 * body, so every group, control and claim the page made reads exactly as it
 * did, and this file owns only the frame. That is why the component holds no
 * settings state of its own and writes nothing. One consequence of leaving the
 * pane alone is accepted rather than hidden: the pane opens with its own
 * "Settings" line, so the word appears twice in this window - the frame's
 * header and the pane's first line. Removing the pane's copy is a CONTENT
 * change, which belongs to the delivery that owns the pane's copy, not here.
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

  // Opening moves focus INTO the window. `autoFocus` is not enough here: the
  // caller keeps this component mounted for the session, so the attribute
  // fires once at mount and never again - leaving the keyboard behind the
  // backdrop on every reopen after the first.
  useEffect(() => {
    if (!open) return
    dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
  }, [open])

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
      const stops = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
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

          The colour is `rail`, NOT `ink`: this is a dark theme, and `ink` is
          the near-white TEXT tone (#e8edf1), so an `ink` scrim paints a milky
          veil that makes the page behind it look LIGHTER, not dimmed. `rail`
          is the palette's darkest tone and reads as the dim it is meant to be. */}
      <div className="absolute inset-0 bg-rail/70" aria-hidden="true" />

      <div
        ref={dialogRef}
        id="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        className="relative flex max-h-[85vh] w-[min(560px,92vw)] flex-col overflow-hidden rounded-xl border border-line-2 bg-panel"
        onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => event.stopPropagation()}
        onKeyDown={onWindowKeyDown}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
          <h2 id="settings-dialog-title" className="text-[13px] text-ink">
            Settings
          </h2>
          <button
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

        {/* The pane, exactly as the page rendered it: its own `min-h-0 flex-1
            overflow-y-auto` wrapper is the window's scroll, inside the max
            height. */}
        <SettingsPanel settings={settings} onChange={onChange} />
      </div>
    </div>
  )
}
