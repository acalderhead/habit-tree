# Habit Tree

Personal, mobile-first habit tracker. Static PWA on GitHub Pages: no build step, no dependencies, no backend. See [README.md](README.md) for the file list and publishing steps.

[IDEAS.md](IDEAS.md) is the owner's running list. Add new ideas to it when they come up, and build one only when asked.

## Invariants

- Never overwrite stored data you could not read. `localStorage` is the only copy, so `load()` sets unreadable data aside under `habitTree.v1.unreadable`.
- Keep existing `habitTree.v1` data and old backups loading. New fields are optional, and `valid()` accepts their absence.
- When you add a field, update `valid()`. It guards both load and import: too loose and a bad backup breaks the app, too strict and real data gets set aside.
- Past earnings do not change when a habit's value changes. Read values with `valueOn(habit, day)`, never `habit.value`, for anything tied to a date.
- A monthly bonus is a ceiling, never exceeded. `bonusTo()` applies the cap. The running total is rounded to the cent and a check-off pays the difference, so payouts are whole cents, differ by a cent at most, and add up to the month's amount. A rate that is not a whole number of cents is shown with "~".
- A committed month changes only through another commit. Adding, pausing, or editing an item never moves another item's pay.
- Inactive habits never count against the user: they have no status, no due count, and no bonus.
- A first visit starts empty. All data stays in the visitor's own browser.
- Keep personal data out of the repository. `starter.json` is ignored by git, and GitHub Pages is public.
- Use `ask()` for dialogs, never `alert()` or `confirm()`. The claude.ai preview blocks them.
- Archive, never delete. A completed habit counts on its day even after it or its group is archived, so day totals and the all-time total agree.
- Build day keys with `dkey()`, never `toISOString()`. Keys are local dates; UTC moves evening check-offs to the next day.
- Past days are locked until the user unlocks that one day. Changing day locks it again.
- When any app file changes, bump `VERSION` in `sw.js` and the matching `?v=` numbers in `sw.js` and `index.html`. Without them, a phone can load the new page with the old code. Add new app files to `FILES`, or they are missing offline.
- Touch only caches that start with `habit-tree-`. Other projects on the same `github.io` address share the origin.
- Escape user text with `esc()`. The UI is built from HTML strings.

## Verify a change

```
pip install playwright
playwright install chromium
python tests/test_app.py
```

To run some tests only, add parts of their names: `python tests/test_app.py bonus status`.

Add a test for each behavior change. The suite uses Chromium only, so check layout and install behavior on a phone.

The service worker registers on https only. Local runs do not use it unless a test registers it.

## Data

```
{ v: 1, sample: bool, title?, about?, finance?, tolerance?, paid?, plans?, drafts?, budget?,
  groups:   [{ id, name, order, archived, parent?, archivedOn?, about?, areas?: [{ name, about? }] }],
  habits:   [{ id, name, groupId, value, order, archived, created, archivedOn?, past?,
               kind?, cadence?, spans?, bonus?, area?, about?, code?, due?, follows?, tasks?, finished?, priority?, boost? }],
  log:      { "YYYY-MM-DD": [habitId, ...] },
  reports?: { "YYYY-MM-DD": { habitId: { note?, pct? } } } }
```

- `kind`: `"okr"` is a project, done or not, with an optional list of tasks. Without it, the habit is a KPI that gets checked off.
- `tasks`: `[{ id, name, from, done?, gone? }]`. Each date is the day a task was added, done, or removed, so past days show the list as it was.
- `finished`: the day a project was marked complete, or `""` once reopened. Without it, an old `pct` report of 100 means complete. No other use of `pct` in reports remains; keep the stored values.
- `cadence`: `daily` (the default), `weekly`, `biweekly`, or `monthly`. Weeks start on Sunday. Only the first check-off in a period counts toward a bonus.
- `spans`: when the habit was active, as `{ from, to? }`. Without it, active since `created`. An empty list means never active.
- `bonus`: `{ "YYYY-MM": { amount, pct } }` or `{ amount, days }`. `amount` is the most a month can pay. It is reached at `pct` percent of the month, or at `days` times. The rate is `amount` divided by that count.
- `log`: check-offs by day. For an OKR, an entry means it was worked on that day, not finished.
- `follows`: the habit to finish before this one starts. Finishing it offers to activate this one.
- `value`: older field, dollars per day. The form shows it only for habits that already have one.
- `past`: earlier values, oldest first, as `{ to, value }`. `to` is the last day that value applied.
- `archivedOn`: first day the item is hidden. Items archived before this field existed do not have it.

- `finance`: false hides every dollar amount. Amounts stay in the data and still set each habit's goal, and saving a form must not clear them. Travels with a backup.
- `title`: the plan's name, set in Settings. It is the page title, the tree's base node, and the name an iPhone offers when adding to the home screen. "Habit Tree" if missing.
- `tolerance`: the older, app-wide percent of a month that can be missed while still reaching the full amount, 10 if missing. Each plan now holds its own, and `tolerance(month)` reads the latest one. Habits with their own goal keep it.
- `plans`: `{ "YYYY-MM": { amount?, tolerance, items: { habitId: parts }, on } }`, one for each month committed to. `parts` is 1 low, 2 medium, 3 high, or 4.5 boosted. `commit()` splits the amount by parts, to the cent, and stores each result in the item's `bonus` for that month. `amount` is missing when finance mode was off.
- From the first plan on, a month without a plan pays nothing (`bonusOn()`). Committing later counts what was already done. Months before the first plan keep the amounts older versions stored.
- `drafts`: `{ "YYYY-MM": { amount?, tolerance?, parts?, add?, out? } }`, only what differs from the plan, or from the month before if there is no plan. `draftOf()` puts it together. A draft counts for nothing until it is committed.
- `budget`: older field, one total split again on every save. `migrate()` turns it into a plan for its last month and leaves the amounts as they are.
- Projects share the total too. A project's part is split over the tasks on its list that month (`monthTasks()`), leaving out tasks finished earlier, and tolerance does not apply. Without tasks, marking it complete pays the whole part. A project with nothing left to do is left out of a new plan.
- How Amounts Are Calculated, in Month, explains the method with a live example. Keep it true when the method changes.
- `priority`: 1 low, 2 medium (the default), 3 high. It is where the next draft starts, and committing updates it. Nobody types an amount for a single item.
- `boost`: older field, read only by `migrate()`. A boost now lives in the plan's `items` as 4.5 parts, 1.5 times high, and is not carried to the next month. The limit is two items, or 15% of the plan if that is more.
- `paid`: `{ "YYYY-MM": { amount, on } }`, the months marked as paid out. If a month earns more afterward, the difference shows as still to pay.
- `sample`: true only in data from versions that started with sample habits. Settings still offers to clear it.

## Status

`status()` works it out for the day on screen:

- KPIs go by misses in a row: none is on track (blue), one is at risk (orange), and two or more is off track (red). A miss is a full day, week, two weeks, or month. The current one is not a miss until it ends, and checking it off turns the item blue at once.
- Groups take the average of what is inside.
- OKR: "In progress" without a due date. With one, on track until 7 days before it, then at risk, and off track once it passes.

## Design rules

- Four views: Today, Month, Progress, and Settings. The tabs run along the bottom on a phone and beside the title from 960 px. The title, bell, +, and light or dark stay pinned at the top.
- Today: the day's two bars, then the checklist or the tree. A phone switches between them, saved in `habitTree.view`. A wide screen shows both.
- Month: this month and the next, and up to two finished months that were used without a plan. Total, items, priorities, boosts, and tolerance are all set here and nowhere else, then committed to. The button stays in reach. The screen says who starts, who is paused, and what earned money would change before anything is committed.
- Progress: the month's bars, Activity with its weekly line, and links to Payouts, Days You Miss Most, and All Time.
- Everyday words only: Habit and Project, never KPI or OKR, on screen. The stored `kind` stays `"okr"`.
- The checklist has three parts: Daily, Weekly and Monthly, and Projects, in the tree's order. A part with nothing in it is left out. The links in Progress open Today at their part.
- Notifications open from a bell, which is left of the other icons and there only while something waits. There are four kinds: plan a month (this one, the next in the last week of this one, or a finished one used without a plan), pay yourself for finished months, back up (a week after the first check-off, then every 30 days), and new features (`NEWS`). Each goes away once handled. Not Now hides one for 7 days. What was hidden and the last backup are saved on the device, in `habitTree.notices` and `habitTree.backed`.
- Payouts opens from the month's money bar in Progress.
- Days You Miss Most has its own link under Activity. It counts daily habits only, up to yesterday.
- The bell reminds about every unpaid month in the past year. It cannot reach a phone while the app is closed.
- + opens a short form for a habit or project: name, group, how often, and priority, with the rest under More Options. A project takes its tasks there. The first item names its group in the same form. Manage Habits and Groups, under the checklist, is for editing, reordering, and archiving.
- An item added to a committed month is active at once but earns nothing until it is added to the plan. Its panel offers that.
- Notes save as they are typed. The item's panel lists earlier ones under the box, newest first.
- The theme is saved in `habitTree.theme`, never in a backup. Without a theme, the app follows the device. Only the icon changes it, and switching back to the device's own look follows the device again.
- The weekly line shows Done (habit check-offs) or Earned, opens on Done, and shows only Done with finance mode off. The choice is saved in `habitTree.line`.
- Activity and the weekly line share one card and one scroll, and cover the past year: this week and the 52 before it. Each point on the line sits under its week's column, so both use the same grid columns. This week's point is hollow. Tapping a week shows its amount in the heading. See All Time opens both in a sheet, from the first check-off on, where January is labeled with its year. Activity scrolls sideways on a phone, without a scroll bar, and opens on this week. A thin line outlines each month. Squares have four levels: blank, up to a third done, up to two thirds, and more.
- Every tap redraws the page, so keep it fast with years of history. Date math is remembered with `memo()`.
- `pick()` draws every row of choices: views of Today, months, tolerance, the weekly line, finance mode, and the tree's filter. The tree opens on Active, or on All while nothing is active.
- The top card keeps the same height on every day. Add no row that depends on the day.
- Today has two bars: daily habits done and money today. Progress has three: money this month, longer cadences kept this month, and projects finished.
- A week, 2 weeks, or month counts once, toward the month that holds most of its days (`home()`), and stays open until it ends. Money follows the same rule.
- A past day shows progress, notes, and totals as of that day. Names, cadence, and due dates are not kept by date, so edits to them change past days too.
- Sheets come down from the top, because the phone keyboard covers the bottom. They shrink to fit above it.
- The calendar is always six weeks tall, so its arrows stay put.
- The count bars have one segment per thing to do: a habit today, a week or month kept, or a project task. Each is filled or not, from the left, with even gaps and no grouping, up to 40. A project without tasks counts as one. The money bars stay solid.
- A full bar shows a check, and filling it plays a shine. Filling the daily count, the month's habits, the projects, or the month's money opens a popover with the streak, a few figures, and a button to Progress. The view never changes by itself. One popover covers everything a tap completes. Each goal shows it once, per day or per month, tracked on the device in `habitTree.cheered`. There is no confetti. Reduced motion turns the animation off.
- The Today list shows what each habit pays when checked off, or what it paid. Past the month's full amount, that is $0.00.
- "Due soon" means still open with 2 days left in the week, 3 in the 2 weeks, 5 in the month, or 7 before an OKR's due date.

- A project's tasks are smaller nodes below it, in the tree and in Today. Tasks finished in an earlier month show only in the project's panel.
- The tree has at most four layers, counting the plan's name. Groups hold items or other groups, one level deep (`parent`). KPIs and projects never hold groups. A project's tasks are the fourth layer, so a project in an inner group shows its count and lists its tasks only in Today and its panel.
- Items in a group run by cadence, then projects, then inactive ones. A cadence other than daily shows beside the name.
- Text links are muted and plain. Underline only links inside a sentence or message.
- In the tree, circles are habits, diamonds are projects, color is status, a filled node is done, and small gray nodes are inactive.
- Below 960 px, the tree is indented and nodes open in the sheet. From 960 px, it runs left to right and nodes open in a side panel, which is there only while something is open.

- Type sizes: 13, 15, 17, 22 px. Form inputs are 16 px.
- Spacing: the `--s1` to `--s5` variables only.
- Labels left, values right. Stack fields that hold more than one value.
- Show every dollar amount to the cent.
- Title case for noun labels.
- No clutter. Prefer removing an element to adding one.

## Conventions

- Change files on a new branch and merge it. Never commit directly to `main`.
- camelCase in JavaScript, snake_case elsewhere.
- American spelling. No em dashes in any text.
- Keep it DRY and simple. Do not add a framework, a build step, or a runtime dependency.

## Open items

- Undecided: whether the edit form gets a "Fix Past Days Too" option. A mistyped value cannot be corrected for earlier days today.
- Known gap: a past day with no habits shows empty groups and no explanation.
