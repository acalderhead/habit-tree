# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## To settle in the redesign

The new look is in the app on the `design-updates` branch, not on the live site. Punch Card is approved apart from the first item below and the goal popover. Settings is approved apart from its help pages and the erase question, both below. In Plan, the total, the misses, and how often are approved, and the rest is below.

The order from here: finish Plan, review the Dashboard, review the icons along the top and what each opens, update How It Works and About, brainstorm more ideas, build the ones that help or are easy, set up sign-in and storage, run the simulated users, review the code, then go live.

- **Sign off on individual items.** In both Punch Card and Plan. Not reviewed yet.
- **Adding and editing.** One design for both an idea and an item in the plan. Show it more cleanly.
- **All Items and moving an idea into a month.** Approved in a separate mockup and not in the app yet. It covers searching, filtering, sorting, starting weights by how often an item comes around, and the reminder on Punch Card when the month has no plan. Build it once the rest of Plan is settled.
- **Changing the current month.** Decide which edits are allowed and what they do to the commitment, including whether items can join or leave during the month. Weights can be changed after committing. Undecided: what a change does to money already earned.
- **Committing to a month.** Iron out the whole flow: what a commitment locks, what the button and its bar say, how to commit again after a change, and whether that needs to be shown at all. Include how amounts are worked out when the first commitment comes partway through a month.
- **How It Works and About.** Both are drafts. Review them once they are better written.
- **The erase question.** Review its popover beside the app's other questions, such as archiving, importing, and marking a month as paid, so they all look and work alike.
- **Anything else.** Look over Plan once more for what this list misses.

## Before going live

The last two steps, in this order, so the code that gets reviewed is the code that ships.

- **Simulated users.** Claude plays a few different people using the app over a couple of simulated months and writes down each one's thoughts as they go: what they want to do, what did not work as expected, and what they try next. Look for problems people get past on their own over time, problems they never get past, and anything that takes too many taps. Fix what it finds.
- **Code review.** The owner reads every file before the first numbered version goes live.

## Open

- **Guided tour.** On first use, a popover highlights one icon or card at a time and explains it. Build it near the end of the first final draft, once the other screens are done, since each change to a screen changes the tour. It needs a way to skip it and to replay it from Settings, under Help.
- **Achievements page.** Collect milestones in one place, such as streaks, first steps from the guided tour (adding a first item, for example), and others still to be chosen. The goal popover already shows streaks and totals, so the page could keep a record of those moments.
- **Retire or rethink suggestions.** When a habit has met its goal three months in a row, suggest retiring it. When one is missed consistently, suggest a new approach to the goal. The next month's draft, in Plan, is the natural place for both. Undecided: how many misses count as consistent.
- **Easter egg.** Hide a small surprise in the app. What it is and how to find it are still to be decided.
- **Settle on releases.** Once the design settles, move to numbered versions, with one branch per change and a short list of what changed. Work already happens on its own branch, and the live site changes only on request. The version number today is internal and shows only in About.
- **Start tracking partway through a month.** Add something new to a month already committed to, at 0×, so tracking starts right away and the commitment stays as it was. Today a new item can be checked off at once, but it sits outside the plan until it is added and the month is committed again. Its weight can be raised only from the next month, so the other items keep the amounts committed to. The 0× weight it needs is built. Settle it with "Changing the current month" above.
- **Items that count either way.** Let one item be met by any of several things, so doing this, that, or both counts toward it.
- **Set an amount by hand.** Type what one item can pay in a month, in place of the amount its weight gives it. Undecided: whether the other items share what is left, so the month still adds up to its total, or the total changes.
- **Redesign the goal popover.** Rework what appears when everything is checked off. Wait until the app is nearly finished, when it is clearer which figures matter.
- **Typography recap.** Review every type style and size in the app, then cut and even them out.
- **Monthly picks for project tasks.** Choose which tasks to finish each month, so the projects bar counts only those. Tasks not finished ask whether to carry over.
- **Feedback and bug reports.** One place, such as a link in Settings, to send the creator a suggestion or report a bug by email. A bug report could fill in the app version, the device, and the screen it happened on, and never the person's habits or amounts. The person sees everything before it is sent. The Cloudflare Worker planned for accounts passes the message on, which keeps the address private, so this waits for it.
- **Accounts and sync.** These three depend on each other, and together they end the rule that data stays on the device. A backup file is the only way to move data today.
  - Google sign-in (OAuth), so each person sees only their own data.
  - Storage on Cloudflare: a Worker as the service, with its D1 database. Decided for a small group of more than 20 people, because it covers storage, the API, and scheduled reminders, and its free plan stops at the limits instead of charging. The app cannot hold database keys safely in public code, so it talks only to the Worker. Do not start until the app is finalized, because the data model may still change. Revisit the design if the group grows well past that.
  - An invite list, so only approved people can sign in. The app keeps working offline, and backup files stay.
  - A privacy note, and a way for people to delete their account and data, since this would hold other people's habits.
  - Reminders on the phone while the app is closed, such as an unpaid month. A web app can only send these through a server. For now, the bell shows them when the app is opened.
  - An API for updates, so other tools can read the plan or check items off. Undecided: which tools, and whether they can change data or only read it.

## Decided against

- **Devlog or list of planned improvements in the app.** It adds nothing for the person using it, even someone new. Commits already record the versions, and requests can go in [GitHub issues](https://github.com/acalderhead/habit-tree/issues).
