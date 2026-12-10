# Kayak Analyzer — first-run walkthrough

For someone opening the app for the first time. Ten minutes, no prior knowledge needed.

## What the app does

You give it a kayak hull as an STL file (the same format a Fusion 360 model exports), tell it who
sits in it and in what water, and it computes how the hull floats: how deep it sits, how it trims,
how much freeboard is left at each end, and whether the paddler's centre of gravity leaves it
stable. Everything runs on your own computer — no account, no upload.

## Installing

1. Double-click the installer file (`Kayak Analyzer_0.1.0_x64-setup.exe`) and follow the prompts.
   Nothing else needs to be installed — Windows 11 already ships the runtime it uses.
2. **Windows will show a blue "Windows protected your PC" screen.** This is expected: the app is a
   student project and the installer is not code-signed yet. Click **More info**, then
   **Run anyway**.
3. Start the app from the Start menu: **Kayak Analyzer**.

## Your first solve (about two minutes)

1. The app opens on the **Analyze** tab. Click **Browse files** and pick the sample hull
   (`sample-kayak.stl`). Wait a moment while it loads and orients itself — a short note under the
   viewer says what it did (it turns the file so the length runs left–right and the deck is up).
2. Leave the conditions as they are: **75 kg** target weight, **LCG 52 %** from the bow,
   **KG 280 mm** above the keel. Those describe a typical paddler.
3. Click **Calculate**. A progress bar sweeps through the trim angles — this takes a few seconds and
   is normal. You can watch it or wait.
4. When it finishes, the panel on the right shows the answer. On the sample hull, with those
   settings, expect roughly:

   | reading    | value            | meaning                                                     |
   | ---------- | ---------------- | ----------------------------------------------------------- |
   | Draft      | ≈ 128 mm         | how deep the hull sits                                       |
   | Trim       | ≈ +3.6°          | bow up by about three and a half degrees                     |
   | Freeboard  | bow ≈ 222 mm, stern ≈ 22 mm | the hull sits bow-high — the load is well aft    |
   | GM         | ≈ 107 mm         | metacentric height — positive means the paddler is stable    |
   | GZ curve   | peaks at ≈ 20°   | the righting arm against heel; further right is more stable  |

   If your numbers look like these, the install works.

## Things worth trying

- **Change the weight** to 95 kg and Calculate again — the draft deepens and the trim moves.
- **Fixed heel**: flip the toggle, set +10°, Calculate — the hull heels over and the draft and BM
  change with it.
- **Water**: the gear icon on the left rail opens Settings; switch to salt water and the next solve
  floats the same hull slightly higher.
- **Units**: in the same Settings window you can switch the whole app to pounds and inches.
- **Compare** tab (left rail): load a second hull in the other slot and the two results — draft,
  GM, GZ — sit side by side with the differences spelled out.
- **Save the answer**: under the results panel, **Save JSON** or **Save CSV** writes the numbers on
  screen to a file in the `Kayak Analyzer runs` folder inside your Models folder (Settings). The
  JSON is the complete record — conditions, coefficients, the whole GZ curve — the CSV is the same
  numbers as one flat table. Save before you change anything: it always writes the conditions the
  answer on screen was solved at.

## What to report back

- Did the installer run, apart from the expected SmartScreen warning?
- Did the sample hull reproduce the numbers in the table above?
- Did your own STL file load? Any error message (a photo of the screen is fine)?
- Was anything confusing, unclear or in the wrong place in the interface?

## If something goes wrong

- **"Windows protected your PC"** — expected. *More info → Run anyway*.
- **"N open edges — the solver needs a closed hull"** — the STL is not a watertight solid (an open
  deck, a shell, a surface model). Re-export it from Fusion 360 as a closed solid, or try another
  file.
- **The app seems to freeze for a few seconds** — that is the solver working; the progress bar
  moves while it runs.
- **Numbers look implausible** — check KG first: 280 mm is a default assumption. Set it to the
  paddler's real height above the keel (standing height above the seat, roughly).

## Read the numbers fairly

- These are **static** results: the hull floating still, in flat water. No waves, no paddling
  dynamics, no structural check.
- Fresh water by default; the salt-water switch is in Settings.
- Freeboard and trim depend on where the weight sits (LCG) — the app solves the trim that puts the
  centre of buoyancy under the centre of gravity, which is what a balanced paddler looks like.