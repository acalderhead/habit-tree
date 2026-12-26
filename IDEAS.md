# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## Open

- **Custom colors.** Choose the app's colors. Undecided: one accent color, a color per group, or both. Blue, yellow, and orange already mean on track, at risk, and off track, so custom colors need to stay clear of those.
- **Typography recap.** Review every type style and size in the app, then cut and even them out.
- **App icon and name.** Replace the icon and the default home screen name, which came with the first version. Icon options are drawn, and one has yet to be picked.
- **Monthly picks for project tasks.** Choose which tasks to finish each month, so the projects bar counts only those. Tasks not finished ask whether to carry over.
- **Contact form.** Let someone using the app send feedback to its creator by email. The app has no server, so this needs either a mail link, which puts an address in a public page, or an outside form service.
- **Accounts and sync.** These three depend on each other, and together they end the rule that data stays on the device. A backup file is the only way to move data today.
  - Google sign-in (OAuth), so each person sees only their own data.
  - AWS DynamoDB to store it. The app cannot hold database keys safely in public code, so this needs a small service between the two.
  - An API for updates, so other tools can read the plan or check items off. Undecided: which tools, and whether they can change data or only read it.

## Decided against

- **Devlog or list of planned improvements in the app.** It adds nothing for the person using it, even someone new. Commits already record the versions, and requests can go in [GitHub issues](https://github.com/acalderhead/habit-tree/issues).
