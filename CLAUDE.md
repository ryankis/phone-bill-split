# Phone bill split

Splits the family's shared T-Mobile bill. Each month's PDF is dropped in, every charge, credit and tax is assigned to a household with the math shown, and payments between households are tracked.

- Live site: https://splitter.kistenet.com (Azure Static Web Apps, Free plan)
- Repo: github.com/ryankis/phone-bill-split (private). Pushing to `main` deploys through the GitHub Actions workflow Azure added in `.github/workflows/`. Pull requests get a temporary preview site.
- Users: about 8 family members, mostly on phones. Keep everything mobile-first.

## Layout

| Path | What it is |
|---|---|
| `src/index.src.html` | The whole UI (HTML, CSS and one JS module). Contains a `/*ENGINE*/` marker where the engine is inserted at build time. |
| `src/engine.js` | Parsing of the bill PDF text and all split math. Pure functions, exported for tests. |
| `web/index.html` | **Generated** by `npm run build`. Never edit by hand. Commit it together with the `src/` change. |
| `web/azure-store.js` | Storage connector. The page calls `window.claude.use('db' \| 'assets' \| 'downloads')` (the page was first built as a Claude artifact); this file implements that interface against `/api`. Also sets `BILL_BLOB_BASE` and `BILL_STORE_NOTE`. |
| `web/staticwebapp.config.json` | Everything except the two sign-in pages requires the `family` role. 401 redirects to `/login.html`, and 403 shows `/not-invited.html`. Backend runtime `node:22`. |
| `web/login.html`, `web/not-invited.html` | Sign-in (Microsoft or GitHub) and not-invited pages. |
| `web/pdf.min.js`, `web/pdf.worker.min.js` | pdf.js 6.2.108 legacy build, vendored. Don't update casually: the parser depends on its text positions. |
| `api/` | Azure Functions, Node 22, v4 programming model. `package.json` `"main": "src/functions/*.js"`: every file matched there must load, or the whole API fails. |
| `api/src/lib/core.js` | API rules: role check, validation, handlers. Pure and tested. |
| `api/src/lib/store.js` | Azure Blob Storage (`@azure/storage-blob`). |
| `api/src/functions/api.js` | Route registration. |
| `scripts/build.mjs` | Builds `web/index.html`. |
| `scripts/dev-server.cjs` | Local site with in-memory storage and pretend sign-in. |
| `scripts/snapshot.mjs` | Regenerates `test/fixtures/expected.json`. |
| `test/` | `engine.test.mjs`, `api.test.cjs`, `e2e.mjs`, `fixtures/` (anonymized bills), `stubs/` (in-memory stand-ins for the Azure packages). |

## Commands

- `npm run build`: run after any change in `src/`.
- `npm test`: engine and API tests. Needs no packages. To also check every bill in a real backup, set `BACKUP="/path/to/backup.json"`. Keep that file outside the repo.
- `npm run dev`: local site at http://localhost:8790. Storage is in memory and starts empty, so use **Restore from a backup** on the page to load data. Switch sign-in states with `/__mode?m=family`, `/__mode?m=nofamily` or `/__mode?m=none`. `/__blobs` lists what's stored.
- `npm run test:e2e`: browser test against the dev server. Needs `npm i -D playwright && npx playwright install chromium` once. To also test adding a bill PDF, set `BILL_PDF=...`.
- `npm run snapshot`: only when a change to the split math is intended. Explain the change in the commit.

Before you commit, run `npm run build && npm test`, and `npm run test:e2e` when the UI or the storage code changed.

## Data

- **Container:** one private blob container, `billsplit`. The connection string is in the Static Web App environment variable `STORAGE_CONNECTION_STRING`. `STORAGE_CONTAINER` is optional.
- **Item files:** `data/<collection>/<id>.json`.
- **PDFs:** `pdfs/<id>.pdf`, where the id is 32 random hex characters.
- **Collections:**
  - `settings/main`
  - `bills/<YYYY-MM>`
  - `payments/<id>`
  - `notes/<id>`
  - `creditnotes/<creditId>`
- **API:**
  - `GET /api/all`
  - `PUT` or `DELETE /api/doc/{coll}/{id}`
  - `POST /api/pdf`
  - `GET` or `DELETE /api/pdf/{id}`

  Every endpoint checks the `family` role in `x-ms-client-principal`.
- **Sync:** the page loads everything from `/api/all`. It refreshes every 2 minutes while visible, when the tab becomes visible, and 1.5 s after its own writes settle. The last write wins; there's no versioning.
- **Money:** always integer cents.
- **Backup:** the Backup section downloads and restores everything, PDFs included as base64. `format: "phone-bill-split-backup"`, `version: 1`.

## How the split works (`src/engine.js`)

- **Parsing:** the source of truth is the bill's summary table, one row per line and one column per category. The detailed charges give the explanations. Anything left over for an owner and category becomes "Taxes & fees on …".
- **Balance forward:** this section becomes `bill.bf`. Its credits are marked `pre` or `post` the last autopay date.
- **Expansion:** `expand(bill) = withCredits(withKickback(bill))`.
  - The Kickback discount is split out of the plan charge and given to lines in `settings.kickbackPriority` order.
  - Balance-forward credits become items with ids like `CR-<billKey>-<MMDD>-<cents>-<A|last4>`.
- **What gets split:** charges + balance forward − credits applied before the autopay. Those credits are passed on in the bill that lists them.
- **Plan share:** a line pays a share only on bills where it appears, isn't removed, and its Plans column says "Included" (`hasPlan`).
- **Who pays what:** a per-bill `bill.overrides[itemId]` wins over `settings.itemRules`, which wins over the default. `itemRules` never applies to credits.
- **Rounding:** `controlledRound` makes each item's parts and each person's total exact to the cent.
- **Ledger:** `flows()` uses `settings.collector` (who pays T-Mobile) and `settings.payTo` (sub-households that pay through another household, for "super balances"). `ledgers()` counts from `settings.ledgerStart`, or from `settings.ledgerStarts[from→to]` for one payer. Bills are posted on their due date. A positive balance means money is still owed.

## Rules

- **Never commit family data.** That means no backups, bill PDFs, real bill JSON, phone numbers or account numbers. The test fixtures must stay anonymized, with 555 numbers and "Household" names. `.gitignore` blocks `*.pdf` and backup files.
- **Don't add npm packages or a framework to the page.** It's one HTML file, and `scripts/build.mjs` is the only build step.
- **Before any change to how data is saved or loaded,** remind the user to click **Download backup** on the live site first.
- **Keep wording plain.** The users are family members, not developers.
- **The repo is in OneDrive for now.** The user plans to move it out, because syncing `.git` folders can corrupt them.
