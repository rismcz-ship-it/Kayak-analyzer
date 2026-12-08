/**
 * The settings overlay's dismissal and focus rules, kept out of the component
 * that wires them.
 *
 * Settings is a window OVER the page, not a page of its own: a centered
 * dialog on a dimmed backdrop, left by an outside click, the Escape key or
 * its own × button. Those decisions are pure arithmetic over values the caller
 * reads off the DOM, and each one is a place where a plausible one-liner
 * quietly misbehaves - so they live here, unit-testable without a browser, and
 * `SettingsOverlay.tsx` only calls them.
 *
 *  - `keyDismisses` exists so the window's ONE keyboard exit is named once.
 *    Closing on Enter or Tab would strand a keyboard user: Enter does nothing
 *    else in this dialog, and Tab must keep moving focus inside it.
 *  - `nextTabTarget` is the focus trap's wrap. An unknown current id falls
 *    back to the ends of the list rather than to null, so a Tab pressed while
 *    focus sits on an un-id'd node still moves into the window instead of
 *    leaking to whatever is behind the backdrop.
 *  - `outsideClickWantsClose` is what separates INSIDE from OUTSIDE, with a
 *    null dialog and a null target both answering "no" - a stale reference
 *    must not close an already-closed window.
 *  - `focusReturnIsUsable` decides which saved element is worth restoring
 *    focus to on close. `<body>` is the case that earns the rule: an engine
 *    that does not focus a `<button>` on mousedown leaves `activeElement`
 *    there, and a null-and-in-document guard passes it straight through, so
 *    the "focus returns to the gear" claim would be met by focusing nothing.
 */

/** Only Escape closes the window. Tab and Enter stay inside it. */
export function keyDismisses(key: string): boolean {
  return key === 'Escape'
}

/**
 * The focus trap's next stop in `ids` (the window's focusable ids, in DOM
 * order as the caller read them). Wraps at both ends; an empty list, or a
 * current id that is not in the list (including null), enters at the far end
 * for the direction of travel.
 */
export function nextTabTarget(
  ids: readonly string[],
  currentId: string | null,
  backward: boolean,
): string | null {
  if (ids.length === 0) return null
  const at = currentId === null ? -1 : ids.indexOf(currentId)
  if (at < 0) return backward ? ids[ids.length - 1] : ids[0]
  const step = backward ? -1 : 1
  return ids[(at + step + ids.length) % ids.length]
}

/**
 * The one property of the window node the outside-click rule needs. Declared
 * as a METHOD, not a function-typed property, so parameter bivariance lets a
 * real `HTMLElement` satisfy it - the same rule
 * `src/lib/viewer-context.ts` documents for its own target.
 */
export interface ContainsTarget {
  contains(node: unknown): boolean
}

/**
 * True when there IS a dialog and `target` is neither the dialog nor inside
 * it. A null dialog (closed) or a null target (no event target on record) is
 * never an outside click.
 */
export function outsideClickWantsClose(
  target: EventTarget | null,
  dialog: ContainsTarget | null,
): boolean {
  if (dialog === null || target === null) return false
  return !dialog.contains(target)
}

/** The one property a saved focus target must have to be focusable again. */
export interface FocusableNode {
  focus(): void
}

/**
 * The two document nodes the outside-click rule needs by reference. Declared
 * the same way `ContainsTarget` is - a shape, not a `Document`, so a real
 * `document` satisfies it structurally and a test can hand in a stand-in.
 */
export interface DocumentNodes {
  body: Element | null
  documentElement: Element | null
  contains(node: unknown): boolean
}

/**
 * True when `saved` is a node the window can hand the keyboard back to: it
 * exists, it can take focus, it is still in the document, and it is not
 * `<body>` or `<html>` - the two "focus" states that mean nobody is focused.
 * A type predicate, so the caller's `focus()` call needs no second guard.
 */
export function focusReturnIsUsable(
  saved: Element | null,
  doc: DocumentNodes,
): saved is Element & FocusableNode {
  if (saved === null) return false
  if (saved === doc.body || saved === doc.documentElement) return false
  if (typeof (saved as Partial<FocusableNode>).focus !== 'function') return false
  return doc.contains(saved)
}
