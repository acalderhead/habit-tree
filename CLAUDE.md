# Habit Tree

Personal, mobile-first habit tracker. Static PWA on GitHub Pages: no build step, no dependencies, no backend. See [README.md](README.md) for the file list and publishing steps.

[IDEAS.md](IDEAS.md) is the owner's running list. Add new ideas to it when they come up, and build one only when asked.

## Invariants

- Never overwrite stored data you could not read. `localStorage` is the only copy, so `load()` sets unreadable data aside under `habitTree.v1.unreadable`.
- Keep existing `habitTree.v1` data and old backups loading. New fields are optional, and `valid()` accepts their absence.
- When you add a field, update `valid()`. It guards both load and import: too loose and a bad backup breaks the app, too strict and real data gets set aside.
- Past earnings do not change when a habit's value changes. Read values with `valueOn(habit, day)`, never `habit.value`, for anything tied to a date.
- A monthly bonus is a ceiling, never exceeded. `bonusTo()` applies the cap. The running total is rounded to the cent and a check-off pays the difference, so payouts are whole cents, differ by a cent at most, and add up to the month's amount. A rate that is not a whole number of cents is shown with "~". A new amount is stored under the current month, so earlier months keep theirs.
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
{ v: 1, sample: bool, title?, about?, finance?, tolerance?, paid?, budget?,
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
- `tolerance`: percent of a month that can be missed while still reaching the full amount, 10 if missing. Changing it moves habits still on the old goal, from the current month on. Habits with their own goal keep it.
- `budget`: `{ amount, through }`, the total for a month and the last month it was split for. `allocate()` runs on every save and splits the total across the month's habits by priority, to the cent. The results are stored in each `bonus`, so past months never change. Habits that start later this month share it too, and a paused habit keeps its part for the month if it was done. Without `budget`, amounts set on each habit in older versions still apply. With finance mode on and no amounts, a notification asks for one.
- Projects share the total too. A project's part is split over the tasks on its list that month (`monthTasks()`), leaving out tasks finished earlier, and tolerance does not apply. Without tasks, marking it complete pays the whole part. A project with nothing left to do takes no part.
- How Amounts Are Calculated, in the Monthly Amount sheet, explains the method with a live example. Keep it true when the method changes.
- `priority`: 1 low, 2 medium (the default), 3 high. High gets three parts of the total, medium two, low one. Nobody types an amount for a single item.
- `boost`: the one month (`"YYYY-MM"`) in which the item counts as 4.5 parts, 1.5 times high. `priority` stays as it was and applies again afterward. A notification says when boosts have ended. The limit is two items, or 15% of the items sharing the total if that is more. It is checked when a boost is added, so a boost already set stays if the plan shrinks.
- `paid`: `{ "YYYY-MM": { amount, on } }`, the months marked as paid out. If a month earns more afterward, the difference shows as still to pay.
- `sample`: true only in data from versions that started with sample habits. Settings still offers to clear it.

## Status

`status()` works it out for the day on screen:

- KPIs go by misses in a row: none is on track (blue), one is at risk (orange), and two or more is off track (red). A miss is a full day, week, two weeks, or month. The current one is not a miss until it ends, and checking it off turns the item blue at once.
- Groups take the average of what is inside.
- OKR: "In progress" without a due date. With one, on track until 7 days before it, then at risk, and off track once it passes.

## Design rules

- Page order: progress card, Today, Activity with its weekly line, tree. The page is one scroll, with no separate views.
- Today shows one kind at a time: Day, Month (longer cadences), or Projects, in the tree's order. It opens on Day. Its title follows the choice: Today or the weekday, the month's name, or Projects. The Month and Projects links on the top card switch it and scroll to it.
- Notifications open from a bell, which is left of the other icons and there only while something waits. There are five kinds: set a monthly amount, pay yourself for finished months, choose new boosts, back up (a week after the first check-off, then every 30 days), and new features (`NEWS`). Each goes away once handled. Not Now hides one for 7 days. What was hidden and the last backup are saved on the device, in `habitTree.notices` and `habitTree.backed`.
- Payouts opens from the month's name on the top card.
- Days You Miss Most has its own link under Activity. It counts daily habits only, up to yesterday.
- The bell reminds about every unpaid month in the past year. It cannot reach a phone while the app is closed.
- The icons along the top are Manage, light or dark, and Settings, in that order. Adding an item is inside Manage. Backups are inside Settings.
- The theme is saved in `habitTree.theme`, never in a backup. Without a theme, the app follows the device. Only the icon changes it, and switching back to the device's own look follows the device again.
- The weekly line shows Done (habit check-offs) or Earned, opens on Done, and shows only Done with finance mode off. The choice is saved in `habitTree.line`.
- Activity and the weekly line share one card and one scroll, and cover the past year: this week and the 52 before it. Each point on the line sits under its week's column, so both use the same grid columns. This week's point is hollow. Tapping a week shows its amount in the heading. See All Time opens both in a sheet, from the first check-off on, where January is labeled with its year. Activity scrolls sideways on a phone, without a scroll bar, and opens on this week. A thin line outlines each month. Squares have four levels: blank, up to a third done, up to two thirds, and more.
- Every tap redraws the page, so keep it fast with years of history. Date math is remembered with `memo()`.
- `pick()` draws every row of choices: the Today card, the weekly line, finance mode, and the tree's filter. The tree opens on Active, or on All while nothing is active.
- The top card keeps the same height on every day. Add no row that depends on the day.
- The card has five bars: daily habits done today, money today, longer cadences kept this month, projects (OKRs) finished, and money this month.
- A week, 2 weeks, or month counts once, toward the month that holds most of its days (`home()`), and stays open until it ends. Money follows the same rule.
- A past day shows progress, notes, and totals as of that day. Names, cadence, and due dates are not kept by date, so edits to them change past days too.
- Sheets come down from the top, because the phone keyboard covers the bottom. They shrink to fit above it.
- The calendar is always six weeks tall, so its arrows stay put.
- The count bars have one segment per thing to do: a habit today, a week or month kept, or a project task. Each is filled or not, from the left, with even gaps and no grouping, up to 40. A project without tasks counts as one. The money bars stay solid.
- A full bar shows a check, and filling it plays a shine. Filling the daily count, the month's habits, the projects, or the month's money opens a popover with the streak and a few figures. One popover covers everything a tap completes. Each goal shows it once, per day or per month, tracked on the device in `habitTree.cheered`. There is no confetti. Reduced motion turns the animation off.
- The Today list shows what each habit pays when checked off, or what it paid. Past the month's full amount, that is $0.00.
- "Due soon" means still open with 2 days left in the week, 3 in the 2 weeks, 5 in the month, or 7 before an OKR's due date.

- A project's tasks are smaller nodes below it, in the tree and in Today. Tasks finished in an earlier month show only in the project's panel.
- The tree has at most four layers, counting the plan's name. Groups hold items or other groups, one level deep (`parent`). KPIs and projects never hold groups. A project's tasks are the fourth layer, so a project in an inner group shows its count and lists its tasks only in Today and its panel.
- Items in a group run by cadence, then projects, then inactive ones. A cadence other than daily shows beside the name.
- Text links are muted and plain. Underline only links inside a sentence or message.
- In the tree, circles are KPIs, diamonds are OKRs, color is status, a filled node is done, and small gray nodes are inactive.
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
