# Money overview

Reads bank statements (CSV and PDF) inside the browser and shows spending, budget and savings capacity. No server and no uploads.

- `finance-dashboard.html`: the whole app in one file, for a computer.
- `docs/`: the same app for a web address (GitHub Pages: branch `main`, folder `/docs`). Installable on an iPad, works offline.
- `demo-statements/` and `test/fixtures/`: invented data.

Never commit real statements or `finance-settings.json`; `.gitignore` blocks the usual names.

    npm install && npm test && npm run build
