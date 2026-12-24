# Habit Tree

A small habit tracker that runs as a web app on a phone. Habits sit in a tree of groups, colored by how each one is going. Tap a habit to report on it. Each habit can earn up to a set amount per month. Data stays in the phone's browser storage.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page shell |
| `app.css` | Styles |
| `app.js` | All app logic and storage |
| `sw.js` | Service worker: lets the app open offline |
| `manifest.webmanifest` | Name, icon and full-screen mode for the home screen |
| `icon.svg`, `icon-*.png` | App icons |

## Publish on GitHub Pages

1. Create a repository and put these files at its root.
2. In the repository, open **Settings > Pages**.
3. Set **Source** to "Deploy from a branch", choose `main` and `/ (root)`, and save.
4. Open the address GitHub shows, on your phone.
5. Add it to the home screen. On iPhone, use Safari: **Share > Add to Home Screen**. On Android, use Chrome: **menu > Add to Home screen**.

## Update the app

1. Change the files.
2. Change `VERSION` in `sw.js` and the matching `?v=` numbers in `sw.js` and `index.html`, so phones drop the old cached copy.
3. Push. The phone loads the new version the next time it opens the app online.

## Data

- Data lives in `localStorage` under the key `habitTree.v1`, on one device and one browser only.
- Use **Settings > Share Backup** to send a backup to email, Drive, or another app. It appears on devices that can share files.
- Use **Settings > Export Backup** to save a JSON file. Use **Import Backup** to restore it.
- A new monthly amount applies from the current month. Earlier months keep the amount they had.
- The app starts empty. Nothing you enter is sent anywhere, so other visitors to the same address never see it.
- An optional `starter.json` beside the app fills in the first run. It uses the backup format. Keep it out of a public repository, and use **Import Backup** on the phone instead.
- Archived habits stay in past days, the heatmap, and earnings.
- Clearing the browser's site data erases the habits. Export first.
