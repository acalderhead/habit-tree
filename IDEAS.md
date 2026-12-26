# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## Open

- **Custom colors.** Choose the app's colors. Undecided: one accent color, a color per group, or both. Blue, yellow, and orange already mean on track, at risk, and off track, so custom colors need to stay clear of those.
- **Guided tour.** On first use, a popover highlights one icon or card at a time and explains it. Best built after the screens settle, since each change to a screen changes the tour. It needs a way to skip it and to replay it from Settings.
- **Settle on releases.** Once the design settles, move to numbered versions, with one branch per change and a short list of what changed. Work already happens on its own branch, and the live site changes only on request. The version number today is internal and is not shown anywhere.
- **Typography recap.** Review every type style and size in the app, then cut and even them out.
- **App icon and name.** Replace the icon and the default home screen name, which came with the first version. Icon options are drawn, and one has yet to be picked.
- **Monthly picks for project tasks.** Choose which tasks to finish each month, so the projects bar counts only those. Tasks not finished ask whether to carry over.
- **Suggest an update.** Let someone using the app send a suggestion to its creator by email. The app has no server, so this needs either a mail link, which puts an address in a public page, or an outside form service that keeps the address private.
- **Accounts and sync.** These three depend on each other, and together they end the rule that data stays on the device. A backup file is the only way to move data today.
  - Google sign-in (OAuth), so each person sees only their own data.
  - AWS DynamoDB to store it. The app cannot hold database keys safely in public code, so this needs a small service between the two.
  - Reminders on the phone while the app is closed, such as an unpaid month. A web app can only send these through a server. For now, the bell shows them when the app is opened.
  - An API for updates, so other tools can read the plan or check items off. Undecided: which tools, and whether they can change data or only read it.

## Decided against

- **Devlog or list of planned improvements in the app.** It adds nothing for the person using it, even someone new. Commits already record the versions, and requests can go in [GitHub issues](https://github.com/acalderhead/habit-tree/issues).
- Boosted items. Let the larger of two items or 15% of the plan count for more than High. In a simulation, a boost of 1.5 times High put money where it belonged about as well as five priority levels. Twice High helped only slightly, and three times or more was worse than no boost.
