# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## To settle in the redesign

The new look went live on 2027-01-02 as version 37. Punch Card, Plan, and the Dashboard are approved, along with the page each item opens. Settings is approved apart from its help pages, below.

The order from here: set up sign-in and storage, go through the ideas below and choose which ones the first version needs, build those, finish How It Works and About, run the simulated users, test on a phone, review the code, then release the first numbered version. Ideas left for later become [GitHub issues](https://github.com/acalderhead/habit-investor/issues).

- **The new feature date.** A new feature's notification shows for 30 days from the day set in `NEWS`. Set that day when the version goes live, or nobody sees it.
- **How It Works and About.** Both are drafts. Leave them until sign-in and storage work, possibly until beta testing, and finish them before the simulated users.
- **Anything else.** Look over Plan once more for what this list misses.

## Before going live

The last two steps, in this order, so the code that gets reviewed is the code that ships.

- **Simulated users.** Claude plays a few different people using the app over a couple of simulated months and writes down each one's thoughts as they go: what they want to do, what did not work as expected, and what they try next. Look for problems people get past on their own over time, problems they never get past, and anything that takes too many taps. Fix what it finds.
- **Code review.** The owner reads every file before the first numbered version goes live.

### Beta testing on a phone

The tests only simulate touch in Chromium, so these need a real phone. Add to the list whenever something can't be checked any other way.

Start with the backup, because it protects everything after it.

Your data:

- **Sharing a backup.** Settings, Share Backup, then save it to Files or Drive. Open the file and check that it has text in it.
- **Exporting a backup.** On an iPhone, try it from the home screen app. It may open the file instead of saving it, or do nothing.
- **Importing a backup.** Import the file you shared, which ends in .txt, and the exported one, which ends in .json. Both should be selectable.
- **Exporting the spreadsheet.** The share menu opens, and the file opens in Sheets or Excel.
- **Keeping the data on an iPhone.** Safari can delete a site's data after 7 days without a visit. An app on the home screen should not have that limit. Leave the installed app unopened for more than a week, then check that everything is still there.

Installing and updating:

- **Installing.** Add the app to the home screen on both an iPhone and an Android phone, then check the icon, the name, and the layout.
- **No connection.** Turn on airplane mode, then open the app and punch something. It is still there after closing and opening the app.
- **Updating.** Leave the app open in the background while a new version goes live, then come back to it. It reloads by itself, but never while a form or popover is open.
- **A new day.** Leave it open overnight. In the morning it shows the new day.

Layout:

- **The notch and the home bar.** Nothing sits under either one, at the top or behind the tabs.
- **The keyboard.** Type in a habit's name, a note, the plan's total, and the search. The field stays in view, the page doesn't zoom, and the bottom button doesn't cover it.
- **Large text.** Raise the phone's text size, then check that nothing is cut off.
- **Dark mode.** With Match Device on, switch the phone between light and dark.

Touch:

- **Punching.** Circles respond to the first tap, and scrolling never punches one by accident.
- **Reordering.** Drag the dots in All Items, including to the top and bottom edges. The page scrolls only when it should.
- **Scrolling in popovers.** The page behind a popover stays still.
- **Popovers in the middle.** Open and close the streak. It fades in over a dim, blurred page and fades back out. An older phone may show and hide it at once, which is fine.
- **Android's back gesture.** Try it on an open item, a form, and a popover. Note what it does, because it may leave the app.
- **Tapping away in Trends.** Tap a week in By Week, then tap blank space or plain text. The crosshair goes away and the note returns to its default. Try this on an iPhone first, because iPhones can ignore taps on anything that isn't a button.
- **Scrolling with a week held.** Scroll up, down, and sideways. The week stays held, because only a tap lets go.
- **Hitting the right week.** Each week is a narrow target. Check that a finger lands on the one it meant to.

## Open

- **Guided tour.** On first use, a popover highlights one icon or card at a time and explains it. Build it near the end of the first final draft, once the other screens are done, since each change to a screen changes the tour. It can be left at any point. However it ends, finished or left early, the last step shows where to find it again: in Settings, under Help. While it runs, the screens show sample data, so a new person sees what the app looks like once it is in use. The sample never mixes with their own data and is gone when the tour ends.
- **Start from sample data.** Offer a ready set of habits, groups, and a project that a new person can keep and change, instead of starting empty. Undecided: whether the guided tour's sample could be the same one, and whether it comes with any history.
- **Keep the row of views in sight.** Punch Card, Plan, and the Dashboard each have a row of views under the date, which scrolls away. Keep it at the top of the screen while scrolling. Quick to add and quick to remove, so try it once more of the app is settled. Moving the row to the bottom, above the tabs, was considered and turned down: it is easier to mistap, takes space from every screen, and would come and go, since Settings has no views.
- **Achievements page.** Collect milestones in one place, such as streaks, first steps from the guided tour (adding a first item, for example), and others still to be chosen. The goal popover already shows streaks and totals, so the page could keep a record of those moments.
- **Retire or rethink suggestions.** When a habit has met its goal three months in a row, suggest retiring it. When one is missed consistently, suggest a new approach to the goal. The next month's draft, in Plan, is the natural place for both. Undecided: how many misses count as consistent.
- **Easter egg.** Hide a small surprise in the app. What it is and how to find it are still to be decided.
- **Settle on releases.** Once the design settles, move to numbered versions, with one branch per change and a short list of what changed. Work already happens on its own branch, and the live site changes only on request. The version number today is internal and shows only in About.
- **Items that count either way.** Let one item be met by any of several things, so doing this, that, or both counts toward it.
- **Set an amount by hand.** Type what one item can pay in a month, in place of the amount its weight gives it. Undecided: whether the other items share what is left, so the month still adds up to its total, or the total changes.
- **Smoother transitions between views.** Moving between tabs and views is an instant swap today. Improve how one gives way to the next.
- **When the goal popover appears.** It's now the same popover as the streak, with its own note. Rethink what opens it: today it's finishing the daily habits, the weekly and monthly ones, every project, or the month's full amount.
- **Devlog.** A list of what changed in each version, kept in the app. It was turned down at first, because it adds little for someone new. It's back because a new feature's notification closes once it's opened, and nothing else keeps a record of it.
- **Guide sections for new features.** Once How It Works is rewritten, a new feature's notification could open the section that explains it instead of the feature itself.
- **Typography recap.** Review every type style and size in the app, then cut and even them out.
- **Monthly picks for project tasks.** Choose which tasks to finish each month, so the projects bar counts only those. Tasks not finished ask whether to carry over.
- **Feedback and bug reports.** One place, such as a link in Settings, to send the creator a suggestion or report a bug by email. A bug report could fill in the app version, the device, and the screen it happened on, and never the person's habits or amounts. The person sees everything before it is sent. The Cloudflare Worker planned for accounts passes the message on, which keeps the address private, so this waits for it.
- **Accounts and sync.** These three depend on each other, and together they end the rule that data stays on the device. A backup file is the only way to move data today.
  - Google sign-in (OAuth), so each person sees only their own data.
  - Storage on Cloudflare: a Worker as the service, with its D1 database. Decided for a small group of more than 20 people, because it covers storage, the API, and scheduled reminders, and its free plan stops at the limits instead of charging. The app cannot hold database keys safely in public code, so it talks only to the Worker. Do not start until the app is finalized, because the data model may still change. Revisit the design if the group grows well past that.
  - Notifications, once data is stored in the cloud. Reword the backup one and change when it shows, because it says the data is only on this device. It should show only when syncing has failed for a few days. Check About and How It Works for the same claim.
  - An invite list, so only approved people can sign in. The app keeps working offline, and backup files stay.
  - A privacy note, and a way for people to delete their account and data, since this would hold other people's habits.
  - Reminders on the phone while the app is closed, such as an unpaid month. A web app can only send these through a server. For now, the bell shows them when the app is opened.
  - An API for updates, so other tools can read the plan or check items off. Undecided: which tools, and whether they can change data or only read it.

## Decided against

- **List of planned improvements in the app.** It adds nothing for the person using it, even someone new. Requests can go in [GitHub issues](https://github.com/acalderhead/habit-investor/issues).
