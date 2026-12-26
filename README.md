# Habit Investor

A small habit tracker that runs as a web app on a phone, styled as a punch card. Punch a hole for each habit you do. Plan each month with a total, and a weight for each habit or project, and check-offs earn their part of it. Data stays in the phone's browser storage.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page shell |
| `app.css` | Styles |
| `app.js` | All app logic and storage |
| `sw.js` | Service worker: lets the app open offline |
| `manifest.webmanifest` | Name, icon and full-screen mode for the home screen |
| `icon.svg`, `icon-*.png` | App icons |
| `archivo-narrow.woff2` | The font, Archivo Narrow. Its license is in `archivo-narrow-license.txt` |

## Publish on GitHub Pages

1. Create a repository and put these files at its root.
2. In the repository, open **Settings > Pages**.
3. Set **Source** to "Deploy from a branch", choose `main` and `/ (root)`, and save.
4. Open the address GitHub shows, on your phone.
5. Add it to the home screen. On iPhone, use Safari: **Share > Add to Home Screen**. On Android, use Chrome: **menu > Add to Home screen**.

## Update the app

1. Change the files.
2. Change `VERSION` in `sw.js` and the matching numbers, `?v=` in `sw.js` and `index.html` and `VERSION` in `app.js`, so phones drop the old cached copy.
3. Push. The phone loads the new version the next time it opens the app online.

## Data

- Data lives in `localStorage` under the key `habitTree.v1`, on one device and one browser only.
- Use **Settings > Share Backup** to send a backup to email, Drive, or another app. It appears on devices that can share files.
- Use **Settings > Export Backup** to save a JSON file. Use **Import Backup** to restore it. For three days, **Undo Last Import** puts back what it replaced.
- Use **Settings > Export to Spreadsheet** for a CSV file that opens in Excel or Google Sheets, with a row for each time a habit was due.
- A plan counts for its own month. Once you mark a month as paid, it can no longer change.
- The app starts empty. Nothing you enter is sent anywhere, so other visitors to the same address never see it.
- An optional `starter.json` beside the app fills in the first run. It uses the backup format. Keep it out of a public repository, and use **Import Backup** on the phone instead.
- Archived habits stay in past days, the heatmap, and earnings.
- Clearing the browser's site data erases the habits. Export first.
