# Settings Tab — Redesign Report

**Date:** 2026-12-07
**Status:** (as written 2026-12-07) report only — research and design. Nothing built, no
code touched, awaiting Richard's approval. **Superseded 2026-12-08:** the frame is built
and shipped (the settings tab became a dialog window — third amendment below), so this
report's own pending work is now the seven CONTENT fixes in §3, still awaiting its calls
in §7.
**Subject:** the third rail destination, `src/components/SettingsPanel.tsx`. Richard's
verdict: "works but not good."

**Amended 2026-12-07 after the MiniMax M3.1-Flash review** (verdict: FIX, 16 findings).
All sixteen were re-verified against the source files before being folded in; §8 records
the disposition of each. Nothing was rebutted. The report's conclusions are unchanged —
the audit's seven fixes stand, with their line references, citations and claims about
existing behaviour corrected where they were wrong.

**Amended again 2026-12-08 after a second MiniMax M3.1-Flash review, this time of the
AMENDED report** (verdict: FIX, 22 findings: 8 MAJOR, 11 MINOR, 3 NIT). Every finding was
re-verified against the source files, the cited URLs and the existing suite on this lane
before being folded in; §8b records the disposition of each. One finding was partially
rebutted (M6's "drops a word" sub-claim — the fragment is spelled correctly in §2 D); the
rest are accepted. The conclusions are unchanged: the seven fixes stand. What this round
corrected was the report's accuracy about ITSELF — two internal contradictions (M1, m3),
two claims about current code that were wrong (m1, m8), four overstatements of sources
(M3, M4, M9, n1), three about the test suite (M7, m10, m11), one missing audit defect
(m7), and one plan-shape error (M5).

**Amended again 2026-12-08 after the settings PAGE became a WINDOW** (plan:
`docs/superpowers/plans/2026-12-08-settings-overlay.md`, executed on this lane, reviewed
and shipped). Richard's call: Settings is no longer a rail destination — it is a centered
560-px dialog on a dimmed backdrop over whichever tab is on screen, dismissed by an
outside click, Escape or its own × button. The frame shipped alone: `SettingsPanel.tsx` is
mounted as the window's body **unchanged in content, copy and controls** (the only
edit since is its file-header comment, which now names it the pane; the follow-up
fixes below touch comments and class names, never a control), and the audit and the
seven fixes stand. Only three things in this report are re-spelled by the frame, and
the next delivery must read them as spelled here rather than as written above:

- **§3 B's page title became the window's HEADER, not its only copy.** The frame
  adds `<h2 id="settings-dialog-title">Settings</h2>` with `aria-labelledby`
  on the `role="dialog"` node, so the name a screen reader announces when the
  window opens is now fixed. No `<h1>` appears on the page behind it: the window
  is a modal over a page whose own title belongs to Analyze or Compare, and an
  `<h1>` inside a modal would compete with it. §6's "group titles render as `h2`
  and the page title as `h1`" therefore becomes **group titles `h2`, window title
  `h2` labelled by the dialog's `aria-labelledby`** — one
  heading level per card is unchanged, the top level moves from the page to the dialog.
  The pane's own `<p>Settings</p>` first line is NOT removed by this delivery: the frame
  ships with the word appearing twice, and dropping the pane's copy is a CONTENT change
  that belongs to the delivery which owns the pane's copy (§3's seven fixes), not here.
  Removing it is therefore recorded there as an additional item.
- **§2 B's "one flat, grouped page" conclusion survives unchanged.** It is a conclusion
  about the CONTENT — seven controls in four groups, no sidebar, no subscreen, no search
  — and every word of it still holds inside a centered window whose only new commitments
  are the header, the backdrop and the dismiss rules. The 15+ threshold for a sidebar is
  about the setting count, which the frame does not touch.
- **§6's browser-check bullet gains the overlay's own round trip.** Alongside the Saved
  line's transition, the segmented controls, the Restore round trip and the desktop-only
  row, the browser check must also drive the WINDOW: an outside click closes it, Escape
  closes it, the × closes it, focus enters it on open and returns to the gear on close,
  and Tab cycles inside it rather than walking into the page behind the backdrop.
  THREE of the five are pure rules in `src/lib/settings-overlay.ts` - the outside click,
  Escape and the Tab wrap - pinned without a browser by
  `tests/verify-settings-overlay.ts`. The other two are WIRING: focus entering the window
  is the frame's `useEffect`, and the return to the gear is `App.tsx`'s close path, now
  guarded by the seam's fourth rule `focusReturnIsUsable`. Both are asserted on the
  component's and the caller's SOURCE by §7 of `tests/verify-settings-panel.tsx` - a
  static render and a source read, not a browser event. That is why this list keeps its
  entry: what no suite can see here is the real keypress, click and focus move.
- **§7 item 5 (the browser models row) is unchanged.** The overlay is not a browser/desktop
  distinction and changes nothing about how a browser build should treat that row.

§5's phasing is untouched: the frame and the seven fixes were deliberately separate
deliveries, and the five §7 calls still gate A–G exactly as before. Every `:NNN` line
reference in §1–§4 and §8 still resolves: the only `SettingsPanel.tsx` edit after the
frame shipped was its header comment, which adds no code lines between the controls and
the cited line numbers.

---

## 0. The short answer

**The page's information architecture is already right, and the research agrees with it.**
Four settings groups on one scrolling page, no Save button, no left sidebar, no search box —
Material's settings pattern puts a subscreen/sidebar at 15+ settings; this app has seven
controls in four groups. That skeleton does not move.

What is wrong is that the page is **silent and anonymous**:

1. It never says a change was saved (there is no feedback anywhere on the page).
2. It never says what "default" is, or that you have left it, and it offers no way back.
3. It asks two two-option questions (Water, Units) through dropdowns.
4. Its own structure is invisible: group headings are 11-px `<p>` elements, two of the four
   cards repeat their own title as the row label, and the page title is a paragraph.

None of that is a redesign. It is **seven specific fixes**, all inside the existing
component, with no new dependencies, no new tabs, no server.

---

## 1. What is wrong today — the audit

Every item below is a fact about the current file, with its location. Nothing here is a
taste judgement unless it says **design call**.

### A. Nothing on the page confirms that a change persisted

`SettingsPanel.tsx` writes through on every control (`onChange` → the bag in `App.tsx` →
`store.write`). The page never mentions this. The word "saved" does not appear on it. A user
who switches Fresh → Salt sees a dropdown change and nothing else.

- NN/g, *Don't Prioritize Efficiency Over Expectations: The Case of Autosave* (2015) uses
  **this exact pattern as its cautionary example**: a settings form with no Save button,
  where "most users are not this savvy" and "must now spend time looking around the page
  for the omitted *Save* button". Its prescription, verbatim: "visual feedback must be
  on the page to communicate to the user that the new settings have been saved as they are
  being selected", and its suggested mockup "display[s] the word *Saved* beside each field
  as it is changed". <https://www.nngroup.com/articles/efficiency-vs-expectations/>
- WCAG 2.2 **4.1.3 Status Messages (Level AA)**: "status messages can be
  programmatically determined through role or properties such that they can be presented to
  the user by assistive technologies without receiving focus." A persistence indicator is a
  status message; today there is none to announce.
  <https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html>

**This is the single biggest defect and the reason the page "works but isn't good":** it
functions and says nothing. The store already has a failure surface (the "Settings were not
written to disk" banner, `App.tsx`), so the failure half of the message exists and the
success half does not.

### B. The defaults are invisible and there is no way back to them

The shipped defaults — fresh water, metric, **75 kg / 52 % / 280 mm**, and no models
path — are shown as field values (in an imperial session, spelled 165.3 lb / 11 in),
but nothing on the page labels them as the defaults,
nothing marks a field that differs from them, and no control restores them. The exported
home for those numbers is `DEFAULT_SETTINGS` in `src/lib/settings.ts:63-68`. Note the
distinction the marker in §3 F depends on: `AppSettings.defaults` is a field of the
*user's own* bag (`settings.ts:49`, seeded from `DEFAULT_SETTINGS.defaults` at
:129-131), so "did I change it?" is the bag measured against `DEFAULT_SETTINGS` — never
against itself. Two of the three numbers also sit as *private* per-field fallbacks
inside `seedInputFields` — 75 (`src/lib/inputs.ts:219`) and 52 (`:227`) — while the third
reads the **exported** `DEFAULT_KG_MM` (`:228-229`; its home `src/lib/hydrostatics.ts:370`
is the very constant `settings.ts:66` uses), so 280 has exactly one home. The page reads
the exported one and the report does not ask it to reach into that function.

- VS Code, the reference implementation the research returned for exactly this: "VS Code
  applies changes to settings directly as you change them. You can identify settings that
  you modified by **the colored bar on the left of the setting**", a `@modified` filter that
  "shows up… if its value differs from the default value", and a per-setting **Reset
  Setting** action on the gear menu ("You can always reset a setting to the default value
  by hovering over a setting to show the gear icon").
  <https://code.visualstudio.com/docs/configure/settings>
- Material's settings pattern asks you to "**Choose polite defaults**" — a default should
  "represent the selection most users would choose" and "be neutral and pose little risk".
  A default the user cannot see, recognise or restore is not doing that job.
  <https://m1.material.io/patterns/settings.html>

### C. Two two-option questions are asked through dropdowns

Water is a `<select>` with two options (`SettingsPanel.tsx:216-229`); Units is a `<select>`
with two options (`:239-249`). Two options, two clicks, one of which is spent opening a
list that hides the alternative.

**Design call — explicitly unsourced.** I could not source a primary guideline for this
(see §4). The rationale is mechanical, not aesthetic: for a binary choice the visible
alternatives *are* the instruction, and the current spelling (a closed dropdown labelled
"Units") shows neither the other option nor the current state without a click. If Richard
prefers the dropdowns, keeping them costs nothing structurally — the fixes in D–H are
orthogonal to this one.

### D. The notes describe instead of showing status

Material's settings pattern is blunt about this, with a matched pair:

- **Do:** `Sleep` / "After 10 minutes of inactivity" (the secondary text *is the current
  status*).
- **Don't:** `Screen timeout` / "Adjust the delay before the screen automatically turns off"
  (describes the setting).

Our page's **Units** note is the "Don't" shape — it explains what the feature means and
never states the current value (`:237`). The **Water** note is already half right: it
leads with the current state ("Fresh water, ρ 1000 kg/m³") and then explains the
consequence ("the next solve uses it, so a heavier hull floats slightly higher in salt",
`:207-214`). So the fix differs per card: Water keeps its status-first note; Units needs
the status line the Water card already has. Material's own rule for non-switch settings:
"secondary text should only show the current status of a setting."
<https://m1.material.io/patterns/settings.html>

The honest fix is both: keep the one-line explanation where it teaches something (Linear's
argument, §2 D), and add a **status line** that states the current value — "Salt water —
ρ 1025 kg/m³" rather than a note *about* salt water.

### E. The page has no headings, and two cards repeat their own title

- The page title "Settings" is a `<p>` (`:197`), not an `h1`.
- Every group title is a `<p className="mb-3 text-[11px] …">` (`:47`) — the group heading is
  the smallest, faintest text on the page, and it is not a heading.
- The Water card's group title is "Water" and its row label is "Water" (`:203`, `:206`);
  same duplication for Units (`:233`, `:236`). Material's label rules: labels "should avoid
  … **repeating words from the section title**".
- WCAG 2.2 **1.3.1 Info and Relationships (Level A)**: "Information, structure, and
  relationships conveyed through presentation can be programmatically determined or are
  available in text." The quick reference lists **H42 "Using h1-h6 to identify headings"**
  among the sufficient techniques for it. A screen-reader user navigating this page by
  headings finds nothing; navigating by form controls works, because every INPUT and
  SELECT does have a `<label for>` (`:67`, `:94`) — that half is already right. The Browse
  BUTTON carries no `<label>`; its accessible name is its own text, which is the correct
  spelling for a button and is what §6 asserts per element kind.
  <https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html>

### F. The browser build accepts a setting that cannot have any effect

In a browser tab, `isDesktop()` is false: Browse is disabled with a `title` and the group
carries an explanatory note (`:306-322`) — but the path `<input>` itself stays enabled and
still writes `modelsPath` into the bag on every keystroke. Nothing reads it in a tab.
A control that accepts input and does nothing with it is worse than a disabled one: it is
the failure this app already refuses elsewhere (a cancelled dialog is "not a new setting",
`:187-189`). **Design call:** disable the whole row in a browser, with the reason in text,
not only in a `title`.

### G. Nothing marks a non-default or modified value

Direct consequence of B: with no "edited" marker and no defaults shown, the page gives the
user no way to answer "did I change something?", which is the question they opened it to
answer. VS Code's coloured bar / `(edited)` marker is the reference (§1 B). **Design call**
on the exact treatment; the need is sourced.

### H. What the page already gets right (do not touch)

Stated so the redesign does not undo it:

- **No Save button, write-through** — settled by Richard on 2026-12-03 and re-endorsed by
  NN/g's finding (apply-live is legitimate *if* it gives feedback). The fix for A is
  feedback, not a Save button.
- **Order: Water → Units → Default conditions → Models folder** — already
  most-used-first, desktop-only last. Material: "Show the most important or frequently used
  settings upfront"; VS Code puts a "Commonly Used" group first.
- **The honest copy.** "Nothing here re-solves anything by itself — a change is taken up by
  the next solve" (`:198-201`) and "editing them does not change the conditions now on
  screen" (`:281-283`) are exactly the two things a user would otherwise be confused by.
  Linear's whole argument is that a settings page is the right place to say them (§2 D).
- **The shared input gate.** The three fields are judged by `parseInputs`'s own errors,
  spelled in the session's unit, with `aria-invalid` / `aria-describedby` / `role="alert"`
  (`:110-119`). WCAG **3.3.1 Error Identification (A)** and **3.3.3 Error Suggestion (AA)**
  are already satisfied for these fields — "the item that is in error is identified and the
  error is described to the user in text" and the suggestions (the range clauses) are given.
  Do not regress this while adding range hints.
- **Focus rings** (`focus-within:ring-2` on fields, `focus:ring-2` on selects/buttons) —
  WCAG **2.4.7 Focus Visible (AA)** is already met, and the DOM order matches the visual
  order (**2.4.3 Focus Order (A)**).
- **Units are display-only and re-spell the fields** (`respellInputFields`,
  `SettingsPanel.tsx:150-156`) — a units switch moves no stored number, which is the
  behaviour §3 E asks for.

### I. The desktop build rewrites the whole settings bag on every keystroke

The models-path `<input>` owns its string state and writes the WHOLE bag on every change:
`onChange` fires per keystroke (`SettingsPanel.tsx:297-299`), `App.tsx` writes the entire
bag through on each one (`:173-176`), and on the desktop build every one of those writes
is an `await invoke('write_settings', ...)` (`host.ts:258-259`). A 40-character path is
forty whole-file writes to disk — and §3 A's status line would flip `Saving…` →
`All changes saved` forty times while the user types, which is exactly the flicker the
status line is supposed to make trustworthy. **Fix (beside G, same card):** the path field
keeps its local string state and commits on blur or Enter, not on every keystroke. In a
browser tab the field is disabled anyway (§3 G), so this is the desktop leg only, and the
commit-on-blur behaviour is where §3 A's write-follows-settlement rule is exercised
without a per-keystroke storm.

---

## 2. The research findings that survive verification

Research was delegated to a free lane as one batched brief, then **every claim was
spot-checked against its cited URL**. Four sources verified with the exact text quoted
above; five claims and seven citations were dropped (§4). The surviving set:

**A. Instant apply is allowed, but only with feedback.** — NN/g, *The Case of Autosave*
(Aurora Harley, 2015). A form with no Save button takes users "out of autopilot mode";
"most users assume nothing is really changed until a *Save* or *Apply* button is pressed";
"visual feedback must be displayed for every process a system undertakes"; the mockup's
answer is the word *Saved* beside each field. Applies directly: our page is the article's
example, minus the article's fix. <https://www.nngroup.com/articles/efficiency-vs-expectations/>

**B. Few settings → one flat, grouped page.** — Material's Settings pattern: all settings
reached via the "Settings" label (no synonyms); "a user should be able to quickly see the
most important or frequently used settings and their values"; "Show the most important or
frequently used settings upfront"; "Use divider lines to group together several related
settings. **Avoid using dividers between each individual setting**"; section titles
"should be specific, avoiding ambiguous names"; and the numbered threshold — "**15+
settings:** Related settings are best grouped under a subscreen." Confirms the current IA;
the 15+ threshold is what rules out a sidebar. The search-box exclusion is **this
report's inference** from the app having seven controls — Material's page says nothing
either way about search. <https://m1.material.io/patterns/settings.html>

**C. Show status, not description; label hygiene.** — same source: secondary text "should
only show the current status of a setting"; labels "should avoid repeating words from the
section title", avoid generic verbs (Set/Change/Edit/Select/Choose) and impersonal labels
("Notifications", not "Notify me"). Writing guidelines: "Be direct and understandable" and
"Indicate status with specific details placed within the appropriate context."

**D. A settings page is where the app teaches.** — Linear, *Settings are not a design
failure* (Adrien Griveau, 2022): "Users love settings"; the article's picture is a user
setting up a new computer — "What do you do when you set up your new computer?" — who
makes those rearrangements "to create a more comfortable environment. To feel more at
home" (the 2026-12-07 fold attributed this fragment to the phone anecdote that opens the
article; a verbatim fetch on 2026-12-08 placed it in the new-computer passage, and §2 D
now follows the fetch), and it separates settings "a product needs to get right by
default" from "preferences that designers deliberately shouldn't have a strong opinion
on"; the redesign was approached "like an onboarding experience" with a settings
"homepage" and "tutorials and tooltips" so "users can learn more about the product and its
features by simply navigating the settings."
Justifies the per-group one-liners — including the two this page already has, which are
the model for the rest. <https://linear.app/now/settings-are-not-a-design-failure>

**E. Reference implementation: VS Code.** — applies changes directly; coloured left bar
marks a modified setting; `@modified` filter; per-setting Reset Setting on the gear; a
"Commonly Used" group first; advanced settings hidden by default and reachable through
`@tag:advanced` ("By default, advanced settings are hidden from search results unless you
use the `@tag:advanced` filter"). <https://code.visualstudio.com/docs/configure/settings>

**F. Progressive disclosure for anything advanced, later.** — NN/g, *Progressive
Disclosure* (Jakob Nielsen, 2006): "By hiding the advanced settings, progressive disclosure
helps novice users avoid mistakes"; the two requirements are the right split and that "it
must be **obvious** how users progress", with the disclosure labelled for "strong
information scent". Relevant only if the solver constants ever ship as settings — which is
a settled non-goal today, so nothing is disclosed now.
<https://www.nngroup.com/articles/progressive-disclosure/>

**G. WCAG 2.2 criteria this page actually answers to** (each verified against the How to
Meet WCAG quick reference):

| Criterion | Level | What it means here |
| --- | --- | --- |
| 1.3.1 Info and Relationships | A | group titles must be real headings (fix E); labels already associate correctly |
| 2.4.3 Focus Order | A | already met — keep DOM order = visual order |
| 2.4.7 Focus Visible | AA | already met — keep the rings |
| 3.3.1 Error Identification | A | already met — "the item that is in error is identified and the error is described in text" |
| 3.3.2 Labels or Instructions | A | met; the range hints in §3 C serve its substance — G89's Example 1 puts the expected data format in the label. G89 is a "sufficient" technique only *when used with G131*, is never designated "preferred", and no technique here is *required*; the need for the hint is the report's, the citation is G89's example, not a status |
| 3.3.3 Error Suggestion | AA | already met via `rangeClauses` |
| 3.3.4 Error Prevention (Legal, Financial, Data) | AA | cited in §3 F — why the Restore-defaults button needs no confirmation modal |
| 4.1.3 Status Messages | AA | satisfied *vacuously* today — the page renders no status message at all, so there is nothing failing to be programmatically determinable. Fix A ADDS one, and THAT is the criterion's real use here: the added line must be `role="status"` (§1 A, §3 A) |

<https://www.w3.org/WAI/WCAG22/quickref/>

---

## 3. What "right" looks like for this app

Seven fixes, in one component, no new dependencies, no new module unless a pure helper earns
its place. Ordered by how much of the "not good" they remove.

### A. Say "Saved" (the whole complaint, in one line)

A page-level status line in the page header region, beside the "Settings" title:
`All changes saved` at rest. **Design call on the placement.** NN/g's own two options are
the word *Saved* beside each field (its mockup's answer) or a standard Save button; one
page-level line is a third form chosen here because three cards each carrying their own
chip is noise for three fields. The Save-button branch is excluded by the 2026-12-03
decision (§1 H); the *need* for feedback is sourced, this shape is not. Either way the
line is a status message (`role="status"`), announced without stealing focus — WCAG 4.1.3,
whose bite falls on the line fix A adds (§2 G).

**The line must follow the write, not the click.** The write is **asynchronous**:
`App.tsx` drops the store's promise today (`void store.write(SETTINGS_STORAGE_KEY, ...)`,
:175), `SettingsStore.write` returns a `Promise<void>` (`src/lib/host.ts:131`), the
writes are serialised through an async chain (`host.ts:190-201`, whose `settled` returns
the rejecting promise), and the desktop leg is an `await invoke('write_settings', ...)`
(`host.ts:258-259`). So the honest line is **four-state** — `Saving…` until the write
settles, then `All changes saved` on success or `Not saved` on rejection — and the
plumbing is the few lines that stop voiding the promise: `App.tsx` holds it and flips the
state on settle. The failure half already exists and is wired to the same store: the
"Settings were not written to disk" banner (App.tsx:705), fed by the store's `onFailure`.
The page-level `Not saved` states the same verdict in place — in the session's unit,
next to the control that caused it — rather than only in an app-level banner a user may
never see. Claiming "saved" at click time, or printing `Saved` for a moment regardless of
the outcome, would repeat the exact false confidence §1 A complains about.

### B. Make the structure visible

- `<h1>Settings</h1>` as the page title; `<h2>` per card. One heading level per card, real
  elements. (WCAG 1.3.1; costs four lines.)
- Delete the duplicated **visible** row labels, and keep every control's accessible name.
  "Water" once, not "Water" over a dropdown also labelled "Water" (Material's "avoid
  repeating words from the section title") — but an `<h2>` is **not** a label, so the
  association moves rather than disappears: each select takes `aria-labelledby` pointing
  at its card heading (or a visually-hidden `<label for>`). Deleting the label outright
  would leave both selects with no accessible name — WCAG 4.1.2, and a regression
  against the 3.3.2 this report claims is already met (§1 E).
- The group title stops being the smallest text on the page; the notes stay small.

### C. Show the band, and show what "default" means

Under the three condition fields, the three range clauses — the strings `rangeClauses` in
`src/lib/inputs.ts:308-324` already spells, in the session's unit, in the same words the
error uses ("Target weight must be 20–200 kg.", "LCG must be 0–100 %.",
"KG must be above 0 mm and at most 1000 mm."). The card **renders the clauses**; it does
not re-type the bands, so there is one source and no new constant. The need is WCAG
3.3.2's substance: the clauses teach the expected data format, which is what G89's
Example 1 encodes by putting the format in the label. Here they are rendered UNDER the
field — the placement `aria-describedby` reaches — because G184 is "instructions at the
beginning of a form or set of fields" and was correctly dropped for this use (§8 R9). It
does not touch the error path that already satisfies 3.3.1/3.3.3.

Alongside it: a `Default: …` line in the card, so the user can see both what they have
and what the app ships. It is spelled in the SESSION'S UNIT through `units.ts`
(`massKgTo` / `lengthMmTo`) — a hard-coded `Default: 75 kg · 52 % · 280 mm` would be a
false statement in an imperial session, where the fields themselves read 165.3 lb /
52 % / 11 in (§1 B). The card reads the exported home —
`DEFAULT_SETTINGS.defaults` in `src/lib/settings.ts:63-68` — rather than re-declaring the
numbers.

### D. State the current value, then keep the explanation

The Units card gets the status line the Water card already has. Water's note already
opens with the current state ("Fresh water, ρ 1000 kg/m³", `:207-212`) — keep it as it
is. The Units note is pure description (`:237`), so it gains the same shape: "Metric
(kg, mm · litres)" first, the explanation trimmed to what actually teaches (the "changes
no solved result" promise) underneath. That is Material's Do on both cards, and it makes
the current value visible next to its own control rather than only inside a sentence
about the feature.

### E. Two-option questions, two visible answers

Replace the two `<select>`s with segmented controls (two labelled buttons, one selected,
`role="group"` + `aria-pressed`, the existing `Switch.tsx` neighbourhood as the style
reference). **Design call — unsourced** (§1 C). The units switch keeps the existing
re-spelling behaviour untouched: only the control changes, not `respellInputFields`.

### F. Mark what has been edited, and let it be un-edited

- A small `(edited)` marker on any group whose values differ from **`DEFAULT_SETTINGS`**
  — the shipped bag (`src/lib/settings.ts:63-68`), *not* `AppSettings.defaults`, which is
  the user's own stored record (`settings.ts:49`); comparing a group against that would
  make the marker impossible on the one card where "did I change it?" matters. Water,
  units and modelsPath compare against `DEFAULT_SETTINGS` directly; Default conditions
  compares against `DEFAULT_SETTINGS.defaults`. **The comparison runs on the STORED
  values, in canonical units (kg, %, mm) — never on the session-unit strings on screen.**
  Comparing displayed strings would mark the group edited in every imperial session, where
  165.3 lb reads as "different" from 75 kg while the stored number is identical. A related
  primitive exists — `compare.ts`'s `conditionsDiffer` (`:598-606`) compares two runs'
  conditions with each other — but that is the same SHAPE of question, not the same
  function: the marker asks it of one run against the shipped bag.
- A **Restore defaults** action on the Default conditions card. Per-field gear menus (VS
  Code's shape) are overkill for three fields in one card; one button per card is the
  simpler thing that does the whole job. Be clear about what it does: it **overwrites the
  user's own stored default conditions** — 75/52/280 are the values being restored, so a
  user who deliberately set 90 kg loses that until they retype it. It must ALSO **re-seed
  the three visible field strings**: they are local `useState` seeded once at mount
  (`SettingsPanel.tsx:144-146`), and only the units effect re-spells them afterwards
  (`:151-156`) — so writing the bag alone leaves the old numbers on screen. There is no
  undo and no confirmation modal (a **design call**: VS Code's own per-setting reset has
  no confirmation either; WCAG 3.3.4's normative text does reach this far — one of its
  branches is "modify or delete user-controllable data in data storage systems" — but its
  Understanding note is explicit that it is "not the intent … to require a confirmation for
  each save command or the simple creation or editing of … data", and the loss here is
  three retyped fields, not a subpoena'd financial transaction). If Richard wants a
  confirm step or a real undo, §7 item 3 is where that is decided.

### G. In a browser tab, the models row stops accepting input

Disable the path field as well as Browse, with the existing note as the reason in text. The
desktop build is unaffected.

### What this is not

Not reopening any settled non-goal: no solver presets or advanced numbers, no theme, no
app-data path row, no bow/stern swap, no remember-my-conditions toggle, no search box, no
left nav, no Save button reappearing as the fix for A. The page keeps its four groups and
its seven settings. The change is what the page *says* and what it *marks*, not what it
*contains* — with one counted exception: §3 E turns two selects into four buttons and §3 F
adds one more, so the interactive element count grows from seven to ten. §6 accounts for
both, and nothing else enters the page.

---

## 4. Claims and citations dropped on verification

Per the delegation rules, delegated research is an input, never a forwarded answer. These
did not survive the spot-check and are **not** used above:

| Delegate's claim | Why it is out |
| --- | --- |
| "Instant-apply windows should not have a dismissal button" (GNOME HIG) | cited URL 404s — <https://developer.gnome.org/hig/stable/dialogs.html.html.en>. The principle may exist; I cannot cite this URL, and the point is moot here (Settings is a tab, not a dialog). |
| Reset needs a confirmation dialog (wp-statistics.com) | a WordPress plugin's marketing page. VS Code's own reset has no confirmation, and that is the better reference. |
| Segmented control for units (ux.stackexchange, rejoose.com) | a community answer and a product KB — neither is a design authority. Carried as an explicit **design call** in §1 C instead. |
| "Disabled rather than hidden" (a commit URL in the `pingdotgg/t3code` repo, plus uxpatterns.dev) | the commit URL is not a citable guideline; the underlying principle is restated in §1 F from this repo's own behaviour. |
| "All changes saved" status chip (amabledata.com; a "design-everyday-things" skill) | a vendor docs page and a skill file — neither is a source. The status-line need is carried on NN/g and WCAG 4.1.3 instead. |
| GitHub's 2022 settings sidebar (omnibus-library issue #1324) | an unrelated library's issue thread. The sidebar-is-wrong-for-four-groups conclusion is carried on Material's 15+ threshold instead. |

---

## 5. Phasing

Three tasks, each independently shippable — three deliveries, so the full gate
`npm.cmd run ci` runs ONCE at the end of each delivery (or once at the very end if all
three ship together). While working, the scoped check per touched file
(`npm.cmd run typecheck`, plus `biome check --write` on the touched files).

1. **Structure + feedback** (B, A): headings, no duplicated *visible* labels (the
   association moves to `aria-labelledby`), the Saved status line. Smallest visible change;
   removes most of the "not good".
2. **Status + controls** (C, D, E): range hints, the default line, current-value status
   lines, segmented controls for Water and Units.
3. **Marks + revert + browser honesty** (F, G, §1 I): `(edited)` markers, Restore
   defaults, the models row disabled in a tab and committing on blur.

§3 B's accessible-name work is scoped to whatever controls exist when it lands: at task 1
that is the two selects, whose `aria-labelledby` replaces the deleted visible labels;
task 2 changes those elements' shape and must therefore RE-assert the same rule on the
segmented controls rather than inherit task 1's assertion. That is why §6 states the rule
once, per element kind, instead of once per shape. Nothing in task 2 or 3 depends on task
1's approval beyond the file they share — with that one caveat recorded: task 2 can
invalidate task 1's label work, so the re-assertion is part of task 2's definition, not a
follow-up.

---

## 6. Verification plan (nothing ships without it)

- **Extend the existing suite** `tests/verify-settings-panel.tsx` (house style — it
  already renders the panel statically with `renderToStaticMarkup`). **What that harness
  can and cannot do** (read against the suite's own header, `:35-41`, and its render
  helper, `:106-110`, which stubs `onChange` with a no-op): it can read the markup the
  panel produces, so every structural claim below is assertable as written. It cannot fire
  a change event, so anything that lives BEHIND a callback is not — those claims are
  directed either to a pure helper the suite can call directly (marked **[pure]** below)
  or to the browser check in the last bullet. Five of its assertions MUST be rewritten,
  because the proposals change what they pin:
  - `:121` `fresh.includes('>${title}</p>')` for the four group titles → `>Water</h2>`
    etc., under §3 B's headings;
  - `:124-133` (`>Fresh water</option>`, `value="fresh" selected`) and `:165-170`
    (`>Metric (kg, mm)</option>`, `value="metric" selected`) → `aria-pressed="true"` on
    the selected segment, under §3 E;
  - `:159` — the `value="salt"` / `selected` pair — and `:238-241` — the `value="imperial"`
    half of the units block — same replacement. Both were missing from the 2026-12-08
    breakage list until this amendment added them; grep-confirmed on this lane.
  - `:316-317` `buttons === 1` — "the page mounts exactly one button — Browse", which is
    also this suite's standing claim that the page re-solves nothing — → the count
    becomes **six** (Browse, Fresh water, Salt water, Metric, Imperial, Restore defaults),
    which is §3's own counted exception: four segments + Restore + Browse, ten
    interactive elements in total. The no-re-solve intent is re-expressed as a pinned
    LABEL SET — the page mounts exactly those six buttons and no Calculate or submit
    anywhere — because a solve button would add a label outside that set wherever on the
    page it sat. (The 2026-12-08 review's earlier re-expression, "exactly one button
    outside the Default-conditions card", was withdrawn by this amendment: the segments
    live in the Water and Units cards, so it was false on its own terms.)
  New assertions, same file:
  - the group titles render as `h2` and the page title as `h1`;
  - **every FORM CONTROL has a `<label for>` or an `aria-labelledby` that resolves to its
    heading, and every BUTTON's accessible name is its own text** — two assertions, one
    per element kind (§1 E). No earlier version of §6 named a replacement for "no label
    repeats its section title"; that assertion does not exist in the suite
    (grep-confirmed 2026-12-08), so this pins §8 R2's regression fresh.
  - the status line exists, is a `role="status"` element, and starts at "All changes
    saved" — asserted by rendering WITHOUT the saving-state prop, which arrives from
    `App.tsx` carrying a default (§3 A), so the rest state is what markup alone proves;
    the `Saving…` → `All changes saved` / `Not saved` transition stays in the browser
    check, where the last bullet already puts it;
  - the range hint renders `rangeClauses(units)`'s own strings verbatim (proving one
    source);
  - the default line spells `DEFAULT_SETTINGS.defaults`, in the session's unit;
  - a group whose values differ from `DEFAULT_SETTINGS` renders the `(edited)` marker and
    one that matches does not;
  - **[pure]** the helper `restoredSettings(bag)` — the pure function §3 F's Restore
    defaults calls — returns the bag with `DEFAULT_SETTINGS.defaults` merged in AND the
    re-seeded field strings, which is the half of §3 F a static render cannot reach
    (M2's defect). Pinning it here is what makes the re-seed non-optional;
  - in a browser stub, the models path input is `disabled` and Browse still carries its
    reason.
- **Suites that must stay green unchanged:** `verify-settings.ts` (the bag),
  `verify-inputs.ts` (the gate), `verify-units.ts`, `verify-analysis-currency.ts`. A
  units switch must still not fire the out-of-date flag — that is the assertion that
  proves the segmented control did not change the re-spelling behaviour.
  `verify-settings-panel.tsx` is deliberately NOT in that list: it is the suite that
  changes (first bullet above).
- **`npm.cmd run ci` exit 0**, once at the end of each task.
- **Browser check on Richard's machine** (not reachable from CI): the Saved line — and
  specifically its `Saving…` → `All changes saved` transition, which a static render
  cannot drive and which is therefore covered here and by a read-through rather than by
  an assertion — the segmented controls, the Restore defaults round trip, and the
  desktop-only row in both builds.

---

## 7. Calls that are Richard's

1. The "Saved" status: the four-state line `Saving…` → `All changes saved` / `Not saved`
   in the header (§3 A — **recommended, and now settled by §3 A's own analysis**: the
   write is asynchronous and rejection is possible, so a transient `Saved` would assert a
   settlement that has not happened, which is the false confidence §1 A complains about),
   or the transient `Saved` that fades with no `Saving…` state? (§7's 2026-12-07 wording
   offered the three-state line as "recommended"; the 2026-12-08 fold moved it to settled.)
2. `(edited)` marker wording and weight — or keep it visual only.
3. `Restore defaults` as one button per card (recommended) or a per-field gear like VS
   Code — and, given it overwrites the user's own stored conditions (§3 F), whether it
   gets a confirmation step or a real undo.
4. Segmented controls for Water/Units, or keep the dropdowns. **This one is now
   time-sensitive**: §3 B's accessible-name work (task 1) and the control shape (task 2)
   touch the same two elements, so the answer is wanted BEFORE task 1 is written —
   whichever shape wins, §6's per-element-kind assertion covers it, but only one of them
   gets built.
5. Whether the models row in a browser shows the path greyed-out-but-visible (recommended,
   keeps spatial memory) or is hidden.

---

## 8. Review fold — MiniMax M3.1-Flash (thinking), 2026-12-07

Reviewer: MiniMax M3.1-Flash (thinking), findings-only brief, verdict
`FIX — 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16`. Every finding below was
**independently re-verified against the source files on this lane before being folded
in** — the reviewer's line references, quoted sentences and file claims were checked, not
taken on trust. Nothing was rebutted; all sixteen are accepted and folded above. (**One
extra defect was found on this lane during that verification and fixed without a finding:
§1 D claimed both notes were the description shape, but the Water note already leads with
its current value — §1 D and §3 D now say so.**)

| # | Sev | Finding | Disposition |
| --- | --- | --- | --- |
| R1 | MAJOR | "the write is synchronous" is false — `App.tsx` drops the store's promise (`:175`), the store's write is a `Promise<void>` serialised through an async chain (`host.ts:131`, `:190`), and the desktop leg is an `await invoke` (`:258-259`) — so the status line must follow the write's settlement, not the click | **Folded — §3 A rewritten.** Now a three-state line (`Saving…` → `All changes saved`) with the few lines of plumbing that stop voiding the promise named, and the existing disk-write banner (`App.tsx:705`) as the failure half. Verified on this lane: all four file claims hold. *(2026-12-08, m2: the line is four-state — `Not saved` was added on rejection — see §8b)* |
| R2 | MAJOR | deleting the Water/Units row labels would leave both selects with no accessible name (4.1.2, and the 3.3.2 the report claims is met) — the labels are the only `<label for>` for `settings-water` / `settings-units` | **Folded — §3 B rewritten.** Visible label goes, `aria-labelledby` to the card heading (or a hidden label) stays; §6 asserts every control has an accessible name instead of pinning "no label repeats its section title". *(2026-12-08, m8: §1 E now records that only INPUTs and SELECTs carry `<label for>`; the Browse button's name is its text, and §6's assertion is per element kind)* |
| R3 | MAJOR | `tests/verify-settings-panel.tsx` already exists and three of its assertions break under the proposals: the `>${title}</p>` group check (`:121`), the `<option>`/`selected` checks (`:125-132`, `:166-170`), and `buttons === 1` (`:316-317`); the report called it new and left it off the affected list | **Folded — §6 rewritten.** The suite is now listed as the one that CHANGES, with each breaking assertion named and its replacement (`>Water</h2>`, `aria-pressed="true"`, count 2 with the no-re-solve intent re-expressed). The four §6 ranges were verified on this lane — the "nine file references" this row first claimed was §6's own overcount, corrected by m11 in §8b |
| R4 | MAJOR | the `(edited)` marker's comparison target was undefined — "the bag's defaults" read literally compares the group with itself, so the marker could never fire on the one card where it matters | **Folded — §1 B and §3 F now name `DEFAULT_SETTINGS` / `DEFAULT_SETTINGS.defaults` explicitly** (`settings.ts:63-68` vs the user's own `AppSettings.defaults`, `:49`) |
| R5 | MAJOR (minor) | "the defaults already have one home (`seedInputFields`'s per-field fallbacks + `DEFAULT_KG_MM`)" is false — those are private literals inside a function (`inputs.ts:219-229`), not readable by a component | **Folded — §3 C now reads `DEFAULT_SETTINGS.defaults`** and says plainly that the fallbacks are a private second copy the page does not touch |
| R6 | MINOR | the undo argument was inverted ("the button becomes a real undo only because §3 A tells the user the restore itself was saved" — announcing a save makes a change permanent), and the restore is not "destructive of nothing" | **Folded — §3 F drops the undo claim and states plainly that Restore defaults overwrites the user's own stored conditions**, with the no-confirmation choice marked as a design call routed to §7 item 3 |
| R7 | MINOR | the Linear fragment "preferences that create a comfortable environment" does not appear in the article | **Folded — §2 D now quotes only verified fragments** ("to create a more comfortable environment", the product-settings/preferences distinction, and the five the reviewer confirmed verbatim) |
| R8 | MINOR | §3 C's example ranges and §6's "equals `rangeClauses(units)`'s own strings" could not both be true — `rangeClauses` returns whole sentences (`inputs.ts:308-324`) | **Folded — §3 C and §6 now agree:** the card renders the three clause sentences verbatim |
| R9 | MINOR | G184 was cited for a hint placed *under* the fields, but G184 is "instructions at the beginning of a form or set of fields" | **Folded — G184 dropped; G89 kept** in the §2 G table |
| R10 | MINOR | WCAG 3.3.4 was used without a level and absent from the report's own table | **Folded — §2 G gains the 3.3.4 row** (Error Prevention (Legal, Financial, Data), Level AA) |
| R11 | MINOR | the page-level status line is a design decision presented as sourced — NN/g's own options are per-field "Saved" or a Save button | **Folded — §3 A labels the placement a design call**, names NN/g's actual two options, and keeps the note that the Save branch is excluded by the 2026-12-03 decision |
| R12 | MINOR | the duplicated-label line numbers were off by one (`:205`/`:235` are the `id=` lines; the labels are `:206`/`:236`) | **Folded — §1 E corrected.** Verified on this lane |
| R13 | MINOR | "(Level AA, added in 2.1)" is true but not on the cited page | **Folded — parenthetical dropped**, Level AA kept |
| R14 | NIT | §5's gate cadence and §6's did not agree | **Folded — both now state the same cadence** (scoped check per file while working; `npm.cmd run ci` once at the end of each task) |
| R15 | NIT | "rules out a sidebar and a search box" attributed the search-box half to Material | **Folded — the search-box exclusion is now marked as this report's inference** from seven controls |
| R16 | NIT | "keeps its four groups and its seven controls" contradicts §3 E (segmented controls + Restore button change the count) | **Folded — reworded to seven settings, with the count growth to ten stated and accounted for in §6** |

The reviewer's standing checks (group titles as 11-px `<p>`s at `:47` — the check's other
anchor, `:197`, is the 13-px PAGE title, not a group title, as the 2026-12-08 fold of n2
records; the models input editable while Browse is disabled at `:293-306`,
`rangeClauses`' bands, the seven-controls/four-groups count, and that no current suite
breaks under proposals A or G) were all re-verified on this lane and hold.

---

## 8b. Review fold — MiniMax M3.1-Flash (thinking), 2026-12-08 (second round, on the AMENDED report)

Reviewer: MiniMax M3.1-Flash (thinking), findings-only brief, verdict
`FIX — 8 MAJOR, 11 MINOR, 3 NIT`. Every finding below was **independently re-verified
against the source files, the cited URLs (two live W3C/NN/g/Linear fetches on 2026-12-08)
and the existing suite on this lane** before being folded in — line references, quoted
sentences and file claims checked, not taken on trust. Twenty-one findings are accepted;
**M6 is partially rebutted**. The seven fixes and the report's direction are unchanged —
what this round corrected was the report's accuracy about itself.

| # | Sev | Finding | Disposition |
| --- | --- | --- | --- |
| M1 | MAJOR | §6's button arithmetic is self-contradictory: the report says "exactly one button outside the Default-conditions card", but the segments live in the Water and Units cards, and line 364-366's own count is four segments + Restore + Browse | **Folded — §6's `:316-317` bullet rewritten.** Count is now **six buttons / ten interactive elements** (Browse, Fresh water, Salt water, Metric, Imperial, Restore defaults), matching §3's counted exception. The no-re-solve intent is re-expressed as a pinned LABEL SET — those six buttons, no Calculate/submit anywhere — and the withdrawn false wording is named as withdrawn in place |
| M2 | MAJOR | Restore defaults writes the bag but leaves the three field strings showing the OLD values — they are local `useState` seeded once at mount (`SettingsPanel.tsx:144-146`); §6's "calls `onChange` … and nothing else" would have pinned the bug into the spec | **Folded — §3 F rewritten** to require re-seeding the visible strings from the restored bag, and §6's Restore assertion replaced by a **[pure]** `restoredSettings(bag)` helper assertion covering both halves. "And nothing else" deleted |
| M3 | MAJOR | the §2 G table claims 4.1.3 is "**not met**" — but the criterion fails a status message that is not programmatically determinable; a page with NO status message satisfies it vacuously. The criterion's real use here is the line fix A adds | **Folded — the 4.1.3 row now reads "satisfied vacuously", with `role="status"` stated as what the ADDED line must be.** §1 A's use of 4.1.3 (why the new indicator needs the role) kept as written |
| M4 | MAJOR | §3 F's 3.3.4 argument understates the criterion's scope ("scoped to legal/financial data") and never quotes it — the real no-confirmation argument is the Understanding Intent note | **Folded — §3 F now quotes the normative branch** ("modify or delete user-controllable data in data storage systems") and rests the design call on the Intent note ("not the intent … to require a confirmation for each save command or the simple creation or editing of … data"). Verified by W3C fetch 2026-12-08; §2 G's row (R10's 2026-12-07 fold) kept |
| M5 | MAJOR | §3 B's `aria-labelledby` work is defined on the selects, but §3 E replaces them — so task 1's label work is discarded by task 2, while §5 claims the tasks are independent | **Folded — §5 rewritten:** B's accessible-name work is scoped to whatever controls exist when it lands, task 2 must RE-assert the same rule on the new shape, §6 states the rule once per element kind, and §7 item 4 is flagged as time-sensitive (answer before task 1) |
| M6 | MAJOR | §2 D attributes the "comfortable environment" fragment to the phone anecdote, and drops the word "more" | **PARTIALLY REBUTTED.** Attribution half ACCEPTED — a verbatim fetch (2026-12-08) places the fragment in the NEW-COMPUTER passage ("What do you do when you set up your new computer?"), and §2 D now follows the fetch. The "drops a word" sub-claim is REBUTTED — the report already spells "to create a more comfortable environment" (folded by R7 on 2026-12-07); nothing was dropped |
| M7 | MAJOR | §6 asks a static `renderToStaticMarkup` suite to assert what it cannot: the suite never fires events (header `:35-41`, `onChange` stub `:106-110`), so the Restore round trip and the `Saving…` transition are unassertable as written | **Folded — §6 gains a harness-capability paragraph** (what markup can prove vs what needs a callback), the Restore re-seed moves to the **[pure]** helper, and the status line's rest state is asserted via a prop default from `App.tsx` while the transition stays in the browser check |
| M8 | MAJOR | §6's breaking-assertion list is incomplete: the Salt-water pair (`:159`) and the imperial units pair (`:238-241`) are missing, and two ranges are wrong (`:125-132` actually `:124-133`; the units block is `:165-170`, not `:166-170`) | **Folded — §6's list now has five bullets** with the two missing assertions added (grep-confirmed on this lane) and both ranges corrected |
| m1 | MINOR | §1 B calls all three per-field fallbacks a "*private* second copy" — 75 and 52 are private literals, but KG reads the EXPORTED `DEFAULT_KG_MM` | **Folded — §1 B rewritten:** 75 (`inputs.ts:219`) and 52 (`:227`) private; KG reads the exported `DEFAULT_KG_MM` (`:228-229`, home `hydrostatics.ts:370`, the very constant `settings.ts:66` uses). **§8's own R5 row described this wrongly for the third number and is noted as such there** — the 2026-12-07 conclusion (the page reads the exported home) stands |
| m2 | MINOR | the failure half of the status line has no page-level state — the write's rejection is visible only in an app-level banner, and `App.tsx` discards the promise that would know | **Folded — §3 A is now four-state** (`Saving…` → `All changes saved` / `Not saved`), with the rejecting-settled chain (`host.ts:190-201`) and `App.tsx:175`'s dropped promise named; §7 item 1 records the recommendation as settled by that analysis |
| m3 | MINOR | §3 A contradicts itself: the same design is described as a three-state line AND as "flipping to `Saved` for a moment after each write" | **Folded — the "flipping to `Saved`" sentence is deleted**, and §7 item 1's wording ("three-state … recommended") updated to match |
| m4 | MINOR | the `Default: 75 kg · 52 % · 280 mm` line is hard-coded, so it is a false statement in an imperial session where the fields read 165.3 lb / 11 in | **Folded — §3 C spells it in the SESSION'S UNIT** through `units.ts` (`massKgTo` / `lengthMmTo`), agreeing with §6's existing "in the session's unit" claim; §1 B gains the imperial reading as the evidence |
| m5 | MINOR | the `(edited)` marker's comparison is undefined against displayed strings — comparing session-unit text would fire the marker in every imperial session (165.3 ≠ 75) | **Folded — §3 F states the comparison runs on the STORED values in canonical units**, with the imperial counter-example spelled out |
| m6 | MINOR | "`conditionsDiffer` doing exactly this comparison" is false — it compares two runs' conditions with each other; the marker asks the question of one run against the shipped bag | **Folded — §3 F now records it as a related primitive of the same SHAPE** (`compare.ts:598-606`), not the same function |
| m7 | MINOR | not in the report at all: on the desktop build every keystroke in the models path rewrites the WHOLE settings bag to disk — a 40-character path is forty whole-file writes, and §3 A's status line would flicker per keystroke | **Folded — new audit item §1 I added**, with the fix (commit on blur/Enter, local string state kept) placed beside §3 G and task 3 in §5 |
| m8 | MINOR | §1 E says "every control does have a `<label for>`" — true for inputs and selects, false for the Browse button | **Folded — §1 E now reads every INPUT and SELECT, and records that the Browse BUTTON's accessible name is its text.** §6's assertion is per element kind |
| m9 | MINOR | G89 is described as WCAG 3.3.2's "preferred technique" — it is sufficient only when used with G131, is never designated "preferred", and its Example 1 puts the format in the LABEL | **Folded — §2 G's 3.3.2 row and §3 C rewritten** (verified by W3C fetch 2026-12-08): the clauses teach the expected format, G89's example is the citation, not a status; G184's correct drop (R9) restated |
| m10 | MINOR | §6's claim "This replaces 'no label repeats its section title'" refers to an assertion that does not exist in the suite | **Folded — the sentence is deleted** (grep-confirmed absent), and the accessible-name rule is pinned fresh, per M5 |
| m11 | MINOR | §8 R3's "All nine file references verified" is an overcount — §6 names four ranges, not nine; this is the same failure mode as the round's other findings | **Folded — the R3 row now says "the four §6 ranges were verified", with the overcount named.** §8b's own rows name the section each edit landed in, not a count |
| n1 | NIT | §1 A drops "now" from the NN/g quote ("must ~~now~~ spend time looking around") with no ellipsis | **Folded — the word is restored**, verified verbatim by NN/g fetch 2026-12-08 |
| n2 | NIT | the standing check reads "group titles as 11-px `<p>`s at `:47`/`:197`" — `:197` is the 13-px PAGE title | **Folded — the standing-check line is corrected** with `:47` as the group-title anchor and `:197` marked as the page title |
| n3 | NIT | "once at the end of each task" reads as one gate for three tasks | **Folded — §5 now states three deliveries mean one gate each (or one gate at the very end if they ship together)**, and §6's line agrees |

**What this round did NOT change:** the seven fixes (A–G) still number seven and still
point the same way; the settled non-goals stand; nothing was built, no code was touched, no
test was run, no dependency added. §7's five calls still stand, with items 1 and 4 now
carrying a settled recommendation and a timing note respectively.