// The settings overlay's dismissal seam (library only, no browser).
//
// Settings became a window OVER the page: a centered dialog on a dimmed
// backdrop, dismissed by an outside click, the Escape key or its own × button.
// Three non-obvious rules decide whether that reads as a window or as a bug,
// and all three live in `src/lib/settings-overlay.ts` so the DOM wiring in
// `src/components/SettingsOverlay.tsx` only calls them:
//
//  1. ESCAPE ONLY. A dialog that closed on Enter would swallow the Enter that
//     submits nothing here, and one that closed on Tab would trap a keyboard
//     user who never asked for it. The overlay's one keyboard exit is Escape,
//     asserted exactly so Tab is NOT in the set.
//
//  2. TAB WRAPS INSIDE THE WINDOW. The focus trap's wrap - in BOTH directions
//     - is what keeps a keyboard user cycling the settings instead of walking
//     into the page behind the backdrop. The fallback for an unknown current
//     id lands on the ends of the list, so a Tab pressed while focus sits on a
//     node without an id still moves INTO the window rather than leaking to
//     whatever is behind it.
//
//  3. INSIDE IS NOT OUTSIDE. `outsideClickWantsClose` is what keeps a click on
//     a control (and a drag-select that ends on the backdrop) from closing the
//     window, and its null cases are what keep a stale dialog reference from
//     closing an already-closed one.
//
//  4. FOCUS COMES BACK TO SOMETHING REAL. Closing restores focus to whatever
//     opened the window, and the rule for WHICH saved element is worth
//     restoring is not a detail of the caller: an engine that never moves focus
//     to the button on mousedown (WebKit leaves `document.activeElement` on
//     `<body>`) would otherwise "restore" focus to the body - satisfying both a
//     null check and an in-document check while leaving the user's next Tab at
//     the top of the document. So the body and the root element are named as
//     unusable, as is a node with no `focus` method and one that has left the
//     document.
//
// The React wiring itself - which element is `dialog` and where the mousedown
// handler sits - is DOM behaviour this file cannot execute; the same contract
// `tests/verify-viewer-scene.ts` documents.
//
// Run: npm.cmd exec -- tsx tests/verify-settings-overlay.ts

import { readFileSync } from 'node:fs'
import {
  focusReturnIsUsable,
  keyDismisses,
  nextTabTarget,
  outsideClickWantsClose,
} from '../src/lib/settings-overlay.js'

let fails = 0
let checks = 0
const check = (label: string, ok: boolean, detail: string) => {
  checks++
  if (!ok) fails++
  console.log(`  ${label.padEnd(34)} ${detail}  ${ok ? 'ok' : '<<< FAIL'}`)
}

/** A node stand-in: knows whether another node is it, a child, or a stranger. */
class FakeNode implements EventTarget {
  children: FakeNode[] = []
  body: FakeNode | null = null
  documentElement: FakeNode | null = null
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent(): boolean {
    return true
  }
  contains(node: unknown): boolean {
    if (node === this) return true
    return this.children.some((child) => child.contains(node))
  }
  focus() {}
}

/** The other half of the stand-in: a node that cannot take focus at all. */
class UnfocusableNode implements EventTarget {
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent(): boolean {
    return true
  }
  contains(): boolean {
    return true
  }
}

// --- 1. which key dismisses -------------------------------------------------

{
  const onEscape = keyDismisses('Escape')
  check('Escape dismisses', onEscape === true, `keyDismisses('Escape') -> ${onEscape}`)
}

{
  const others = ['Enter', 'Tab', 'a', 'A', 'Escape ', ' Escape', 'escape', 'esc', '']
  const bad = others.filter((key) => keyDismisses(key))
  check(
    'nothing else does - not Tab, not Enter',
    bad.length === 0,
    bad.length === 0
      ? `${others.length} non-Escape keys -> false`
      : `dismissing: ${bad.join(', ')}`,
  )
}

// --- 2. the focus trap's index math -----------------------------------------

{
  const ids = ['first', 'second', 'third']
  const forward = nextTabTarget(ids, 'first', false)
  check(
    'forward moves to the next id',
    forward === 'second',
    `nextTabTarget(${ids.join(',')}, 'first', false) -> ${forward}`,
  )
}

{
  const ids = ['first', 'second', 'third']
  const wrapped = nextTabTarget(ids, 'third', false)
  check('forward wraps at the end', wrapped === 'first', `from the last id -> ${wrapped}`)
}

{
  const ids = ['first', 'second', 'third']
  const back = nextTabTarget(ids, 'second', true)
  check(
    'backward moves to the previous id',
    back === 'first',
    `nextTabTarget(${ids.join(',')}, 'second', true) -> ${back}`,
  )
}

{
  const ids = ['first', 'second', 'third']
  const wrapped = nextTabTarget(ids, 'first', true)
  check('backward wraps at the start', wrapped === 'third', `from the first id -> ${wrapped}`)
}

{
  const single = nextTabTarget(['only'], 'only', false)
  const singleBack = nextTabTarget(['only'], 'only', true)
  check(
    'a one-element window stays put',
    single === 'only' && singleBack === 'only',
    `forward ${single}, backward ${singleBack}`,
  )
}

{
  const emptyForward = nextTabTarget([], null, false)
  const emptyBack = nextTabTarget([], 'x', true)
  check(
    'an empty list has nowhere to go',
    emptyForward === null && emptyBack === null,
    `forward ${emptyForward}, backward ${emptyBack}`,
  )
}

{
  const ids = ['alpha', 'beta', 'gamma']
  const unknownForward = nextTabTarget(ids, 'not-in-the-list', false)
  const unknownBackward = nextTabTarget(ids, 'not-in-the-list', true)
  check(
    'an unknown current id enters at the ends',
    unknownForward === 'alpha' && unknownBackward === 'gamma',
    `forward ${unknownForward}, backward ${unknownBackward}`,
  )
}

{
  const ids = ['alpha', 'beta', 'gamma']
  const nullForward = nextTabTarget(ids, null, false)
  const nullBackward = nextTabTarget(ids, null, true)
  check(
    'no current id enters at the ends too',
    nullForward === 'alpha' && nullBackward === 'gamma',
    `forward ${nullForward}, backward ${nullBackward}`,
  )
}

{
  // The caller reads ids off the DOM, whose order is the window's visual order,
  // not sorted. The trap must follow what it was handed.
  const ids = ['zeta', 'mid', 'apex']
  const chain = [
    nextTabTarget(ids, 'zeta', false),
    nextTabTarget(ids, 'mid', false),
    nextTabTarget(ids, 'apex', false),
  ]
  check(
    'the given order is followed, not sorted order',
    chain.join(',') === 'mid,apex,zeta',
    `z -> ${chain[0]} -> ${chain[1]} -> wraps to ${chain[2]}`,
  )
}

// --- 3. outside is outside --------------------------------------------------

{
  const dialog = new FakeNode()
  const control = new FakeNode()
  dialog.children.push(control)
  const stranger = new FakeNode()

  const outside = outsideClickWantsClose(stranger, dialog)
  const onControl = outsideClickWantsClose(control, dialog)
  const onDialog = outsideClickWantsClose(dialog, dialog)

  check('a click outside the window closes it', outside === true, 'a stranger -> true')
  check(
    'a click on a control inside does not',
    onControl === false,
    "the window's own child -> false",
  )
  check('a click on the window itself does not', onDialog === false, 'the window -> false')
}

{
  const stranger = new FakeNode()
  const noDialog = outsideClickWantsClose(stranger, null)
  check(
    'no dialog means nothing to close',
    noDialog === false,
    'a stranger with a null dialog -> false',
  )
}

{
  const dialog = new FakeNode()
  const noTarget = outsideClickWantsClose(null, dialog)
  check(
    'no target is not an outside click',
    noTarget === false,
    'a null target with a dialog -> false',
  )
}

// --- the seam stays a seam ---------------------------------------------------

{
  const source = new TextDecoder().decode(
    readFileSync(new URL('../src/lib/settings-overlay.ts', import.meta.url)),
  )
  check(
    'the seam imports no React',
    !/\bfrom\s+['"]react['"]/.test(source) && !/\bimport\s+\*\s+as\s+React\b/.test(source),
    'no react import in src/lib/settings-overlay.ts',
  )
  check(
    'the seam declares all four exports',
    /export function keyDismisses\(/.test(source) &&
      /export function nextTabTarget\(/.test(source) &&
      /export function outsideClickWantsClose\(/.test(source) &&
      /export function focusReturnIsUsable\(/.test(source),
    'keyDismisses, nextTabTarget, outsideClickWantsClose, focusReturnIsUsable',
  )
}

// --- 4. what a saved focus target is worth ----------------------------------

{
  const doc = new FakeNode()
  const body = new FakeNode()
  const html = new FakeNode()
  const gear = new FakeNode()
  const stranger = new FakeNode()
  doc.body = body
  doc.documentElement = html
  doc.children.push(gear)
  const fake = doc as unknown as Parameters<typeof focusReturnIsUsable>[1]
  /** The rule takes the DOM's `Element`; the stand-ins only need to be nodes. */
  const asElement = (node: FakeNode): Element => node as unknown as Element

  check(
    'the control that opened the window is a usable focus return',
    focusReturnIsUsable(asElement(gear), fake) === true,
    'a contained node with a focus method -> true',
  )
  check(
    'the document body is not - an engine that never focused the button leaves it there',
    focusReturnIsUsable(asElement(body), fake) === false,
    'body -> false',
  )
  check(
    'nor is the root element',
    focusReturnIsUsable(asElement(html), fake) === false,
    'documentElement -> false',
  )
  check(
    'nor is a node that has left the document',
    focusReturnIsUsable(asElement(stranger), fake) === false,
    'a stranger the document no longer contains -> false',
  )
  check(
    'a node that cannot take focus is not either',
    focusReturnIsUsable(new UnfocusableNode() as unknown as Element, fake) === false,
    'no focus method -> false',
  )
  check('nothing saved is not', focusReturnIsUsable(null, fake) === false, 'null -> false')
}

console.log(`\n${checks} checks, ${fails} failed`)
if (fails > 0) {
  console.log('FAIL: the settings overlay seam regressed')
  process.exit(1)
}
console.log('ALL SETTINGS OVERLAY CHECKS PASS')
