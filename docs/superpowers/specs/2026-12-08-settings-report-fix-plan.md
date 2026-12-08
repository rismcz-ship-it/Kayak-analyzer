# Fix plan — second review of the settings-tab report (2026-12-08)

Subject: `docs/superpowers/specs/2026-12-07-settings-tab-redesign.md`.
Reviewer: MiniMax M3.1-Flash (thinking) — 8 MAJOR, 11 MINOR, 3 NIT, verdict FIX.
Scope of this plan: **report edits only. No code, no tests, no build.**

All 22 findings were re-verified against the sources on this lane before this plan was
written. Everything below is "accepted" except where marked REBUT or PENDING-FETCH.

## Step 0 — two pending citation fetches — RESOLVED 2026-12-08

1. Linear — **M6's attribution half ACCEPTED; the "drops more" sub-claim REBUTTED.**
   Fetched verbatim: "What do you do when you set up your new computer? … You make
   all of those rearrangements not because the operating system is badly designed.
   You make them to create a more comfortable environment. To feel more at home."
   The sentence lives in the NEW-COMPUTER passage, not the phone anecdote — the
   report's "rearranging their phone" attribution is wrong. The report already
   spells the fragment WITH "more" (line 220), so the reviewer's "drops a word"
   sub-claim is wrong against the current text. All other §2 D fragments verified
   verbatim ("Users love settings"; "needs to get right by default"; "preferences
   that designers deliberately shouldn't have a strong opinion on"; "like an
   onboarding experience"; "homepage"; "tutorials and tooltips"; the closing
   fragment). Edit: fix the framing to the new-computer passage, keep the fragment.
2. NN/g — **n1 ACCEPTED.** Source: "users encountering this form must **now** spend
   time looking around the page for the omitted Save button". §1 A lines 50-51 drop
   "now" with no ellipsis. The other two §1 A quotes and §2 A's four fragments are
   verbatim in the source.

## Step 1 — the §8 fold record (second review)

- Update the header amendment note (line 9-13): a second review round happened, all
  findings re-verified, nothing rebutted except the noted parts.
- Add "## 8b. Review fold — MiniMax M3.1-Flash (thinking), 2026-12-08 (second round,
  on the amended report)" with a 22-row table: finding, severity, disposition.
- Row texts must name which report lines were edited, and must not repeat §8's
  mistake of claiming more than was done (see m11).

## Step 2 — body edits, in report order

| # | Finding | Edit |
| --- | --- | --- |
| 1 | M1 | Rewrite §6 lines 414-418. The count is **six buttons / ten interactive elements** (4 segments + Restore + Browse), matching line 364-366's own arithmetic. Delete the "exactly one button outside the Default-conditions card" re-expression — it is false (the segments live in the Water and Units cards). Replace the no-re-solve intent with a pinned assertion: the page mounts exactly the six expected buttons (Browse, Fresh water, Salt water, Metric, Imperial, Restore defaults) and no Calculate/submit — a solve button would add a label outside that set. |
| 2 | M2 | §3 F lines 343-351: Restore defaults must ALSO re-seed the three visible field strings (they are local `useState`, seeded once at mount, `SettingsPanel.tsx:144-146`; only the units effect re-spells them). §6 line 431: "calls `onChange` with `DEFAULT_SETTINGS.defaults` **and re-seeds the visible fields from it**" — drop "and nothing else", which is what makes the bug part of the spec. |
| 3 | M3 | §2 G table row 4.1.3: "not met" → "no status message exists today, so the criterion is satisfied vacuously; fix A ADDS one, which must then be programmatically determinable (`role="status"`)". Keep §1 A's use of 4.1.3 (why the new indicator needs the role) — that is the criterion's real use. |
| 4 | M4 | §3 F lines 349-350: quote the SC's actual scope — "modify or delete user-controllable data in data storage systems" — and move the justification to the Understanding Intent ("not the intent to require a confirmation for each save command or the simple creation or editing of… data"). Keep 3.3.4's row in §2 G as already written (R10's fold was right). |
| 5 | M5 | §3 B and §3 E overlap. Restructure §5: task 1 = headings + status line + the accessible-name work **in whichever control shape §7 item 4 picks**; the segmented controls move to task 1 as well (or B's label work is explicitly scoped to the Default-conditions fields and any selects that survive). Fix §5 line 400's claim of independence. Rewrite §6 line 421: "every FORM CONTROL has a `<label for>` or `aria-labelledby`; every BUTTON's accessible name is its own text" — two assertions, one per element kind. |
| 6 | M6 | Step 0 decides. §2 D attribution fixed or rebuttal recorded. |
| 7 | M7 | §6 lines 406-432 cannot be met by `renderToStaticMarkup` (suite header lines 35-41: no change events; `onChange={() => {}}` at :106-110). Specify: extract a PURE helper (e.g. `restoredSettings(bag)`) the static suite can call directly; the `Restore defaults` button calls it. The status line arrives as a prop from `App.tsx` with a **default value**, so the suite asserts the default by rendering without the prop; the `Saving…` transition stays in the browser-check bullet where §6 already puts it. |
| 8 | M8 | §6's breaking-assertion list: add `:159` (`value="salt" selected`) and `:238-241` (`value="imperial" selected`), and correct the ranges (`:125-132` actually starts at :124 and ends at :133; the units block is :165-170). |
| 9 | m1 | §1 B lines 75-77: "a *private* second copy of the **three** numbers" → the three are NOT all private. 75 (`inputs.ts:219`) and 52 (`:227`) are private literals; KG reads the EXPORTED `DEFAULT_KG_MM` (`:228-229`, `hydrostatics.ts:370`, `settings.ts:66`). Footnote in 8b: §8's R5 row described this wrongly for the third one; the conclusion (read the exported home) stands. |
| 10 | m2 + m3 | §3 A: settle ONE status-line design — three states plus failure: `Saving…` → `All changes saved`, and a failure state (`Not saved`) when the write's promise rejects (`host.ts:190-201` returns the rejecting promise; `:258-259` is the desktop `invoke`; `App.tsx:175` drops it today; the app-level banner at `App.tsx:705` is the existing failure half). Delete the conflicting "flipping to `Saved` for a moment" sentence (lines 267-268). §7 item 1: state the recommendation as settled by this analysis, keep the alternative named. |
| 11 | m4 | §3 C line 311: the `Default: 75 kg · 52 % · 280 mm` line must be spelled in the session's unit (`units.ts`'s `massKgTo` / `lengthMmTo`) — the literal is wrong in an imperial session, where the fields read 165.3 lb / 11 in. §6 line 428 already says "in the session's unit"; now they agree. §1 B line 68: add "in an imperial session these read as 165.3 lb / 11 in". |
| 12 | m5 | §3 F lines 335-339: state that the `(edited)` comparison runs on the STORED values in canonical units (bag vs `DEFAULT_SETTINGS`), never on the session-unit strings — comparing displayed strings would mark the group edited in every imperial session (165.3 ≠ 75). |
| 13 | m6 | §3 F lines 340-342: "`conditionsDiffer` doing exactly this comparison" → "a related primitive: it compares two runs' conditions with each other (`compare.ts:598-606`); the marker asks the same shape of question of one run against the shipped bag." |
| 14 | m7 | New audit item **§1 I**: on the desktop build every keystroke in the models path writes the WHOLE settings bag to disk (`SettingsPanel.tsx:297-299` → `App.tsx:173-176` → `host.ts:258-259`) — a 40-character path is 40 whole-file writes — and §3 A's `Saving…` line would flicker per keystroke. New fix line in §3 (beside G): the path field keeps local string state and calls `onChange` on blur/Enter, not per keystroke. |
| 15 | m8 | §1 E lines 137-139: "every control does have a `<label for>`" → every INPUT and SELECT does; the Browse button's accessible name is its text. |
| 16 | m9 | §2 G row 3.3.2 and §3 C lines 307-309: G89 is not a "preferred technique". Verified from W3C: "Sufficient when used with G131: Providing descriptive labels", techniques are "not required", and Example 1 puts the format IN THE LABEL. The range-hint need stays; the citation becomes: the clauses teach the expected format (G89's substance), rendered under the field the way `aria-describedby` reaches them — and the placement note from the G184 fold stays honest. |
| 17 | m10 | §6 lines 422-423: delete "This replaces 'no label repeats its section title'" — grep confirms no such assertion exists. Assert the accessible-name rule fresh, per fix 5. |
| 18 | m11 | §8 R3 "All nine file references verified": §6 names four ranges, not nine. Correct the count in the 8b row (and note §8's own overcount). |
| 19 | n1 | Step 0 decides. |
| 20 | n2 | §8 line 496: "group titles as 11-px `<p>`s at `:47`/`:197`" → `:47` is the 11-px group title; `:197` is the 13-px PAGE title. Correct the standing-check line, note the correction in 8b. |
| 21 | n3 | §5 line 390 and §6 line 441: "once at the end of each task" → the three tasks are three separately shippable deliveries, so one gate per delivery; if they ship together, one gate at the end. |

## Step 3 — coherence pass

- Re-read §0-§8 once through. The seven fixes (A-G) must still be seven; the review
  changed the report's descriptions, not its direction.
- §7's five calls must each still be answerable from the amended text (items 1 and 3
  gain a settled recommendation; item 4 is now answered BEFORE task 1 work).
- No line in the amended report may contradict another (M1, m3, m11 were all
  self-contradictions; check none remain).

## Step 4 — hand back

- Report Richard: what was folded, what was rebutted (M6's "drops more" sub-claim;
  anything the fetches overturn), and the five §7 calls with recommendations.
- No commit, no push, no code — ask first.