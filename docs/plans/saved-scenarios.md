# Saved scenarios

Let people name and keep scenarios in their browser, tag them, and compare
them, without anything leaving their device. Clickable mockups of the full
design: https://claude.ai/artifact/FUPGuEStf6wcnZrfwiURNk (private to the
owner until shared).

## Decisions so far

- Scenarios live in `localStorage` only (`pretire.savedScenarios.v1`). JSON
  export/import stays as the backup and the way to move between browsers.
- Picking a scenario replaces the form and runs it, with no unsaved-changes
  warning.
- The page starts fresh each visit, with nothing picked, and nothing saves
  unless the user saves it.
- Restoring a backup matches scenarios by ID, keeps whichever copy was saved
  more recently, and adds " (restored)" to a name another scenario already
  has.
- Tags are free-form `Dimension: value` pairs (e.g. `Household: Married`)
  plus plain one-word tags. A dimension exists as soon as one scenario uses
  it.
- The compare grid shows success rate and median ready year.

## Phases

### A. Save, pick and back up scenarios (done, #31)

Scenario bar above the form: pick, Save, Save as new, Rename, Delete, Export
all scenarios. Import also restores a backup. The bar says where scenarios
live and when the last backup was made.

### B. Tags and the library (done)

As built: tags are stored with each scenario (optional, so older scenarios
load as untagged) and travel in backups. Save as new opens a dialog; Rename
stays inline. The library opens from a "Library" button in the scenario bar.
The saved-scenario code moved into a `useSavedScenarios` hook. Tags that
differ only in case are spelled one way: a restored "household: married"
joins the "Household: Married" already saved.

- A Save as dialog with a tag editor, pre-filled from the scenario you
  started from, that suggests existing dimensions and values as you type.
- Edit tags on a scenario that's already saved, from the scenario bar
  (next to Rename) and from each row in the library.
- A library view with a filter chip per dimension (values within one
  dimension match any; different dimensions must all match; checked labels
  match any too; "(none)" can't be typed as a value, since it means no
  value) and group by one or two dimensions in either order. No folders.
- When saving gives a scenario the same tags as another, show a hint: "This
  has the same tags as 'Austin, married'. Add a tag to tell them apart?",
  with the settings that differ between the two listed (e.g. "Differs in:
  life events, starting balance"). The code can say what differs but not
  what to call it, so the user picks the tag. It's a hint, not a rule: two
  scenarios may share a set of tags.

### C. Compare grid

Three PRs, each usable on its own:

- **C1. Result summaries.** Store a summary with each scenario, mark the ones
  that are out of date, and show it in the library rows.
- **C2. The grid.**
- **C3. Create from a neighbor**, then **Split by** (below).

#### C1. Result summaries (built)

As built: the code is in `src/resultSummary.ts`, and `RESULTS_VERSION` is in
`src/calculators/MonteCarlo.tsx`. Additions to what's below:

- A plan with no work income, or whose work has already ended, has no ready
  year to find. Its summary says `alreadyRetired: true`, shown as "already
  retired" rather than "never ready".
- A picked scenario can read back from the form a little differently from how
  it was saved, and still be the same plan: an older file, or no income rows
  where the form always shows a blank one. Picking runs it right away, so that
  first run records how it reads back, and later runs that match it count as
  runs of the saved scenario. The settings of every run are read as it's
  submitted, so picking a scenario while another run is going still pairs
  the results with the right settings.
- A restore keeps results from the backup when the copy here, saved at the
  same time, has none: running doesn't change `savedAt`.
- Results also depend on the year they're run in, since the simulation starts
  next year. So the fingerprint includes the first simulated year, and every
  summary shows as out of date each January until its scenario runs again.

- **When one is stored.**
  - Saving stores a summary only if the results on the page came from
    exactly the settings being saved. The one exception is the desired
    success rate: the page replays the same futures at any rate, so the
    summary is worked out at the saved rate and gets the saved settings'
    fingerprint. Otherwise (the form was edited after the last run, or never
    ran) the scenario is saved without a summary.
  - Running a picked scenario whose settings haven't been edited since it
    loaded also stores its summary: the Run button in the grid, and Run on
    the page. It changes only `summary`, not the settings, tags or
    `savedAt`, since it isn't an edit. If the settings were edited, nothing
    is stored until the user saves.
  - Editing tags keeps the summary that's there.
- **What it holds.** `summary?: { mode, successRate, medianReadyYear?,
  plannedRetirementYear?, confidence, fingerprint }`:
  - `mode` is the scenario's retirement mode, `'ready'` or `'date'`.
  - `successRate` (0 to 1) is the share of futures where the money lasts.
    In ready mode it's `summarizeReadyYears(...).successRate`, at the
    scenario's own saved desired success rate (`retirement.confidence`). In
    date mode it's the share of runs that never go below zero, as the
    results headline shows.
  - `medianReadyYear` (ready mode only) is `summarizeReadyYears(...).median`.
    Missing means the median future is never ready before the end year,
    unless `alreadyRetired`.
  - `plannedRetirementYear` (date mode only) is the year of
    `retirement.date`.
  - `confidence` is the desired success rate the summary used, so a grid can
    say when two cells used different ones.
  - `fingerprint` identifies the settings and calculation the run used
    (below).
- **Fingerprint.** `fingerprint = RESULTS_VERSION + ':' + first simulated
  year + ':' + hash(canonical settings)`.
  - The settings are first run through `migrateSettings`, so a file from
    before a format change and a new file with the same plan give the same
    fingerprint.
  - Canonical means JSON with object keys sorted at every level. Arrays (job
    rows, life events, asset classes) keep their order, since order shows on
    the page. Values are taken as stored, as strings, so "500000" and
    "500,000" differ.
  - The hash only has to tell settings apart, not be secure (e.g. 64-bit
    FNV-1a, in hex), and it must work without `async`.
  - `RESULTS_VERSION` is a number in the simulation code. Bump it whenever a
    change alters what a saved plan produces, so every older summary shows
    as out of date. The golden tests (#35) find those changes: a PR that
    updates `golden/expected/` bumps it in the same PR. The golden test
    checks this: `golden/results-version.json` records the version the
    expected results belong to and a hash of them, the test fails when they
    disagree, and `UPDATE_GOLDEN=1` refuses to change or drop an expected
    value without a bump. New results (a new key or a new scenario) need no
    bump, since no saved summary was made from them.
- **Out of date.** A summary is out of date when its `fingerprint` doesn't
  match the fingerprint of the scenario's current settings with the current
  `RESULTS_VERSION` and first simulated year. `savedAt` isn't used,
  because editing tags changes it. Out-of-date summaries still show, marked
  as such.
- **Library rows** show the summary: "89% · ready 2040", "89% · never ready",
  "89% · already retired" or "89% · retire 2045", with an "out of date" badge
  when it is. A scenario without one says "Not run".

#### C2. The grid (built)

As built: `src/components/CompareGrid.tsx`, opened with a List / Compare
switch in the library. The library's filter chips pin the grid, and Columns
can be "Nothing" for one column. A cell with several scenarios opens a list
inside the cell, each with Load or Run (a popup would be clipped by the
grid's scrolling box). A cell's shade follows the best result in it,
in five steps (under 78%, 78–83%, 84–89%, 90–94%, 95% and up). Summaries now
keep the run's first simulated year (`startYear`); one from an earlier year
says "From 2026" with the hint below. One saved before the year was kept
reads its year from the fingerprint instead. One from an older calculation
says the calculation changed. An empty cell shows "—" until C3.

- Pick a dimension for rows and one for columns; pin the others with the
  filter chips.
- What a cell shows:
  - Ready mode: success rate and median ready year, e.g. "89% · 2040", or
    "89% · never" when `medianReadyYear` is missing.
  - Date mode: success rate and the planned year, e.g. "89% · retire 2045".
  - Shading follows the success rate.
- A cell with several scenarios shows the best, the count and the range.
- A scenario without a summary shows "Not run" with a Run button, which
  loads and runs it, then stores its summary (see C1). Out-of-date cells
  offer Run too. Nothing runs in the background.
- **A new year.** Every summary goes out of date on January 1, since the
  simulation starts a year later (see C1). Rather than just a badge, an
  out-of-date cell, and its library row, says when it ran (e.g. "From 2026")
  and hints at what to do: update the starting balance, then run it again.
  The old numbers stay visible for comparison until then. This needs the
  summary's year as its own field, rather than read out of the fingerprint.
  Decided against: a start-year setting for running a plan as if it started
  in a past year. The starting balance is always today's, the markets are
  random rather than historical, and dates in the plan are calendar dates,
  so the results would look exact but describe nothing real.

#### C3. Create from a neighbor (built)

As built: an empty cell has "+ Create", which opens a picker under the grid
listing every scenario one tag away, each with the tag it would change ("add
Household: Single" when the neighbor has none). Even with one neighbor it
asks, so the change is visible before the dialog opens. Picking one loads
that scenario (which runs it) and opens Save as with its tags, that tag
changed, and the name "<neighbor> (<new value>)"; its labels come along. With
no neighbor, Save as starts from the form with the cell's tags, plus any
dimension the filters pin to one value, and the label when the label filter
has exactly one (else the library would hide the new scenario). Save as saves a copy, and the dialog says to
edit its settings and click Save. A "(none)" cell offers nothing, since it
has no tag to set.

An empty cell offers to create that combination from a neighbor: a filled
cell in the same row or column, which differs by one tag. With one neighbor,
it opens Save as from it with that tag changed. With several, it asks which to
start from and says which tag each would change. With none, it starts from the
current form. Only the tags change; the user still edits the settings to match
before saving.

#### Then: Split by (built)

As built: a "Split by" menu next to Swap offers the dimensions that are not
the rows or columns. Picking one shows one grid per value of it, with a
"(none)" grid when a scenario shown has no value for it. The grids sit side
by side and wrap, with the same rows and columns, and stack on a phone. A
cell holds only its split's scenarios. "+ Create" in a split looks for
neighbors only in that split, and the new scenario keeps the split's tag
(none in the "(none)" grid). Moving the split's dimension to the rows or
columns turns the split off; Swap keeps it.

A grid shows two dimensions. For a third, either pin one value in the filter
bar, or use **Split by**: one small grid per value of the third dimension,
side by side, all with the same rows and columns so they compare at a glance.
Empty cells inside a split keep the split's tag when creating from a
neighbor. Past three dimensions, more grids stop being readable; the
library's filters handle that better. Mocked in the Compare grid view.

### D. Manage tags (built)

Rename a dimension or value everywhere it's used (e.g. "SB" to "Santa
Barbara"), merge two values, and remove one from every scenario that has
it.

- Renaming or merging a tag counts as a tag edit on each scenario that has
  it, so it updates that scenario's tag save time (see the first follow-up
  below).
- Values that differ only in case are already one value: tags are spelled
  the way the first saved scenario spells them, when scenarios load and when
  a backup is restored. So merging is for values that are spelled
  differently ("SB" and "Santa Barbara"). The merged value keeps the
  spelling the user picks.

#### D1. The plan

Tags exist only on scenarios: a tag that no scenario has is already gone.
So "remove a tag" means take it off every scenario that has it.

**Where.** A "Manage tags" button in the library header opens a dialog.
The dialog lists:

- each dimension, with its values under it, and
- the plain labels,

each with the number of scenarios that have it, and a Rename and a Remove
button.

**What each action does.** Each action changes every scenario that has
the tag, in one write to storage (`update` in `useSavedScenarios`, so it
applies to what another tab saved too):

- Rename a value ("Location: SB" to "Location: Santa Barbara"). If the new
  value is already used in that dimension, this merges the two values. The
  dialog says so before it saves: `"Santa Barbara" is already used by 2
  scenarios. Rename "SB" (1 scenario) to it, so they are one value?`
- Rename a label. If the new label is already used, the two labels become
  one.
- Rename a dimension ("Loc" to "Location"). If the new name is already a
  dimension, this merges the two dimensions. If a scenario has a value in
  both, the dialog refuses the merge and names those scenarios, so the
  user fixes them first (John's choice).
- Remove a value, a label or a whole dimension. The dialog asks first and
  says how many scenarios change: `Remove "Location" from 3 scenarios?`
- A rename that only changes case ("austin" to "Austin") changes the
  spelling on every scenario.

**Times.** Each changed scenario gets a new `tagsSavedAt`, and its
`savedAt` stays. So a backup restore keeps the newer tags, and another tab
keeps the scenario picked (PR #52 unpicks only when settings change).

**After an action.** Filters, Group by, and the grid's Rows, Columns and
Split by that name the old tag follow the rename. (Today a choice that
names a tag that is gone is ignored, so nothing breaks, but the choice is
lost.) The message under the scenario bar says what changed: `Renamed
"SB" to "Santa Barbara" on 1 scenario.`

**No undo.** The dialog asks before a merge or a remove. A backup restore
is not a way back either: a change gives the tags a new time, and a
restore keeps the newer tags. The dialog says so.

**Out of scope:** turning a label into a dimension value, or the opposite.

**Steps.**

1. `src/scenarioTags.ts`: pure functions `renameValue`, `renameLabel`,
   `renameDimension`, `removeValue`, `removeLabel`, `removeDimension`
   over a scenario's tags, and `tagCounts` for the dialog. Unit tests
   for each, with the merge and case cases.
2. `useSavedScenarios`: one `changeTags(change, message)` that applies a
   change to each stored scenario, gives the changed ones a new
   `tagsSavedAt`, and leaves the others alone.
3. `ManageTagsDialog.tsx` and the library button. Form tests for each
   action, the merge and remove questions, and a check that another tab's
   picked scenario stays picked.
4. Filters and grid choices follow a rename.
5. Browser QA.

John chose the library header for the button, and to refuse a dimension
merge when a scenario has a value in both.

Built: `ManageTagsDialog.tsx`, opened by "Manage tags" in the library
header (shown when there are tags). The tag functions are in
`src/scenarioTags.ts` (`applyTagChange`, `tagChangeProblem`,
`tagMergeTarget`, `tagCounts`, `filtersAfter`, `dimensionAfter`), and
`changeTag` in `useSavedScenarios` writes the change. A merge also gives
the spelling the user typed to the tag it merges into, so the merged tag
keeps that spelling. The dialog stays open after a change, so several
changes can be made in a row, and shows what the last one did.

## Other follow-ups

- Keep separate save times for settings and tags (`tagsSavedAt`), and when
  restoring a backup, merge settings and tags separately, each keeping the
  newer copy. Today editing tags counts as a save of the whole scenario, so
  restoring a backup from a browser where only the tags were edited brings
  back that browser's older settings.
  Built: editing tags sets `tagsSavedAt` and leaves `savedAt` (the
  settings' time) alone. A scenario without `tagsSavedAt` counts its tags as
  saved with its settings. A restore takes the settings (with the name and
  results) from the copy whose `savedAt` is newer, and the tags from the
  copy whose tag time is newer. The restore message counts a scenario as
  updated when either part came from the backup.
- Check the shape of each item in imported settings, so a hand-edited file
  can't crash the form (single-file import already had this weakness).
  Built: `settingsProblem` in `src/calculators/Settings.ts` checks each
  field's type and each item of the lists (income, life events, milestones,
  asset classes), allowing fields older files lack. Import refuses a file and
  says what is wrong (for example: Income 1: "end.date" should be text).
  Restoring a backup gets the same check: it leaves out the scenarios that
  fail and says how many. (John chose this over the looser check, knowing
  that a scenario saved before the check with a value of the wrong type is
  then left out of a restore.) Scenarios already saved in the browser keep
  the older, looser check when they load, so none disappear from the
  library.
- When a restore in one tab replaces the settings of a scenario, another
  open tab that has that scenario picked keeps it picked with the old
  settings. A Save in that tab then writes the old settings over the
  restored ones. The fix: when the stored scenario changes in another tab,
  unpick it (or reload its settings) in this tab. This problem was there
  before `tagsSavedAt`.
  Built: each tab keeps the picked scenario's settings, and their time,
  from when it loaded or saved it. The browser tells every other tab when
  the stored scenarios change (the `storage` event), and each tab reloads
  its list. If the picked scenario's settings time is then different and
  its settings are different, another tab saved other settings for it (a
  Save there, or a restore), so this tab unpicks it and says why. The form
  keeps its values, so nothing typed is lost; to load the new settings,
  pick the scenario again. If only the time changed (a Save with no
  changes), it stays picked. New tags or a new name from another tab don't
  change the settings time, so the scenario stays picked. Save also does
  the same check on what's stored, so a tab that missed the event (for
  example, a page the browser shows again on Back) can't write over the
  newer settings either.
- Read a switch saved as text "false" as off. Switches are saved as true or
  false, but older files have "on" or "", and the import check allows text,
  so a hand-edited "false" turned the switch on.
  Built: `switchOn` in `src/calculators/Settings.ts` reads empty, "false",
  "off", "no" and "0" (in any case) as off and other text as on.
  `migrateSettings` uses it for each switch (an income's "Adjust for
  inflation", and a version 1 life event's "At retirement"), so imports,
  restores and saved scenarios all read switches the same way.
- **Choices follow a dimension's new case.** Tags are spelled one way,
  but a filter, a Group by level or a grid choice keeps the spelling it was
  picked with. When another tab renamed a dimension by case only
  ("Location" to "location"), this tab dropped those choices.
  Built: the library and the grid match each picked dimension to the
  spelling the tags have now, case aside (`spellingIn`), as they already
  did for values. A filter chip replaces its picked values in any spelling,
  so it still turns the filter off.

## Open questions

- Serve the app from its own domain? On `jmangel.github.io`, any of the
  owner's other GitHub Pages sites can read this site's `localStorage`.
