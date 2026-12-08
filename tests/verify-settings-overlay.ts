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
// The React wiring itself - which element is `dialog`, where the mousedown
// handler sits, how focus returns to the gear - is DOM behaviour this file
// cannot execute; the same contract `tests/verify-viewer-scene.ts` documents.
//
// Run: npm.cmd exec -- tsx tests/verify-settings-overlay.ts

import { readFileSync } from 'node:fs'
import { keyDismisses, nextTabTarget, outsideClickWantsClose } from '../src/lib/settings-overlay.js'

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
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent(): boolean {
    return true
  }
  contains(node: unknown): boolean {
    if (node === this) return true
    return this.children.some((child) => child.contains(node))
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
    'the seam declares all three exports',
    /export function keyDismisses\(/.test(source) &&
      /export function nextTabTarget\(/.test(source) &&
      /export function outsideClickWantsClose\(/.test(source),
    'keyDismisses, nextTabTarget, outsideClickWantsClose',
  )
}

console.log(`\n${checks} checks, ${fails} failed`)
if (fails > 0) {
  console.log('FAIL: the settings overlay seam regressed')
  process.exit(1)
}
console.log('ALL SETTINGS OVERLAY CHECKS PASS')
