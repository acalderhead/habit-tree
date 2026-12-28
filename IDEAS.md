# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## To settle in the redesign

The new look is in the app on the `design-updates` branch, not on the live site. Punch Card is approved apart from the first item below and the goal popover. Settings is approved apart from its help pages and the erase question, both below. Plan works but is not approved yet.

- **Sign off on individual items.** In both Punch Card and Plan. Not reviewed yet.
- **Total and misses allowed.** Reworked: label at the left, value at the right with a pencil, edited in place like Settings. Misses are now counted, 0 to 5 for daily habits and 0 or 1 for weekly ones, instead of a percentage. Not approved yet.
- **How often, in the plan.** Show whether an item is daily, weekly, and so on. One option is a toggle between finance and details.
- **Adding an idea.** Show how more cleanly.
- **Moving an idea into a plan.** Show how.
- **Changing the current month.** Decide which edits are allowed and what they do to the commitment, including whether items can join or leave during the month.
- **Editing the plan.** Show how more cleanly.
- **Committing again.** Decide how to show it, if at all.
- **How It Works and About.** Both are drafts. Review them once they are better written.
- **The erase question.** Review its popover beside the app's other questions, such as archiving, importing, and marking a month as paid, so they all look and work alike.
- **Anything else.** Look over Plan once more for what this list misses.

## Open

- **Guided tour.** On first use, a popover highlights one icon or card at a time and explains it. Build it near the end of the first final draft, once the other screens are done, since each change to a screen changes the tour. It needs a way to skip it and to replay it from Settings, under Help.
- **Achievements page.** Collect milestones in one place, such as streaks, first steps from the guided tour (adding a first item, for example), and others still to be chosen. The goal popover already shows streaks and totals, so the page could keep a record of those moments.
- **Retire or rethink suggestions.** When a habit has met its goal three months in a row, suggest retiring it. When one is missed consistently, suggest a new approach to the goal. The next month's draft, in Plan, is the natural place for both. Undecided: how many misses count as consistent.
- **Easter egg.** Hide a small surprise in the app. What it is and how to find it are still to be decided.
- **Settle on releases.** Once the design settles, move to numbered versions, with one branch per change and a short list of what changed. Work already happens on its own branch, and the live site changes only on request. The version number today is internal and shows only in About.
- **A 0× weight.** Track an item in the plan without tying it to a payout. It takes no share of the total, so the other amounts stay the same. Its Pays column stays blank. It is not needed to complete a day. Its segment in the daily bar has its own color, to show it is separate, and it is the one exception to segments filling from left to right. Undecided: the color, and whether the "2 of 6" count leaves these items out.
- **Start tracking partway through a month.** Add something new to a month already committed to, at 0×, so tracking starts right away and the commitment stays as it was. Today a new item can be checked off at once, but it sits outside the plan until it is added and the month is committed again. Its weight can be raised only from the next month, so the other items keep the amounts committed to. Needs the 0× weight, and answers part of "Changing the current month" above.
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
