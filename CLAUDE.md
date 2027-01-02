# Habit Investor

Personal, mobile-first habit tracker, styled as a punch card. The storage keys and the caches keep the older name, Habit Tree, because renaming them would lose what is stored. Static PWA on GitHub Pages: no build step, no dependencies, no backend. See [README.md](README.md) for the file list and publishing steps.

[IDEAS.md](IDEAS.md) is the owner's running list. Add new ideas to it when they come up, and build one only when asked.

## Invariants

- Never overwrite stored data you could not read. `localStorage` is the only copy, so `load()` sets unreadable data aside under `habitTree.v1.unreadable`.
- Keep existing `habitTree.v1` data and old backups loading. New fields are optional, and `valid()` accepts their absence.
- When you add a field, update `valid()`. It guards both load and import: too loose and a bad backup breaks the app, too strict and real data gets set aside.
- Past earnings do not change when a habit's value changes. Read values with `valueOn(habit, day)`, never `habit.value`, for anything tied to a date.
- A monthly bonus is a ceiling, never exceeded. `bonusTo()` applies the cap. The running total is rounded to the cent and a check-off pays the difference, so payouts are whole cents, differ by a cent at most, and add up to the month's amount. A rate that is not a whole number of cents is shown with "~".
- A committed month changes only through another commit, and only as its rules allow (see Commitments). Adding or editing an item never moves another item's pay.
- A paid month is history. Its days, notes, and finished tasks cannot be edited. Marking it paid can be undone for 3 days (`undoUntil()`), in case it was a mistake, and never after that. `refuse()` guards the check-offs. A month can be paid once its last week has ended (`closesOn()`), after a question.
- An amount already committed is never split again by a newer method. `draftOf()` shows the stored amounts until something in the draft changes.
- Inactive habits never count against the user: they have no status, no due count, and no bonus.
- A first visit starts empty. All data stays in the visitor's own browser.
- Keep personal data out of the repository. `starter.json` is ignored by git, and GitHub Pages is public.
- Use `ask()` for dialogs, never `alert()` or `confirm()`. The claude.ai preview blocks them.
- Archive anything with history. Delete is offered only when nothing would be lost: no check-offs, notes, or finished tasks, and in no finished month's plan (`untouched()`), and for a group only when it is empty. A completed habit counts on its day even after it or its group is archived, so day totals and the all-time total agree.
- Build day keys with `dkey()`, never `toISOString()`. Keys are local dates; UTC moves evening check-offs to the next day.
- Past days are locked until the user unlocks that one day. Changing day locks it again.
- When any app file changes, bump `VERSION` in `sw.js` and the matching numbers: `?v=` in `sw.js` and `index.html`, and `VERSION` in `app.js`, which About shows. Without them, a phone can load the new page with the old code. Add new app files to `FILES`, or they are missing offline.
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
{ v: 1, sample: bool, mixed?, me?, title?, about?, finance?, paid?, plans?, drafts?, scale?, budget?,
  groups:   [{ id, name, order, archived, parent?, archivedOn?, about?, areas?: [{ name, about? }] }],
  habits:   [{ id, name, groupId, value, order, archived, created, archivedOn?, past?,
               kind?, cadence?, was?, next?, spans?, bonus?, area?, about?, code?, due?, follows?, tasks?, finished?, priority?, boost? }],
  log:      { "YYYY-MM-DD": [habitId, ...] },
  reports?: { "YYYY-MM-DD": { habitId: { note?, pct? } } } }
```

- `kind`: `"okr"` is a project, done or not, with an optional list of tasks. Without it, the habit is a KPI that gets checked off.
- `tasks`: `[{ id, name, from, done?, gone? }]`. Each date is the day a task was added, done, or removed, so past days show the list as it was.
- `finished`: the day a project was marked complete, or `""` once reopened. Without it, an old `pct` report of 100 means complete. No other use of `pct` in reports remains; keep the stored values.
- `cadence`: `daily` (the default), `weekly`, `biweekly`, or `monthly`. Weeks start on Sunday. Only the first check-off in a period counts toward a bonus. Read it with `cadence(habit, day)` for anything tied to a date.
- `was`, `next`: how often an item was due before, as `[{ cadence, to }]`, and a change that waits for next month, as `{ cadence, from }`. An item in a committed month changes how often at the start of the next one.
- `due`: the last day of the month a project is due. People choose a month, never a day. Older data can hold any day.
- `mixed`: true once a group's items and subgroups share one `order`. `migrate()` numbers older data once.
- `spans`: when the habit was active, as `{ from, to? }`. Without it, active since `created`. An empty list means never active. An item with nothing running or planned is an idea (`isIdea()`).
- `bonus`: `{ "YYYY-MM": { amount } }`. `amount` is the most a month can pay. It is reached once the item is done as often as the month allows, less its allowed misses. `migrate()` drops the older `pct` and `days`, which gave an item a goal of its own.
- `log`: check-offs by day. For an OKR, an entry means it was worked on that day, not finished.
- `follows`: the project this one comes after. Each has at most one before it and one after it (`canFollow()`), so the order is a single line. It never blocks anything: the next one can start early.
- `value`: older field, dollars per day. Nothing shows or edits it.
- `past`: earlier values, oldest first, as `{ to, value }`. `to` is the last day that value applied.
- `archivedOn`: first day the item is hidden. Items archived before this field existed do not have it.

- `finance`: false hides every dollar amount. Amounts stay in the data and still set each habit's goal, and saving a form must not clear them. Travels with a backup.
- `me`: the preferred name. It greets the user in the goal popover and nowhere else. Travels with a backup.
- `title`, `about`: older fields, a name and a description for the plan. Nothing shows or edits them, but they stay in the data and in backups.
- `misses`: `{ daily: 0 to 5, weekly: 0 or 1 }`, on each plan: how often each daily and each weekly habit can be missed while still earning its full amount. The usual is 3 and 0, and a month without its own follows the plan before it. Anything less often than weekly, and projects, gets none. The older percent, `tolerance`, is turned into misses by `migrate()` and then removed.
- `plans`: `{ "YYYY-MM": { amount?, misses, items: { habitId: parts }, on, from?, until?, fixed?, changed?, gone?, spare?, steps?, tasks? } }`, one for each month committed to. Commitments explains the optional ones. `parts` is the item's weight, 1, 2, or 4, or 1.5 times that if boosted: 1.5, 3, or 6. 0 means it is only tracked (`onlyTracked()`). `commit()` splits the amount by parts, to the cent, and stores each result in the item's `bonus` for that month. `amount` is missing when finance mode was off.
- A month without a plan pays nothing (`bonusOn()`). Older versions paid months without one, so `migrate()` turns those into plans once, with the amounts they had.
- `scale`: 2 once plans use the weights above. Before that, 3 parts was high and 4.5 was boosted. `migrate()` turns those into 4 and 6, and leaves the amounts as they are.
- `drafts`: `{ "YYYY-MM": { amount?, misses?, parts?, add?, out?, fix? } }`, only what differs from the plan, or from the month before if there is no plan. `draftOf()` puts it together. A draft counts for nothing until it is committed. `fix` means the month's plan fix is in use.
- `budget`: older field, one total split again on every save. `migrate()` turns it into a plan for its last month and leaves the amounts as they are.
- Projects share the total too. A project's part is split over the tasks on its list that month (`monthTasks()`), leaving out tasks finished earlier, and no misses are allowed. Without tasks, marking it complete pays the whole part. A project with nothing left to do is left out of a new plan.
- How Money Is Split, behind the ? in Plan, explains the method with a live example. Keep it true when the method changes.
- `priority`: the weight someone chose for the item, 0, 1, 2, or 4. Without one, the weight follows how often it is due: 1 for daily, 2 for weekly, and 4 for anything else (`weightOf()`). It is where the next draft starts, and committing updates it. A 3 is an old high. Nobody types an amount for a single item.
- `boost`: older field, read only by `migrate()`. A boost now lives in the plan's `items` and is not carried to the next month. The limit is always two a month. Months committed with more keep them.
- `paid`: `{ "YYYY-MM": { amount, on } }`, the months marked as paid out. A month paid by an older version, which earned more afterward, still shows the difference as to pay.
- `sample`: true only in data from versions that started with sample habits. Settings still offers to clear it.

### Commitments

| When the month is committed to | What counts | Free changes until |
|---|---|---|
| From 3 days before it starts | The whole month | The end of the 3rd |
| 1st through 3rd | The whole month, earlier days included | The end of the 3rd |
| 4th or later | That day on, and any week or month still open then | Midnight that day |
| After it ends | It can't be committed to | |

`phase(m)` says where a month stands: `new`, `free`, `fix`, `locked`, or `over`.

- Once locked, the total, misses, weights, and boosts stay as they are. An item can still be added, at 0×, so it is only tracked until the next month. That is free and never uses the fix.
- An item taken out keeps what it earned. What it could still have earned is split among the rest, and what it had already missed is lost. `gone` keeps its parts, and each `steps` entry records one such split.
- An item put back gets its old weight, and the days it was out are misses.
- One fix a month unlocks everything and recalculates the month from the plan's start. `fixed` is the day it was used.
- The project after a finished one can join a locked month as a free fix (`joining()`). The month is recalculated like any fix, but only the new project's weight can change, its start is that day, and the month's own fix is left. The draft lists it in `free`, and `kept` holds what else was waiting.
- `from` is the first day that counts, after a late commit. `until` is the last free day. Older plans have no `until`, so read it with `lastFree()`.
- `tasks` lists the project tasks that pay. One added after the free days is only tracked.
- A plan committed to with Finance Mode off has no amount, and never locks.

The rules were tested against a separate calculation and random plans. Change them only with the owner.

## Status

`status()` works it out for the day on screen:

- KPIs go by misses in a row: none is on track (blue), one is at risk (orange), and two or more is off track (red). A miss is a full day, week, two weeks, or month. The current one is not a miss until it ends, and checking it off turns the item blue at once.
- Groups take the average of what is inside.
- OKR: "In progress" without a due month. With one, on track until the month's last 7 days, then at risk, and off track once the month ends.

## Design rules

General:

- Four tabs along the bottom, each an icon with its name under it: Punch Card (a punched hole), Plan (a target), Dashboard (a pie with one slice pulled out), and Settings (a gear). All four are round, so they read as one set. A line on top marks the current one. In the code they are `today`, `month`, `progress`, and `settings`. The tab's name and the buttons beside it stay pinned at the top.
- White paper, black ink. Blue is what is done or earned, and nothing else. Orange and red are for misses and due dates. Dark mode uses the same roles.
- One font, Archivo Narrow, in the app as `archivo-narrow.woff2` (Latin letters only, with its license beside it), in five styles: 15 and 17 px, each regular or bold, and 22 px bold.
- Spacing: the `--s1` to `--s5` variables, on a 12 px page margin.
- Nothing jumps. The date or month row, the two rows under it, the toggle, and the column heads sit at the same height on every day, view, month, and tab. A test checks this. Add no row there that comes and goes.
- Names have at most 24 characters and 165 px, so they never wrap. Below 390 px they are 15 px.
- Everyday words only: Habit and Project, never KPI or OKR, on screen. The stored `kind` stays `"okr"`.
- There is no + anywhere. Add is a button in All Items, and an empty list offers to add an item.
- The app is a phone app at every screen size: one centered column, 430 px at most (`--page`), with the tabs the same width. Add no layout for wide screens.
- Anything long enough to read or work in is a view of its own (`PAGES`), not a popover: an item, a group, Notifications, How Money Is Split, How It Works, About, and the forms. A view opens over its tab, shows only an X at the top right, and goes back to the same place in that tab.
- Views go one layer deep. A view never opens a second one on top: a link inside one swaps it, and the X still goes straight to the tab.
- Popovers are for a question, a picker, or a short note. They open in the middle over a dim, blurred page that does not scroll. A note is two lines at most on a phone. `ask()` is every question and message: a title, a gray note, and a button that repeats the title's action. The button is red only when nothing can undo it. A message about something that failed offers the next step when the app has one, `pickBox()` holds the day and month pickers, and `streakBox()` is the streak and every goal.
- The buttons at the top right keep one order on every tab: the tab's own, the bell, then the flame, which never moves.
- A table's title is the first label in its header line.
- No contractions in labels or titles. They are fine in sentences.
- Anything that asks for something says what happened, why it matters, and what to do, and names the action instead of a status.
- Text links are muted and plain. Underline only links inside a sentence or message.
- Labels left, values right. Stack fields that hold more than one value.
- Show every dollar amount to the cent.
- Title case for noun labels.
- No clutter. Prefer removing an element to adding one.
- Every tap redraws the page, so keep it fast with years of history. Date math is remembered with `memo()`.
- `pick()` draws every row of choices. `trees()` draws every list of items.

Lists as trees:

- Each group is a tree, with lines from a name to what is under it: its items and the groups inside it, in one shared order (`inOrder()`). Groups hold other groups one level deep (`parent`). Habits and projects never hold groups.
- A project is a group of its tasks. Tasks finished in an earlier month show only on its page. A project without tasks has one hole, which marks it complete.
- On Punch Card, in Commitment, and in Progress, a name opens its page. In All Items, it opens the page to edit it.

Punch Card:

- The date row: a day back at the far left, the date, a double arrow back to today, and a day forward at the far right. The double arrow shows only away from today, and keeps its space. The date opens a calendar of plain days, always six weeks tall. Nothing goes before the first day (`firstDay()`).
- The toggle comes right after the date, then the bars, then one line on what a tap does. Plan has the same rows.
- Two bars: Earned, then Done, with one segment for each hole on the page. Past 40 holes that bar is plain. Earned is the day's money in Daily, and the month so far in the other views.
- The views: Daily, Weekly (every 2 weeks and monthly too), Projects, and All. The choice is saved in `habitTree.view`. An orange underline marks Weekly or Projects when something in it is due soon, today only.
- Daily shows the week's days so far, and Weekly the 3 weeks before. Today's column is shaded from top to bottom. A run of misses that still counts is orange for one and red for more.
- Pays is what each hole pays, or what it paid. Past the month's full amount, that is $0.00.
- A past day is locked, with gray holes. The pencil at the top right unlocks it, and turns into a check. The line under the bars says so without a second link, and a tap on a gray hole asks whether to edit the day. In a paid month that can still be unlocked, it offers to open Payouts. A lock in the pencil's place means the month is paid, and `paidText()` says whether it can still be unlocked.
- "Due soon" means still open with 2 days left in the week, 3 in the 2 weeks, 5 in the month, or 7 in a project's due month.
- A week, 2 weeks, or month counts once, toward the month that holds most of its days (`home()`), and stays open until it ends. Money follows the same rule.
- A past day shows progress, notes, and totals as of that day. Names and due months are not kept by date, so edits to them show on past days too.

Plan:

- The same rows as Punch Card: the month, back to the first and up to the next, then the toggle between Commitment and All Items, then the total and the misses allowed. The total and the misses allowed have the label at the left and the value at the right with a pencil, edited in place as in Settings (`field()`). The total and misses are not bars.
- A weight of 0× tracks an item without paying for it. It takes no share of the total, and shows no amount and no boost. It is left out of every count, of a complete day, week, or month, and of By Weekday. It is never marked as due soon. Tracked segments come last in the bar, outlined in slate blue (`--track`), and fill from their own left. The hole uses the same color when done, because the app's blue means it counts. A plain `slateblue` is too close to that blue to tell apart. With Finance Mode off, weights do not apply, so every item counts.
- Commitment has the weights 0×, 1×, 2×, and 4×, a check box for Boost, and what each item can pay. The four weights share one gray track, and the chosen one has a round dot, white in dark mode and black in light. It is never blue, which means done. The weights are named only in the header. Boost adds half again to the item's own weight. All six settings pay differently. Weights are never called low, medium, or high, because everything tracked matters.
- Ideas are items waiting to start. One that comes after an open project says so under its name, in All Items.
- Finishing a project offers the one after it, in place of a goal popover. In a locked month it can start now or next month. Otherwise it joins the plan's draft. Nothing starts by itself, and the finished project's page keeps the offer.
- Nothing counts until it is committed. The bar above the tabs says what would be added, tracked, or removed, and what earned money would become. Undo Changes drops the draft.
- A finished month is read only, and shows what each item earned.

All Items, in Plan:

- One list of everything, with a filter for the month, Ideas, and Archived, then search, a filter by how often, Reorder, and Add. A circle puts an item in the month on screen or takes it out. A filled one is committed, and an outline is a change that waits.
- An item whose group is archived is listed under Archived. A group without items shows too, so it can be edited, deleted, or restored.
- Reorder drags items, subgroups, or groups, one level at a time. Arrow keys on the dots do the same.

Adding and editing, one page for both (`itemform` and `groupform`):

- It looks like Settings. Add opens it straight away, with a toggle on top for Habit, Project, or Group. The name and description carry over between them.
- Nothing required is filled in ahead. Name, Group, How Often, and Put It In say Required, and Add says what is missing and opens it.
- An edit is saved as it is made, so there is no Save or Cancel. Something new waits for Add, and leaving it with a name asks first.
- No two items share a name, and no two groups or subgroups do, archived ones included. Capitals and extra spaces make no difference (`taken()`). Open tasks are unique within a project. Imported data is not checked.
- Due Month and Started use the app's own calendar (`calFor()`), never the browser's. Started can't be later than the first month the item was planned for.
- Weight is set only in Commitment.

Dashboard:

- Three views, each for one question: Progress (this month, or an earlier one), Trends (the past year), and Payouts. It opens on Progress. Nothing here changes data except Payouts.
- Progress has up to four bars, Earned, Daily, Weekly, and Projects, and each one filters the list under it. Every row reads name, bar, count, then percent, with the highest percent first. The small % and $ switch changes only the last column, so no row moves. The Daily bar is out of the whole month, and a row is out of what has come due so far.
- Trends stacks By Day, By Week, and By Month in one sideways scroll that opens on this week. They share the same columns, so a week sits under its days. By Weekday is below. All Time appears once there is more than a year of data.
- Each chart has one short phrase in its corner. It answers the chart's question until something is tapped, and then describes that. A tap holds, and a tap anywhere else lets go.
- By Month is two upright blue bars for each month, percent done and dollars earned. Months are evenly spaced, so each pair stays under its own name.
- Shades of one color show a numerical scale, as in By Day, and never separate categories.
- Say what was done or earned, not what was missed.
- Payouts lists the newest 12 months, and older ones fold up under them. They open by themselves while one is unpaid. The circle is at the end of the row, under Paid.

An item's page (`itemView()`), one layout for every tab:

- The top is for the tab it came from: the day in Punch Card, the month's plan in Plan, and the month's progress in Dashboard, where nothing can be changed. The second button differs the same way: Mark Done, or Add and Remove. Dashboard has none.
- Below that it is the same everywhere: By Day and By Month, then Setup and Results side by side, then notes, the three newest first.

Settings:

- The sections, in order: You, Plan, Appearance, Notifications, Help, and Your Data. Each looks like a group in Punch Card, a tree with lines to its rows and the same row heights. Appearance is a toggle, with no lines. Erase All Data is always last. Add no row for something that does not work yet.
- On or off is a square checkbox, black when on. Round holes are only for punching.
- Text that can be typed sits in a locked field that looks plain, with a pencil. Tapping it puts a cursor at the end of the text, with no box and no movement, and the pencil turns into a check. A test compares the pixels.
- The theme is saved in `habitTree.theme`, never in a backup. Without one, the app follows the device. Match Device is the default, and comes last.
- Each kind of notification has its own row with a checkbox. `habitTree.muted` lists the ones that are off. Celebrations off (`habitTree.cheers`) stops the goal popover, not the shine.
- How It Works and About are both drafts to be reviewed. Keep the guide true when a screen changes. About shows the version, what is new, where data is kept, and the font and icon credits.
- An import keeps what it replaced in `habitTree.undo` for 3 days, so it can be undone. Undo sits under Import Backup as a sub-item. Every export and import has its own row, and shows the day it was last used beside the arrow (`habitTree.last-export` and so on). Erasing removes that copy too. It asks once, and its red button counts down three seconds before it works. If there is no room for it, the app says so and asks again.
- Exports save a file. In the claude.ai preview they go through its `downloads` capability, which the artifact has to declare, and copy to the clipboard only if that is missing.
- The spreadsheet is a CSV file with one row for each time a habit was due, misses included, and one for each finished task. Anything still open is left out. Its Earned column adds up to everything earned, and is left out with finance mode off. Text that starts like a formula gets an apostrophe in front.

Messages:

- Notifications open as a view from the bell, which is on every tab. Each row says what happened, why it matters, and what to do, in that order. The word at the right is the action, never a status, and the whole row does it or opens the place to do it.
- A notification stays until it is done. Nothing puts one off or clears it. Opening the view only clears the bell's dot, and a title is bold until then. The day each was last seen is in `habitTree.seen`, and a new dot shows when its `since` is later than that.
- The color says how urgent it is, on the row's line, its action, and the bell's dot, which takes the most urgent unseen one: red for late, orange for something to do, gray for everything else.
- There are four kinds, and each can be turned off in Settings:
  - Commit to a month: from 3 days before it starts. The dot returns on the 1st, 3rd, and 4th, then weekly. Red after the 3rd, except with Finance Mode off.
  - Pay yourself: every finished month still unpaid in the past year. The dot returns weekly. The money moves outside the app, so the note says to pay and the action is Mark Paid.
  - Back up: once a month, after a month ends. The first comes after one whole month of use, and later ones only when the last backup (`habitTree.backed`) is from before the month ended and at least 14 days old. Gray, so it never suggests the data is in danger. `protect()` also asks the browser not to clear the data.
  - New features (`NEWS`), for any part of the app: for 30 days from `on`, the day that version goes live, and only for someone who used the app before then. Opening it closes it. Set `on` when going live, and remove old entries.
- The bell cannot reach a phone while the app is closed.
- Filling a bar plays a shine. Filling the daily count, the month's habits, the projects, or the month's money opens the streak's popover, with only the title and the note changed. The view never changes by itself. One popover covers everything a tap completes, and is named for the biggest goal. Each goal shows it once, per day or per month, tracked on the device in `habitTree.cheered`. There is no confetti. Reduced motion turns the animation off.
- The flame shows the streak: days in a row with at least one check-off of any kind. It fills in By Day's shades as the daily habits get done.
- Notes save as they are typed.

## Conventions

- Change files on a new branch and merge it. Never commit directly to `main`.
- camelCase in JavaScript, snake_case elsewhere.
- American spelling. No em dashes in any text.
- Keep it DRY and simple. Do not add a framework, a build step, or a runtime dependency.
