# Phone bill split on Azure

This folder is the family phone bill split, set up to run on your own Azure account.

- **Azure Static Web Apps (Free plan)** hosts the page and a small backend, and handles sign-in.
- **An Azure Storage account** keeps the bills, payments, notes, settings and bill PDFs in a private container.
- **A private GitHub repository** holds this folder. Every time you push a change, Azure rebuilds the site automatically.

Only people you invite can open the site. They sign in with a Microsoft account (Outlook, Hotmail, Xbox or work) or a GitHub account.

**Cost:** the Free plan costs $0. Storage for this app comes to a few cents a year.

---

## What's in the folder

| Path | What it is |
|---|---|
| `web/index.html` | The whole app in one file. It's built from `src/`, so don't edit it directly. |
| `web/azure-store.js` | Connects the page to this site's backend in place of Claude's storage. |
| `web/login.html`, `web/not-invited.html` | The sign-in page, and the page people see when their account isn't invited. |
| `web/staticwebapp.config.json` | Requires sign-in and the `family` role for everything, and sets the backend to Node 22. |
| `web/pdf.min.js`, `web/pdf.worker.min.js` | The PDF reader (pdf.js). |
| `api/` | The backend: it saves and loads items and bill PDFs in Azure Storage. |
| `src/` | The app's source: `index.src.html` (the page) and `engine.js` (the split math). Edit these, then run `npm run build` to update `web/index.html`. |
| `scripts/` | The build script, a local dev server and the test snapshot script. |
| `test/` | Automated tests, with made-up bill data. |
| `CLAUDE.md` | Notes for Claude Code: how the app is built, tested and deployed. |
| `.gitignore` | Keeps backups and PDFs out of the repository. |

**Never put a backup file or a bill PDF in this folder.** Both show the account number and service address. The `.gitignore` file blocks them, but keep them somewhere else anyway.

---

## Before you start

- **An Azure subscription.** A tenant alone isn't enough. In the [Azure portal](https://portal.azure.com), search for **Subscriptions** and check that one is listed. If none is, create a pay-as-you-go subscription, which needs a card on file.
- **A GitHub account**, at github.com.
- **GitHub Desktop**, from desktop.github.com. It's the easiest way to work with a repository if you haven't used Git before. Sign in with your GitHub account.
- **A backup of your current data.** Open the bill split in Claude, scroll to the bottom and choose **Download backup**. Save the file somewhere outside this folder, such as Downloads.

---

## Step 1: Put this folder in a private GitHub repository

1. Unzip the download and move the `phone-bill-split` folder to where you keep projects. `~/Documents/GitHub/` is GitHub Desktop's default.
2. In GitHub Desktop, choose **File → Add Local Repository…** and pick the `phone-bill-split` folder.
3. It will say the folder isn't a Git repository yet. Click **create a repository**, keep the name `phone-bill-split`, then click **Create Repository**.
4. If files are listed under **Changes**, type `First version` in the **Summary** box and click **Commit to main**.
5. Click **Publish repository**. Leave **Keep this code private** checked, then click **Publish Repository**.

The code is now on GitHub, visible only to you.

## Step 2: Create the storage account

1. In the Azure portal, choose **Create a resource**, search for **Storage account**, then click **Create**.
2. On **Basics**, fill in these fields:
   - **Resource group:** click **Create new** and name it `phone-bill-split`.
   - **Storage account name:** something unique, using only lowercase letters and numbers, such as `phonebillsplit` plus your initials.
   - **Region:** **Central US**, or any region near you.
   - **Primary service:** Azure Blob Storage, if it asks.
   - **Performance:** Standard.
   - **Redundancy:** Locally-redundant storage (LRS), the cheapest option.
3. On **Advanced**, make sure **Allow enabling anonymous access on individual containers** is **off**. That's the default.
4. On **Data protection**, keep **Enable soft delete for blobs** on. It lets you recover anything deleted by mistake.
5. Click **Review + create**, then **Create**. When it finishes, click **Go to resource**.
6. Under **Security + networking → Access keys**, click **Show** next to the **Connection string** for key1, then copy it. You'll paste it in step 4.

> The connection string works like a password for the storage account. Don't email it or put it in the repository. If it ever leaks, click **Rotate key** on the same page, then update step 4 with the new string.

## Step 3: Create the Static Web App

1. Choose **Create a resource**, search for **Static Web App**, then click **Create**.
2. Fill in these fields:
   - **Resource group:** `phone-bill-split`.
   - **Name:** `phone-bill-split`. This becomes part of the site's address.
   - **Plan type:** **Free**.
   - **Source:** **GitHub**. Sign in, then pick your account, the `phone-bill-split` repository and the `main` branch.
   - **Build Presets:** **Custom**.
   - **App location:** `/web`
   - **Api location:** `/api`
   - **Output location:** leave it empty.
   - If it asks for a region for the API, pick the same one as before.
3. Click **Review + create**, then **Create**.

Azure adds a file to your GitHub repository under `.github/workflows` and starts the first build. To watch it, open the repository on github.com and go to the **Actions** tab. A build takes about 2–4 minutes. A green check means it worked.

Then, in GitHub Desktop, click **Fetch origin** and **Pull origin** so your copy has that new file too.

## Step 4: Connect the storage account

1. Open the Static Web App in the portal.
2. Go to **Settings → Environment variables**, open the **Production** tab, and click **+ Add**.
   - **Name:** `STORAGE_CONNECTION_STRING`
   - **Value:** paste the connection string from step 2.
3. Click **Apply**, then **Save** or **Apply** at the bottom.

## Step 5: Invite yourself

1. In the Static Web App, go to **Settings → Role management** and click **+ Invite**.
2. Fill in these fields:
   - **Authentication provider:** **Microsoft Entra ID** for a Microsoft account, or **GitHub**.
   - **Invitee details:** the email address of your Microsoft account, or your GitHub username.
   - **Domain:** leave it as it is.
   - **Role:** `family`. Type it exactly like that.
   - **Invitation expiration:** 24 hours or more.
3. Click **Generate**, copy the link, open it and sign in. You now have access.
4. Go to **Overview** and open the **URL**, which looks like `https://some-words-123.azurestaticapps.net`. You'll see an empty bill split.

## Step 6: Bring your data over

1. On the new site, scroll to the bottom and choose **Restore from a backup**.
2. Pick the backup file you downloaded from Claude, then click **Restore now**.
3. Check the result: all the months, the payments and balances, the credit comments, and **View bill PDF** on a few months.
4. Once it all looks right, delete the backup file from Downloads, or move it somewhere private.

## Step 7: Invite the family

Repeat step 5 for each person, with role `family`. The Free plan allows up to 25 invited people.

- Send each person their own link privately. A link only works for the account it names.
- Anyone without a Microsoft account can make a free one at account.microsoft.com, using the email address they already have.
- If someone sees **This account isn't invited yet**, they signed in with a different account than the one invited. They should sign out and use the invited account, or you can send a new invite.
- To remove someone, go to **Role management**, select them, and click **Delete**.

After everyone has moved over, stop using the Claude version, so changes don't end up in two places.

---

## Changing the app later

The easiest way is Claude Code in VS Code. Open this folder, describe the change you want, and Claude reads `CLAUDE.md` to learn how the project works.

To make changes yourself, you need [Node.js](https://nodejs.org) 20 or newer:

| Command | What it does |
|---|---|
| `npm run build` | Rebuilds `web/index.html` after you change anything in `src/`. |
| `npm test` | Checks the split math and the backend. |
| `npm run dev` | Runs the site at http://localhost:8790 with pretend sign-in and storage that starts empty and is never saved. Use **Restore from a backup** on the page to try it with real data. Nothing touches your Azure data. |
| `npm run test:e2e` | Clicks through the site in a browser. Needs Playwright first: `npm i -D playwright && npx playwright install chromium`. |

When the changes work, commit them and push to `main`. Azure rebuilds and updates the site in a few minutes. Your data lives in the storage account, so it isn't affected. For bigger changes, open a pull request first: Azure puts it on a temporary preview site so you can try it before merging.

## Keeping costs at zero

In the portal, go to **Cost Management → Budgets** and add a monthly budget of $1 with an email alert. You'll hear about it if anything ever starts costing money. Don't turn on **Application Insights** unless you're troubleshooting, since it's the most likely source of unexpected charges.

## Backups

Click **Download backup** now and then, and keep the file somewhere private. Soft delete on the storage account protects against accidental deletes for 7 days.

## Troubleshooting

| What you see | What to do |
|---|---|
| “Couldn't load the saved bills: STORAGE_CONNECTION_STRING isn't set” | Do step 4. Save the setting, then reload the page. |
| The page loads, but saving fails with “the server answered 500” | Check that the connection string is complete. It starts with `DefaultEndpointsProtocol=` and ends with `core.windows.net`. |
| The build in GitHub Actions fails | Open the failed run on github.com to see the error. The App location must be `/web` and the Api location must be `/api`. |
| Every `/api` request returns 404 after a successful build | Make sure the `api` folder has `package.json` and `src/functions/api.js`, and that you didn't rename or delete files there. |
| Signing in keeps returning to the sign-in page | Use the exact account the invite was sent to, and make sure you opened the invite link at least once. |

## How the backend stores things

Everything is in one private container named `billsplit` in the storage account:

- `data/<collection>/<id>.json`: settings, bills, payments, notes and credit comments
- `pdfs/<id>.pdf`: the bill PDFs

You can browse these in the portal under the storage account's **Storage browser**. Edit them through the app, though, not by hand.
