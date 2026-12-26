# Ideas

Nothing here is a commitment. Ideas get written down as they come up and stay here until one is picked.

## Open

- **Custom colors.** Choose the app's colors. Undecided: one accent color, a color per group, or both. Blue, yellow, and orange already mean on track, at risk, and off track, so custom colors need to stay clear of those.
- **Monthly picks for project tasks.** Choose which tasks to finish each month, so the projects bar counts only those. Tasks not finished ask whether to carry over.
- **Contact form.** Let someone using the app send feedback to its creator by email. The app has no server, so this needs either a mail link, which puts an address in a public page, or an outside form service.
- **Finance mode on or off.** Hide every dollar amount for someone who only wants to track habits: the two money bars, Earned by Week, amounts in the tree, and the bonus fields. Amounts already entered would be kept, so turning it back on restores them.
- **Monthly amount.** Set one total for the month. Today the total is the sum of each habit's own amount. Undecided: whether the total is split across habits evenly, by weight, or only acts as a cap.
- **Accounts and sync.** These three depend on each other, and together they end the rule that data stays on the device. A backup file is the only way to move data today.
  - Google sign-in (OAuth), so each person sees only their own data.
  - AWS DynamoDB to store it. The app cannot hold database keys safely in public code, so this needs a small service between the two.
  - An API for updates, so other tools can read the plan or check items off. Undecided: which tools, and whether they can change data or only read it.

## Decided against

- **Devlog or list of planned improvements in the app.** It adds nothing for the person using it, even someone new. Commits already record the versions, and requests can go in [GitHub issues](https://github.com/acalderhead/habit-tree/issues).
