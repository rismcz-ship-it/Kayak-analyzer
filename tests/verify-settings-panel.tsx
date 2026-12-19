// The Settings page and the window it lives in: `src/components/SettingsPanel.tsx`
// (the pane) and `src/components/SettingsOverlay.tsx` (the frame around it).
//
// Why this suite exists. `verify-settings.ts` pins the settings BAG - what a
// stored file is allowed to mean, and what it degrades to when hostile. It
// says so itself: the JSX is out of its reach. This suite closes that hole,
// because the page is where three of the settings become claims about the
// SCREEN, and each of the three has a way of being wrong that typecheck and
// `biome check` cannot see:
//
//  1. THE DEFAULT-CONDITION FIELDS SEED FROM THE BAG, IN THE SESSION'S UNIT.
//     A field seeded from `DEFAULT_SETTINGS` rather than from the bag would
//     read 75 kg in a session that had chosen 90 kg, and would read the same
//     numbers whichever unit system the page was rendered in - a metric
//     session's `280` sitting in a box labelled `in`. Both are pinned below,
//     through a second bag and through both unit systems.
//
//  2. THE WATER LINE QUOTES THE SOLVER'S OWN DENSITY. A typed "1025" beside a
//     solver that later reads a different table is two densities for one
//     hull, so the expected string is built from
//     `WATER_DENSITY_KG_PER_M3` exactly as the page builds it.
//
//  3. THE PAGE RE-SOLVES NOTHING. It mutates a bag; the pose on screen is
//     taken up by the next solve. A Calculate button on this page - or a
//     second button of any kind - would be the claim that changing a
//     preference re-solves a hull.
//
//  4. A SLOT PANEL'S HEEL SEEDS FROM ITS SLOT - the SLOT is now the only thing
//     it can seed from. The Settings tab is what makes this a screen claim:
//     CompareView keys the slot panel on the session's units, so switching
//     units REMOUNTS it and every seed is read again. It used to read whatever
//     provenance the panel was handed (a saved run's heel), so the panel showed
//     an angle the slot was not solving at, and the next field commit emitted
//     that 0 - an applied heel dropped by a units switch plus a keystroke.
//     Both directions are pinned in §6, and the seed itself is read off the
//     source there.
//
// What this suite does NOT cover, and says so rather than pretending: driving
// the dropdowns. `renderToStaticMarkup` is a single static render, so there is
// no state to carry between renders and no way to fire a change event - the
// units-change re-spell inside the page (`respellInputFields`, the F6 fold)
// stays covered by `verify-inputs.ts`, which pins that function, and by a
// read-through. What IS covered is what a user sees the moment the page opens,
// which is where a mislabelled or mis-seeded field does its damage.
//
// The page is rendered inside `UnitsProvider`, exactly as `App.tsx` mounts it,
// because `useUnits()` is where the labels and the spellings come from. §7
// mounts the same pane inside the window (the overlay frames the page; the
// page's own claims are unchanged by the frame), which is why the
// re-solves-nothing claim above is asserted on the pane's buttons and the
// window's own × button is pinned separately there.
//
// §7 says what it can and cannot prove. A static render carries attributes and
// DOM order; the React WIRING - which node a handler sits on, that `onClose` is
// reached from the × button, that `App.tsx` really restores focus to the gear -
// is read off the component's SOURCE the way §5 of `verify-compare-display.ts`
// reads its call sites. A label below therefore claims exactly as much as its
// evidence: where the proof is only a string in a file, the label says so.
//
// Run: npm.cmd exec -- tsx tests/verify-settings-panel.tsx

// A TYPE import, so it is erased at compile time: CompareView itself - which
// pulls in the solver client and its workers - is never loaded in Node.
import { readFileSync } from 'node:fs'
import type { SlotState } from '../src/components/CompareView.js'
import { WATER_DENSITY_KG_PER_M3 } from '../src/lib/hydrostatics.js'
import type { AppSettings } from '../src/lib/settings.js'

let checks = 0
let fails = 0
function check(ok: boolean, label: string, detail = ''): void {
  checks++
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    fails++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}
// tsx compiles the src components with the CLASSIC JSX transform, which emits
// `React.createElement`, so the component module looks for a global `React`
// when it is evaluated. It has to exist before that, hence the dynamic imports
// rather than top-level ones - the precedent is `verify-compare-display.ts`
// §5. `SettingsPanel` loads the host module (`isDesktop`, `pickModelsFolder`)
// and the solver's density table; `SlotPanel` loads the viewer and the upload
// (three.js, the STL loader) - none of them touches a browser global at import
// time, and a static render runs no effect, so both panels render in Node.
const reactModule = await import('react')
;(globalThis as { React?: unknown }).React = reactModule
const { renderToStaticMarkup } = await import('react-dom/server')
const { default: SettingsPanel } = await import('../src/components/SettingsPanel.js')
const { default: SlotPanel } = await import('../src/components/SlotPanel.js')
const { UnitsProvider } = await import('../src/components/UnitsProvider.js')
const { isDesktop } = await import('../src/lib/host.js')

/**
 * A settings bag with anything of it overridden. The defaults are the frozen
 * ones - fresh water, metric, 75 kg / LCG 52 % / KG 280 mm - because that is
 * the bag the published baseline is reachable with, so rendering it is the
 * case that matters most.
 */
function bag(patch: Partial<AppSettings> = {}): AppSettings {
  const base: AppSettings = {
    water: 'fresh',
    units: 'metric',
    defaults: { weightKg: 75, lcgPctLwl: 52, kgMm: 280 },
    modelsPath: '',
    theme: 'dark',
    reduceMotion: false,
  }
  return {
    ...base,
    ...patch,
    defaults: { ...base.defaults, ...(patch.defaults ?? {}) },
  }
}

/** Render the page for one bag, inside the provider that bag asks for. */
const render = (settings: AppSettings): string =>
  renderToStaticMarkup(
    <UnitsProvider units={settings.units}>
      <SettingsPanel
        settings={settings}
        // Nothing here clicks anything, so the callback is never invoked.
        onChange={() => {}}
        restoreCount={0}
      />
    </UnitsProvider>,
  )

// --- 1. four groups, and the water the bag names ----------------------------

console.log('\n=== 1. four groups, and the water the bag names ===')

const fresh = render(bag())

// The three tabs: General (every app has one), Appearance (the theme and
// reduced-motion controls), Files (the models folder). Their titles are the
// pane's `<h3>` section headings.
for (const title of ['General', 'Appearance', 'Files']) {
  check(fresh.includes(`>${title}</h3>`), `the page has a ${title} tab`)
}
// ...and the cards inside them keep their own names.
for (const title of ['Water', 'Units', 'Default conditions', 'Models folder']) {
  check(fresh.includes(`>${title}</p>`), `the page has a ${title} card`)
}

// THE LEFT NAV. The pane is a nav column plus one tab at a time — the shape
// every desktop settings screen has. The nav is a table of contents with a
// search box on top: three entries in tab order, the first marked current,
// and the build's version in its foot. A static render cannot click an entry,
// so the SWITCH itself is a source read below; what is pinned here is what
// the pane opens showing.
const { APP_VERSION } = await import('../src/lib/app-version.js')
const nav = fresh.slice(fresh.indexOf('<nav'), fresh.indexOf('</nav>'))
for (const title of ['General', 'Appearance', 'Files']) {
  check(nav.includes(`${title}</button>`), `the nav lists ${title}`)
}
check(
  fresh.includes('aria-label="Settings sections"') === true,
  'the nav names itself for a screen reader',
)
check(
  fresh.split('aria-current="true"').length - 1 === 1,
  'exactly one nav entry is marked current',
)
check(
  fresh.indexOf('aria-current="true"') < fresh.indexOf('Appearance</button>'),
  'and it is the first one — the tab the pane opens on',
)
check(
  nav.includes('aria-label="Search settings"') === true &&
    nav.includes('placeholder="Search"') === true,
  'the nav carries a search box',
)
check(nav.includes(`>${APP_VERSION}</p>`), 'the nav foot shows the build version', nav.slice(-160))
// Three tabs, one shown: the other two are mounted but hidden, so their
// state (the half-typed defaults) survives a switch.
check(
  fresh.split('class="hidden"').length - 1 === 2,
  'the two inactive tabs are mounted but hidden',
)
// The SWITCH itself is a source read, the way this suite reads every handler
// a static render cannot fire: an entry must set the active section, and the
// sections must HIDE rather than unmount - an unmounted section would take the
// half-typed default strings with it and re-seed them on the way back.
const settingsSource = new TextDecoder().decode(
  readFileSync(new URL('../src/components/SettingsPanel.tsx', import.meta.url)),
)
check(
  /onClick=\{\(\) => \{[\s\S]*?setActive\(section\.id\)/.test(settingsSource),
  'a nav entry switches the pane through setActive',
)
check(
  /SETTINGS_INDEX\.filter\(/.test(settingsSource) && /includes\(needle\)/.test(settingsSource),
  'the search box filters the settings index case-insensitively',
)
check(
  /setPendingFocus\(entry\.id\)/.test(settingsSource) &&
    /document\.getElementById\(pendingFocus\)\?\.focus\(\)/.test(settingsSource),
  'picking a search result focuses the control it names',
)
check(
  /e\.key === 'Escape' && query !== ''/.test(settingsSource) &&
    /stopPropagation\(\)/.test(settingsSource),
  'Escape clears a query before it can close the window',
)
check(
  /active \? undefined : 'hidden'/.test(settingsSource),
  'and the sections hide behind a class rather than unmounting',
)

check(
  fresh.includes('>Fresh water</option>') === true &&
    fresh.includes('>Salt water</option>') === true,
  'the water dropdown offers both waters',
)
check(
  fresh.includes('value="fresh" selected') === true,
  "the dropdown shows the bag's water as the selected one",
  fresh.includes('value="fresh"') ? '' : 'no fresh option at all',
)

// The density is quoted from the solver's table, never typed: the expected
// string is assembled here the same way the page assembles it.
check(
  fresh.includes(`Fresh water, \u03c1 ${WATER_DENSITY_KG_PER_M3.fresh} kg/m\u00b3`),
  'the water line quotes the fresh density from the solver table',
)
check(
  fresh.includes('the next solve uses it') === true,
  'the water line says the NEXT solve uses it',
)
check(
  fresh.includes('Default conditions update their fields immediately') === true &&
    fresh.includes('a Compare slot re-solves at the new values') === true,
  'the page states default conditions apply live to Compare and wait for Calculate on Analyze',
)

const salt = render(bag({ water: 'salt' }))
check(
  salt.includes(`Salt water, \u03c1 ${WATER_DENSITY_KG_PER_M3.salt} kg/m\u00b3`),
  'a salt bag quotes the salt density',
)
check(
  salt.includes('Fresh water, \u03c1') === false,
  'a salt bag does not also quote the fresh density',
)
check(salt.includes('value="salt" selected') === true, 'a salt bag selects the salt option')

// --- 2. the units dropdown ---------------------------------------------------

console.log('\n=== 2. the units dropdown ===')

check(
  fresh.includes('>Metric (kg, mm)</option>') === true &&
    fresh.includes('>Imperial (lb, in)</option>') === true,
  'the units dropdown offers both systems',
)
check(fresh.includes('value="metric" selected') === true, 'a metric bag selects the metric option')
check(
  fresh.includes('Changes how the app reads out and what it may type') === true,
  'the units line says what it changes',
)
check(
  fresh.includes('It does not change a solved result') === true,
  'the units line says it does not change a solved result',
)

// --- 3. the default conditions ----------------------------------------------

console.log('\n=== 3. the default conditions ===')

const metricFields = [
  { id: 'settings-weight', label: 'Target weight', unit: 'kg', seed: '75' },
  { id: 'settings-lcg', label: 'LCG from bow', unit: '%', seed: '52' },
  { id: 'settings-kg', label: 'KG above keel', unit: 'mm', seed: '280' },
]
for (const field of metricFields) {
  check(fresh.includes(`for="${field.id}"`) === true, `${field.label}: the field has its id`)
  check(fresh.includes(`>${field.label}</label>`) === true, `${field.label}: the label reads`)
  check(fresh.includes(`id="${field.id}"`) === true, `${field.label}: the input carries the id`)
  check(
    fresh.includes(`>${field.unit}</span>`) === true,
    `${field.label}: labelled in ${field.unit}`,
  )
  check(
    fresh.includes(`id="${field.id}" type="text" inputMode="decimal" class=`) === true,
    `${field.label}: a text input, not a number spinner`,
  )
}

// The seeded strings: the frozen defaults in a metric session are the frozen
// numbers, unchanged.
for (const field of metricFields) {
  check(
    fresh.includes(`id="${field.id}" type="text" inputMode="decimal"`) === true &&
      fresh.includes(`value="${field.seed}"`) === true,
    `${field.label}: seeded from the bag as ${field.seed}`,
  )
}
check(
  fresh.includes('editing them updates Analyze and both Compare slots right away') === true &&
    fresh.includes('Analyze marks its last result out of date until you press Calculate') === true,
  'the note says default edits update both tabs live and Analyze waits for Calculate',
)

// THE IMPERIAL SESSION, SAME BAG. This is the check that matters: the stored
// 75 kg and 280 mm must be SPELLED, not re-defaulted, so an imperial session
// opens on 165.3 lb / 52 % / 11.0 in rather than on 75 "pounds". LCG is a
// ratio and keeps its percent in either system.
const imperial = render(bag({ units: 'imperial' }))
const imperialSeeds = [
  { id: 'settings-weight', unit: 'lb', seed: '165.3' },
  { id: 'settings-lcg', unit: '%', seed: '52' },
  { id: 'settings-kg', unit: 'in', seed: '11' },
]
for (const field of imperialSeeds) {
  check(
    imperial.includes(`id="${field.id}"`) === true &&
      imperial.includes(`>${field.unit}</span>`) === true,
    `imperial: ${field.id} is labelled in ${field.unit}`,
  )
  check(
    imperial.includes(`value="${field.seed}"`) === true,
    `imperial: ${field.id} seeds ${field.seed}`,
  )
}
check(
  imperial.includes('value="imperial" selected') === true,
  'imperial: the units option is selected',
)
check(
  imperial.includes('value="75"') === false && imperial.includes('value="280"') === false,
  'imperial: no metric number is left in a box',
)

// A SECOND BAG, so none of the seeds above can be `DEFAULT_SETTINGS` spelled
// by luck: 90 kg / 45 % / 200 mm in the same imperial session.
const other = render(
  bag({ units: 'imperial', defaults: { weightKg: 90, lcgPctLwl: 45, kgMm: 200 } }),
)
check(other.includes('value="198.4"') === true, 'a 90 kg bag seeds 198.4 lb', other)
check(other.includes('value="45"') === true, 'a 45 % bag seeds 45')
check(other.includes('value="7.9"') === true, 'a 200 mm bag seeds 7.9 in')

// A valid bag shows no field error: the messages come from `parseInputs`, and
// a page that shouted at the frozen defaults would be unusable.
check(
  fresh.includes('role="alert"') === false && imperial.includes('role="alert"') === false,
  'a valid bag brings up no field error',
)

// --- 4. the models folder ----------------------------------------------------

console.log('\n=== 4. the models folder ===')

check(fresh.includes('id="settings-models-path"') === true, 'the models folder has its field')
// The field has an accessible name: a `<label htmlFor>` pointing at it, exactly
// as the two dropdowns and the three default fields have. An `id` with no
// label leaves the control unnamed for anything that does not render the page's
// visual grouping - a screen reader, or the next person changing this markup.
check(
  fresh.includes('for="settings-models-path"') === true &&
    fresh.includes('>STL dialog start folder</label>') === true,
  'the models folder field has a label',
)
check(fresh.includes('value=""') === true, 'an unset folder renders an empty field')
check(
  fresh.includes('placeholder="Not set') === true,
  'an empty folder says the dialog opens where it last did',
)

const pathed = render(bag({ modelsPath: 'C:\\hulls' }))
check(pathed.includes('value="C:\\hulls"') === true, 'a set folder is shown in the field', pathed)

check(fresh.includes('>Browse</button>') === true, 'the folder has a Browse button')
// No desktop in this render - Node has no Tauri shell, so `isDesktop()` is
// false and the page must say so, with the button that cannot work disabled.
check(isDesktop() === false, 'this render is not a desktop session', String(isDesktop()))
check(fresh.includes('Desktop app only') === true, 'the page says it is desktop-only here')
check(
  fresh.includes('the browser cannot see folders') === true,
  'and says why — the browser cannot see folders',
)
check(
  fresh.includes('>Browse</button>') === true &&
    fresh.includes('<button type="button" disabled=""') === true,
  'Browse is disabled when there is no desktop',
)
check(
  // Quoted in two pieces: React escapes the apostrophe in SSR, so a single
  // literal here would have to spell the entity to match the markup.
  fresh.includes('The folder the desktop app') === true &&
    fresh.includes('STL dialog starts in') === true,
  "the folder says what it is for — the STL dialog's start folder",
)

// --- 5. what the page does NOT offer ----------------------------------------

console.log('\n=== 5. what the page does not offer ===')

check(
  fresh.includes('>Calculate</button>') === false && fresh.includes('>Calculate<') === false,
  'the page offers no Calculate control',
)
check(fresh.includes('type="submit"') === false, 'and no submit control')
// The content area's buttons are all real controls: the three nav entries are
// navigation, and the content holds Browse plus the one switch in Appearance
// — no Calculate, no Save, no second action implied by a preference.
const paneContent = fresh.replace(/^[\s\S]*?<\/nav>/, '')
const buttons = paneContent.split('<button').length - 1
const navButtons = fresh.replace(/<\/nav>[\s\S]*$/, '').split('<button').length - 1
check(
  buttons === 2 && navButtons === 3,
  'the content holds two controls — Browse and the reduce-motion switch — after three nav entries',
  `${buttons} content, ${navButtons} nav`,
)
check(fresh.includes('kayak-analyzer.settings.v1') === false, 'the page shows no storage key')

// --- 5b. the Appearance tab — a real theme and a real motion switch --------

console.log('\n=== 5b. the Appearance tab ===')

check(
  fresh.includes('>Dark</option>') === true && fresh.includes('>Black</option>') === true,
  'the theme dropdown offers both shipped themes',
)
check(
  fresh.includes('value="dark" selected') === true,
  'a default bag selects the Dark theme',
  fresh.includes('value="dark"') ? '' : 'no dark option at all',
)
const blackBag = render(bag({ theme: 'black', reduceMotion: true }))
check(
  blackBag.includes('value="black" selected') === true,
  'a black theme bag selects the Black theme',
)
check(
  fresh.includes('role="switch"') === true &&
    fresh.includes('aria-checked="false"') === true &&
    fresh.includes('aria-labelledby="settings-reduce-motion-label"') === true,
  'the reduce-motion control is a labelled switch, off by default',
)
check(blackBag.includes('aria-checked="true"') === true, 'a reduce-motion bag opens the switch on')

// --- 6. the slot panel's heel seeds ----------------------------------------

console.log('\n=== 6. the slot panel seeds its heel from the SLOT ===')

/**
 * One slot, heeled or upright. The numbers are the frozen defaults so the
 * render focuses on the seed under test; the rest of the shape is the empty
 * slot's - no mesh, no live answer.
 */
const slotState = (heelDeg: number): SlotState => ({
  mesh: null,
  inputs: { weightKg: 75, lcgPctLwl: 52, kgMm: 280, heelDeg, water: 'fresh' },
  live: null,
  liveInputs: null,
  solving: false,
  progress: null,
  error: null,
  pickSeq: 0,
})

/**
 * Render one slot panel, inside the provider that spells its fields.
 *
 * `band` is null throughout: it is derived per render by CompareView from the
 * conditions on screen (`compare.ts`'s `inputsProblem`, asserted in
 * `verify-compare-conditions.ts` section 9), and this panel's job here is the
 * unit the three FIELD STRINGS are spelled in.
 */
const renderSlot = (slot: SlotState): string =>
  renderToStaticMarkup(
    <UnitsProvider units="metric">
      <SlotPanel
        label="A"
        slot={slot}
        band={null}
        onInputs={() => {}}
        onMesh={() => {}}
        onClearMesh={() => {}}
        onClearSlot={() => {}}
      />
    </UnitsProvider>,
  )

// THE DIRECTION THAT WAS WRONG. The slot solves at 8 (the toggle was on and
// the slider moved). CompareView keys this panel on the session's units, so a
// units switch remounts it - and the remount must show the angle the SLOT is
// solving at, with the toggle open. It used to read whatever provenance the
// panel was handed (a saved run's heel), so the panel showed an angle the slot
// was not solving at, and the next field commit then EMITTED that 0 - an
// applied heel dropped by a units switch plus a keystroke. With the roster
// gone there is nothing but the slot to read, and these renders are the proof.
const heeledSlot = renderSlot(slotState(8))
check(
  heeledSlot.includes('aria-checked="true"') === true,
  'a slot heeled 8° opens the fixed-heel toggle on',
)
check(heeledSlot.includes('>+8\u00b0</output>') === true, "and reads out the SLOT's +8°")
check(
  heeledSlot.includes('id="A-heel" type="range"') === true &&
    heeledSlot.includes('value="8"') === true,
  "the slider is mounted, at the slot's angle",
)

// THE OTHER DIRECTION, the fingerprint of the same bug: an upright slot. A seed
// from anything else opened the toggle at that angle and showed it for a slot
// solving at 0. The toggle's rule is `slotConditions`': the angle is APPLIED
// only while the toggle is on, so an upright slot carries 0 and shows nothing.
const uprightSlot = renderSlot(slotState(0))
check(
  uprightSlot.includes('aria-checked="false"') === true,
  'an upright slot keeps the fixed-heel toggle off',
)
check(uprightSlot.includes('>+8\u00b0</output>') === false, 'and reads out no angle')
check(uprightSlot.includes('id="A-heel"') === false, 'and mounts no heel slider')

// The SEED itself, read off the source: the panel's two heel states are
// initialised from the slot's own angle, and from nowhere else. A static
// render cannot prove which value a `useState` initialiser read while the two
// renders above pass, so the initialiser is named here instead - the same
// source-read contract §7 uses for the dialog wiring.
const panelSource = new TextDecoder().decode(
  readFileSync(new URL('../src/components/SlotPanel.tsx', import.meta.url)),
)
check(
  /useState\(\(\) => slot\.inputs\.heelDeg\)/.test(panelSource),
  'the heel seed is the SLOT angle itself',
)
check(
  /useState\(\(\) => slot\.inputs\.heelDeg !== 0\)/.test(panelSource),
  'the toggle opens on exactly when the slot is heeled',
)

// --- 7. the settings window over the page ------------------------------------

console.log('\n=== 7. the settings window over the page ===')

// Settings is no longer a page of its own: it is a window OVER the Analyze or
// Compare tab, dismissed by clicking outside it. The dialog contract is what
// a user of assistive technology is told - a window with no name and no
// modality reads as a stray group of controls - and the mousedown placement
// is what decides whether a click on a control inside closes it. A static
// render carries the attributes; the wiring is read off the component's
// source, the way §5 of `verify-compare-display.ts` reads its call sites.
const { default: SettingsOverlay } = await import('../src/components/SettingsOverlay.js')

/** The window as `App.tsx` mounts it: open, over the page's own pane. */
const renderWindow = (settings: AppSettings, open = true): string =>
  renderToStaticMarkup(
    <UnitsProvider units={settings.units}>
      <SettingsOverlay
        settings={settings}
        // Nothing here clicks anything, so the callback is never invoked.
        onChange={() => {}}
        onClose={() => {}}
        open={open}
      />
    </UnitsProvider>,
  )

const openWindow = renderWindow(bag())

check(openWindow.includes('role="dialog"') === true, 'the window is a dialog')
check(openWindow.includes('aria-modal="true"') === true, 'and it is modal')
check(
  openWindow.includes('aria-labelledby="settings-dialog-title"') === true,
  'the dialog names its title for a screen reader',
)
check(
  openWindow.includes('id="settings-dialog-title"') === true &&
    openWindow.includes('>Settings</h2>') === true,
  "and that id is on the visible 'Settings' title",
)

// THE HEADER BUTTONS. A keyboard user must be able to leave, and the window's
// header sits BEFORE the panel's controls in the window's DOM order, not after
// them. Restore defaults comes first, right beside the × button, and both
// precede every focusable the pane owns (each carries an `id`). The frame's
// own two ids are excluded by name: `settings-dialog` is the wrapper and
// `settings-dialog-title` the heading, and neither is a Tab stop.
const FRAME_IDS = ['settings-dialog', 'settings-dialog-title']
const restoreAt = openWindow.indexOf('>Restore defaults</button>')
const closeAt = openWindow.indexOf('aria-label="Close settings"')
const paneStops = [...openWindow.matchAll(/id="(settings-[a-z-]+)"/g)]
  .map((hit) => ({ id: hit[1], at: hit.index ?? 0 }))
  .filter((stop) => FRAME_IDS.includes(stop.id) === false)
check(
  restoreAt > 0 &&
    restoreAt < closeAt &&
    restoreAt > openWindow.indexOf('id="settings-dialog-title"') &&
    paneStops.length > 0 &&
    paneStops.every((stop) => stop.at > closeAt),
  'Restore defaults sits beside the × in the header, both before the pane controls',
  `${paneStops.length} pane controls, restore at ${restoreAt}, × at ${closeAt}`,
)

// THE PANE IS THE BODY. The window is the SAME pane the page was: every group,
// the seeded defaults and the desktop-only Browse all render inside it, so
// this delivery moves the frame and changes nothing the page claims.
for (const title of ['General', 'Appearance', 'Files']) {
  check(openWindow.includes(`>${title}</h3>`), `the window shows the ${title} tab`)
}
check(
  openWindow.includes('id="settings-weight" type="text" inputMode="decimal"') === true &&
    openWindow.includes('value="75"') === true,
  "the window's fields seed exactly as the page's did",
)
// Not a usable Browse: this render is not the desktop shell, so `isDesktop()`
// is false and the pane ships the button DISABLED. That is the pane's own
// browser behaviour, unchanged here - and the reason the window's Tab stop
// list must skip disabled controls (asserted on the source below).
check(
  openWindow.includes('>Browse</button>') === true,
  'the window keeps its one Browse button',
  openWindow.includes('Browse</button disabled') ? 'rendered disabled outside the shell' : '',
)

// THE BACKDROP. A dimmed page behind the window, and a window centered over
// it - without the centering the window would sit against an edge and stop
// reading as a window over the page.
//
// The scrim colour is asserted as `page` and asserted NOT to be `ink`, because
// `ink` is this dark theme's near-white TEXT tone (#e8edf1): an `bg-ink` scrim
// paints a milky veil and the page behind the window looks LIGHTER. That is
// the bug this clause pins shut - a dim needs the palette's dark tone, and the
// darkest one at 85% rather than a thinner `rail/70` veil the stage showed
// through.
check(
  openWindow.includes('aria-hidden="true"') === true &&
    openWindow.includes('bg-page/85') === true &&
    openWindow.includes('bg-ink') === false,
  'the window dims the page behind it',
)
check(
  openWindow.includes('fixed inset-0 z-40 flex items-center justify-center') === true,
  'the window is centered over the page',
)
// A FIXED HEIGHT, not one that follows the content: the window is the same
// size on every tab (560 px tall, capped by the viewport), and the content
// column scrolls inside it. `h-[…]` is the proof; a bare `max-h-` would let a
// short tab shrink the window back into a strip.
check(
  openWindow.includes('h-[min(560px,85vh)]') === true &&
    openWindow.includes('max-h-') === false &&
    openWindow.includes('w-[min(780px,94vw)]') === true,
  'the window is a fixed-height, fixed-max-width pane that never outgrows the viewport',
)

// MOUNTED ONCE, HIDDEN WHEN CLOSED. The three default-condition fields hold
// their raw strings in this component's state: a conditional render would
// throw away a half-typed weight every time the window closed, and re-seed it
// from the bag on the way back in - which reads as the settings reverting.
//
// The `hidden` proof looks for the standalone ' hidden' class, NOT any
// `class="...hidden..."`: the window's own node carries `overflow-hidden`, and
// a pattern that matches that would pass a window that was never hidden at all.
const closedWindow = renderWindow(bag(), false)
check(
  closedWindow.includes('id="settings-weight"') === true &&
    closedWindow.includes('value="75"') === true,
  'a closed window keeps its fields mounted',
)
check(closedWindow.includes(' hidden') === true, 'and the closed window is hidden')
// The `hidden` class must be on the WRAPPER, not on one of the pane's three
// inactive sections - which carry it too, since they stay mounted. So the
// claim is read off the wrapper's own tag rather than from anywhere in the
// document.
const firstTag = (html: string): string => html.slice(0, html.indexOf('>'))
check(
  firstTag(openWindow).includes(' hidden') === false,
  'while the open window carries no hidden class on its wrapper',
  firstTag(openWindow),
)
check(
  firstTag(closedWindow).includes(' hidden') === true,
  'and the closed one hides that wrapper',
  firstTag(closedWindow),
)
check(
  closedWindow.includes('id="settings-weight"') === true &&
    closedWindow.indexOf(' hidden') < closedWindow.indexOf('id="settings-weight"'),
  'the hidden class sits on the outer node, over the whole window',
)

// THE WIRING. A static render cannot show which node a handler is on, so the
// rules the window is built on are read off its source: `App.tsx` is read the
// same way for the focus return, which lives there rather than in the frame.
const overlaySource = new TextDecoder().decode(
  readFileSync(new URL('../src/components/SettingsOverlay.tsx', import.meta.url)),
)
const appSource = new TextDecoder().decode(readFileSync(new URL('../src/App.tsx', import.meta.url)))
const compareSource = new TextDecoder().decode(
  readFileSync(new URL('../src/components/CompareView.tsx', import.meta.url)),
)

// THE LIVE DEFAULT-CONDITION PUSH. Editing a default in Settings must update
// the Analyze form and both Compare slots without a reload. Both effects key
// on the defaults object's identity (a fresh object only arrives from a
// Settings edit) and push the three new numbers through; the Compare effect
// also bumps `pickSeq` so the panel's raw strings re-seed instead of keeping
// the old text.
check(
  /const lastDefaults = useRef\(settings\.defaults\)/.test(appSource) &&
    /seedInputFields\(settings\.defaults, settings\.units\)/.test(appSource),
  'editing default conditions pushes them live into the Analyze form',
)
check(
  /const lastDefaults = useRef\(defaults\)/.test(compareSource) &&
    /weightKg: defaults\.weightKg/.test(compareSource) &&
    /lcgPctLwl: defaults\.lcgPctLwl/.test(compareSource) &&
    /kgMm: defaults\.kgMm/.test(compareSource) &&
    /pickSeq: slot\.pickSeq \+ 1/.test(compareSource),
  'editing default conditions pushes them live into both Compare slots and re-seeds their fields',
)

// WHICH NODE DISMISSES. The mousedown sits on the OUTER WRAPPER, not on the
// backdrop div - the wrapper is what a click on the dimmed page and a click on
// the window's own padding both land on. The proof is source ORDER: the handler
// must appear before the backdrop node it is named after, and the backdrop
// node must not carry one of its own.
check(
  /onMouseDown=\{dismiss\}/.test(overlaySource) && /outsideClickWantsClose\(/.test(overlaySource),
  'the wrapper dismisses through the seam, not the backdrop div',
  'onMouseDown={dismiss} + outsideClickWantsClose in the frame',
)
// ...and the backdrop div itself carries no handler of its own: the wrapper's
// mousedown is what catches a click on the dimmed page.
const backdropLine =
  overlaySource.split('\n').find((line) => line.includes('bg-page/')) ?? 'no backdrop line'
check(
  overlaySource.indexOf('onMouseDown={dismiss}') < overlaySource.indexOf('bg-page/') &&
    backdropLine.includes('onMouseDown') === false,
  'the handler sits above the backdrop, which carries none',
  backdropLine.trim(),
)
check(
  /onMouseDown=\{[^}]*stopPropagation\(\)/.test(overlaySource),
  'the window node stops a click inside from reaching the backdrop',
)
check(
  /keyDismisses\(e\.key\)/.test(overlaySource) && /nextTabTarget\(/.test(overlaySource),
  'the window traps Tab and closes on Escape through the same seam',
)

// THE × BUTTON. The frame's own way out without the keyboard trap: it must
// call the same `onClose` the outside click and Escape call.
check(
  /aria-label="Close settings"[\s\S]{0,200}?onClick=\{onClose\}/.test(overlaySource),
  'the × button closes through onClose',
)

// RESTORE DEFAULTS. The header button writes the frozen default bag through
// the same `onChange` every field uses, and bumps the restore counter so the
// pane re-seeds its raw default-condition strings (a half-typed invalid value
// never lifted, so the bag alone would not change).
check(
  /onClick=\{restoreDefaults\}/.test(overlaySource) &&
    /onChange\(DEFAULT_SETTINGS\)/.test(overlaySource) &&
    /setRestoreCount\(\(count\) => count \+ 1\)/.test(overlaySource),
  'Restore defaults patches the frozen defaults through onChange and signals the pane',
)
check(
  /setNumeric\(seedInputFields\(DEFAULT_SETTINGS\.defaults, units\)\)/.test(settingsSource) &&
    /if \(restored\)/.test(settingsSource),
  'the pane re-seeds its raw fields when the restore signal fires',
)
check(
  /onClick=\{restoreDefaults\}/.test(overlaySource) &&
    openWindow.includes('>Restore defaults</button>') === true &&
    /<button\s+type="button"\s+onClick=\{restoreDefaults\}/.test(overlaySource),
  'Restore defaults is a plain button, not a submit',
)
check(
  /<button\s+type="button"\s+onClick=\{restoreDefaults\}[\s\S]*?<svg[^>]*aria-hidden="true"[\s\S]*?M3 12a9 9 0 1 0 9-9[\s\S]*?Restore defaults/.test(
    overlaySource,
  ),
  'Restore defaults carries the circular-arrow icon beside its label',
)

check(
  overlaySource.includes('document.addEventListener') === false &&
    overlaySource.includes('window.addEventListener') === false,
  'no document-level listener is registered - nothing can outlive the overlay',
)
// A conditional CLASS expression is legitimate (that is how the wrapper
// hides); what must never exist is a conditional SUBTREE - `{open && <` or
// `{open ? <`. The render above proves it at runtime: the closed window still
// carries the whole dialog.
check(
  /\{open && \(?<\/?[A-Za-z]/.test(overlaySource) === false &&
    /\{open \?\s*</.test(overlaySource) === false &&
    closedWindow.includes('role="dialog"') === true &&
    closedWindow.includes('aria-label="Close settings"') === true,
  'the window is never conditionally unmounted - the class toggles, the nodes stay',
)
check(
  /if \(!open\) return/.test(overlaySource) &&
    /\[open\]/.test(overlaySource) &&
    /ref=\{closeRef\}/.test(overlaySource) &&
    /closeRef\.current\?\.focus\(\)/.test(overlaySource),
  'opening focuses the × button, never the adjacent Restore defaults button',
)

// THE TAB TRAP'S STOP LIST. A disabled control cannot take focus, so trapping
// on one dead-ends the wrap: `focus()` on the pane's Browse button (disabled
// outside the desktop shell) is a no-op, and every further Tab would repeat
// the same dead move - the wrap at both ends would never happen in a browser
// build. The selector must therefore exclude disabled controls outright.
// The selector is a single quoted string, so it is read from `const FOCUSABLE`
// to the first quote after it - across the line break the formatter puts
// between the `=` and the selector.
const afterFocusable = overlaySource.slice(overlaySource.indexOf('const FOCUSABLE'))
const openQuote = afterFocusable.indexOf("'")
const closeQuote = afterFocusable.indexOf("'", openQuote + 1)
const focusableDecl = afterFocusable.slice(0, closeQuote + 1)
check(
  /^const FOCUSABLE =\s*'[^']*button:not\(\[disabled\]\)[^']*input:not\(\[disabled\]\)/.test(
    focusableDecl,
  ),
  "the trap's stop list skips controls that cannot take focus",
  focusableDecl.replace(/\s+/g, ' '),
)
// ...AND THE HIDDEN ONES. The pane mounts all four sections and hides the
// three inactive ones, so the selector above still matches their controls.
// `focus()` on a `display:none` node is a no-op, so an unfiltered stop list
// dead-ends the Tab exactly as a disabled control does. The trap must filter
// to nodes that actually have client rects.
const trapBlock = overlaySource.slice(overlaySource.indexOf("if (e.key !== 'Tab') return"))
check(
  /getClientRects\(\)\.length > 0/.test(trapBlock),
  "and skips the hidden sections' controls, which the selector still matches",
)

// FOCUS COMES BACK. `App.tsx` captures what opened the window and restores it
// through the seam's rule, so the body that an engine leaves in `activeElement`
// is never mistaken for a restored focus. Both halves are read: the OPEN site
// captures and falls back to the gear by id, the CLOSE site restores through
// the rule rather than calling `focus()` on whatever was stored.
const openSettingsBlock = appSource.slice(
  appSource.indexOf('const openSettings'),
  appSource.indexOf('const closeSettings'),
)
const closeSettingsBlock = appSource.slice(appSource.indexOf('const closeSettings'))
check(
  /document\.activeElement/.test(openSettingsBlock) &&
    /focusReturnIsUsable\(/.test(openSettingsBlock) &&
    /getElementById\(SETTINGS_GEAR_ID\)/.test(openSettingsBlock),
  'the open site captures what was focused, and falls back to the gear by id',
)
check(
  /focusReturnIsUsable\(back, document\)/.test(closeSettingsBlock) &&
    /back\.focus\(\)/.test(closeSettingsBlock) &&
    /getElementById\(SETTINGS_GEAR_ID\)/.test(closeSettingsBlock),
  'closing restores focus to what opened the window, through the seam rule',
)
check(
  /import \{[^}]*focusReturnIsUsable[^}]*\} from '\.\/lib\/settings-overlay'/.test(appSource),
  'App.tsx imports that rule from the seam rather than re-declaring it',
)

console.log(
  fails === 0
    ? `\nALL ${checks} SETTINGS PAGE CHECKS PASS`
    : `\n${fails} OF ${checks} CHECK(S) FAILED`,
)
process.exit(fails === 0 ? 0 : 1)
