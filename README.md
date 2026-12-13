# Life & Family

Personal, family and money records with privacy per record: a family administrator never sees a member's personal accounts unless that member shares them.

This is **release 0.6**. It covers:

- Accounts with email and password, sessions, and sign out.
- Families: create, invite by code (one use, 7 days), join several families, change roles, remove members, leave.
- Money: personal and family accounts in RWF, KES, UGX, TZS, BIF and USD; quick add for expenses, income, transfers and contributions to a family; monthly totals that never count a contribution twice; sharing a personal account (view only).
- Household helpers see only the cash they hold.
- Family tasks and a calendar where each event is private or shared.
- **Assets** (new in 0.2): land, houses, vehicles, livestock, businesses and more, owned by one person, jointly in percentage shares, or by a family. Each asset keeps a history of values (estimate or actual) and events that cannot be edited; mistakes are fixed with a correction line.
- **Documents** (new in 0.2): a private document vault for each person, and a library for each family. Upload PDFs, photos, Word, Excel or text files up to 10 MB; new versions keep the old ones. Link a document to a person or an asset, set an expiry date and get a reminder 60 days before. Share a personal document with someone, view only or with download. Every view and download is logged for the owner.
- **Messages** (new in 0.2): a chat for each family, and private chats between two people who share a family. You can attach a document, but attaching never shares it: people who cannot open the document see only that one was attached.
- **Plan** (new in 0.3), for a person or a family:
  - **Net worth**: money in accounts, plus your share of assets, plus money lent, minus debts, per currency.
  - **Budgets**, monthly or between two dates, for one kind of spending or all of it. What has been spent comes from the ledger. Alerts at 80% and when over, a warning in Record before you save an expense that goes over, month-by-month history, and changes that always keep the old amount, who changed it and why.
  - **Savings goals**, kept in an account or outside the app (an ikimina, a SACCO share, a cash box), with the amount to put aside each month and an estimated finish date. Family adults can add to a family goal; only administrators can take money out.
  - **Loans**, borrowed and lent, with what is still owed, interest and fees, repayments, and when it will be paid off.
  - **Income sources** (personal only): salary, business, farm, rent and others, with how much to expect each month. Expected income never changes a balance; marking a payment received records it in the ledger.
- **Screen addresses** (new in 0.6): each screen has its own address, such as `/money`, `/plan/savings` or `/documents?family=…`, so the browser's Back button, refreshing and bookmarks work.
- **Family settings** (new in 0.6): an administrator can rename a family, and delete one that is empty (no other members, accounts, assets, documents, plans, tasks, events or messages). Creating a second family with the same name asks first, so a double click does not make twins.
- **Forgotten passwords** (new in 0.5): "Forgot your password?" on the sign-in page sends a link by email that works once, for 30 minutes. For someone without email, the server operator can make a one-time code (see below). A reset, or changing your password, signs you out on your other devices.
- **Languages** (new in 0.4): English, Kinyarwanda and French. Each person picks theirs on the sign-in page or in My profile; it is saved with their account, so it follows them to any phone. Only the app's own words change: names, notes and messages stay as people wrote them.
- On phones the bottom bar is Home, Money, Record, Chat and More; Plan, Family, Assets, Documents, Ledger and your profile are under More.
- A double-entry ledger that cannot be edited or deleted, and an audit log.
- Works on phones and computers, and can be installed on a phone's home screen.

The working prototype of all five phases shows what comes next. The architecture document and the permissions matrix describe the full design.

## Forgotten passwords

**Email.** Set the email settings in `.env` (see `.env.example`): `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` (`starttls` for port 587, `ssl` for 465), `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM`. Your email provider gives you these values. Without `SMTP_HOST`, no email is sent: the email, with its link, is printed in the terminal (or the server log), which is how you test it on your computer.

**Reset code from the operator**, for someone who has no access to their email. Check who they are first (in person, or by calling a number you already know), then run:

```
npm run reset-password -- aline@example.com
```

On the server: `docker compose exec app node dist/server.js reset-password aline@example.com`. It prints a code like `LTHWS-XG37W` that works once, for 24 hours. They type it after **Forgot your password? › I have a reset code**. Family administrators cannot reset a member's password: that would let them into the member's private records.

Only a hash of each link or code is stored (table `password_resets`). The answer to "Forgot your password?" is the same whether or not the email has an account, and it is limited to 5 requests per 15 minutes per email and per network address.

## Translations

Screen text is written in English in the code, inside `t("…")`. The translations are in `src/web/locales/rw.json` (Kinyarwanda) and `src/web/locales/fr.json` (French): each line is `"English text": "translation"`. To correct a translation, change only the text after the colon and keep any `{0}`, `{1}` exactly as they are (they are filled with names, amounts or dates). Text with no translation shows in English. `npm test` checks that every translation keeps its `{0}` placeholders.

**Have a native speaker review the Kinyarwanda before real families use it**, especially money and family words (contribution, ledger, co-admin, net worth).

## How it is built

| Part | What | Why |
| --- | --- | --- |
| Web app | React 19, bundled by esbuild | One app for phones and computers |
| Server | Node.js 22, built-in `http` and `crypto` only | No third-party code runs on the server |
| Database | SQLite, built into Node 22, one file in `DATA_DIR` | Simple to run and back up on one server |
| Rules | `src/shared/rules.ts` | The same permission and ledger rules everywhere; the server enforces them |

**This differs from the architecture document**, which proposes NestJS and PostgreSQL. The first release was built where only Node's built-in tools were available. All database code is in `src/server/db.ts`, so moving to PostgreSQL later changes that one file. Plan the move before you have many families or need more than one server.

### Security in this release

- Passwords are hashed with scrypt. Sign-in is slowed after 5 failed attempts in 15 minutes.
- Sessions are random 256-bit tokens. Only their hash is stored. Cookies are HttpOnly, SameSite=Lax, and Secure on HTTPS.
- Every change must come from your own site: the Origin is checked and a custom header is required. This blocks cross-site request forgery.
- The browser only ever receives data the person may see. The other side of a contribution shows only "Personal account of Aline", never the account itself.
- Ledger and audit rows cannot be updated or deleted; database triggers refuse it.
- A strict Content Security Policy, no framing, HSTS on HTTPS, and request size limits are in place.

### Not in this release yet

These are needed before you open it to people outside your own family:

1. **Password reset by email or SMS.** It needs an email or SMS provider. Until then, a forgotten password means a new account.
2. **Email verification and two-step sign-in (MFA).**
3. **Health, legacy, education and the other modules** from the prototype. From Phase 2: importing bank and mobile money statements, and converting between currencies. Selling an asset or changing its shares (which needs every owner to agree), and editing or deleting messages, are not built yet.
4. **Instant message delivery.** Messages are checked every 4 seconds while a chat is open, and every 30 seconds otherwise. Push notifications to phones come later.
5. **Virus scanning of uploads.** Files are checked against their claimed type and size, and are only ever served as downloads or as PDF and image previews, but they are not scanned for viruses.
6. **Translations.** The text is in English only for now.
7. **An external security review and penetration test** before any public launch.

## Open it in VS Code and run it on your computer

1. Install **Node.js 22 LTS** (22.13 or newer) from nodejs.org, and **VS Code**.
2. Unzip `life-family-0.2.zip`, then in VS Code choose **File › Open Folder…** and pick the `life-family` folder.
3. When VS Code suggests the recommended extension (**SQLite Viewer**), install it. It lets you open the database inside VS Code.
4. Open the terminal (**Terminal › New Terminal**) and run:
   ```sh
   npm install
   npm run dev           # builds, then starts on http://localhost:8080
   ```
   Or press **F5** to run it with the debugger ("Run Life & Family"), so breakpoints in `src/server` work.
5. Open http://localhost:8080 in your browser.

### Updating your copy

Stop the app, then copy the new files over your folder **except `data/`**, so your own database stays. Run `npm install`, then `npm run dev`. The database upgrades itself to version 2 the first time 0.2 starts. If it still has the sample people, `npm run seed` adds whichever later samples it lacks (assets, documents and messages from 0.2; budgets, savings, loans and income from 0.3).

### The database

The whole database is one file: **`data/app.db`**. Click it in VS Code's file list to browse every table with SQLite Viewer.

- The zip already includes `data/app.db` and `data/files/` with **sample data**: four people, two families, six accounts, money entries, tasks, events, four assets (a plot Aline and Eric own 60/40, a family car, cows, a house in Huye), four documents and some messages.
- Sign in as `aline@example.com`, `eric@example.com`, `grace@example.com` or `josephine@example.com`. The password for all four is `family demo 2026`.
- To start fresh: stop the app, delete the `data` folder, and start again. An empty database is created automatically.
- To refill an empty database with the sample data, run `npm run seed`. It also appears as a VS Code task: **Terminal › Run Task… › Fill database with sample data**. On a database that still has the 0.1 sample people and no assets, `npm run seed` adds only the 0.2 samples.
- Uploaded files are stored in **`data/files/`**, one file per version, named by its id. The database records each file's name, type, size and SHA-256 checksum.

| Table | Holds |
| --- | --- |
| `users` | People who can sign in (passwords stored only as scrypt hashes) |
| `sessions` | Signed-in devices (only a hash of each token) |
| `families`, `memberships`, `invites` | Families, who is in each with which role, and invite codes (hashed) |
| `accounts` | Personal and family money accounts |
| `entries`, `postings` | The double-entry ledger: each entry's postings add up to zero. Cannot be edited or deleted. |
| `grants` | Personal accounts shared with someone, view only |
| `tasks`, `events` | Family tasks and calendar events |
| `audit` | Who did what, when. Cannot be edited or deleted. |
| `assets`, `asset_shares` | Assets and who owns what percentage (a person or a family) |
| `asset_valuations`, `asset_events` | Values over time and asset history. Cannot be edited or deleted. |
| `documents`, `doc_versions` | Documents and each uploaded file version. Versions cannot be edited or deleted. |
| `doc_grants`, `doc_access` | Personal documents shared with someone, and the log of every view and download |
| `conversations`, `messages`, `reads` | Family and private chats, messages (cannot be edited or deleted), and how far each person has read |
| `budgets`, `budget_revisions` | Budgets, and every change to a planned amount with who, when and why (cannot be edited or deleted) |
| `goals`, `goal_moves` | Savings goals, and money added or taken out (cannot be edited or deleted) |
| `debts`, `debt_moves` | Loans, and their repayments, interest and fees (cannot be edited or deleted) |
| `income_sources`, `income_receipts` | Expected income, and each payment received with its ledger entry |
| `password_resets` | Reset links and codes, stored only as a hash, each usable once |
| `meta` | The database version (now `6`; 0.4 added a `lang` column to `users`, 0.5 the `password_resets` table, 0.6 `deleted_at` on `families`: a deleted family is hidden, not erased, so the audit log still makes sense). An older database is upgraded automatically when the app starts. |

Do not edit the database by hand while the app runs. Changes should go through the app, so its rules apply.

Settings come from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PUBLIC_ORIGIN` | `http://localhost:8080` | The exact address people use, such as `https://family.example.rw`. Must match, or every change is refused. |
| `PORT` | `8080` | Port to listen on |
| `DATA_DIR` | `./data` | Where the database file `app.db`, uploaded `files/` and `backups/` go |
| `TRUST_PROXY` | `false` | Set `true` behind Nginx or another proxy, so sign-in throttling sees the real address |

Tests: `npm test` runs the API and security tests. `node test/browser.mjs` runs a two-person browser test against a running server (set `APP_URL`).

### Who sees assets and documents

| | Personal (owned by one person) | Joint (shares) | Family-owned / family library |
| --- | --- | --- | --- |
| Owner(s) | See, change, share | Each owner sees it and their share; each can add values and history | Administrators and co-administrators record and change |
| Parent, adult in the family | Only if shared with them | Only if they are an owner | See; adults and parents can also add documents to the library and new versions of their own documents |
| Helper, child, extended family | Only if shared with them | Only if they are an owner | Do not see |

Letting adults add to the family library goes a little further than the permissions matrix in the architecture document, which lets only administrators add. Change `canAddToLibrary` in `src/shared/records.ts` if you prefer the stricter rule.

## Deploy on a Linux server (Rwanda-hosted)

You need:

- A server with Ubuntu 22.04 or 24.04, 1 CPU and 1 GB of memory, from a data centre in Rwanda (the hosting decision).
- A domain name, with its DNS **A record** pointing to the server's IP address.

The app runs in Docker and listens only on `127.0.0.1:8080`, inside the server. **Nginx** on the server gives it HTTPS and passes requests to it.

1. **Install Docker** (instructions on docs.docker.com for Ubuntu), and Nginx with Certbot:
   ```sh
   sudo apt install nginx certbot python3-certbot-nginx
   ```
2. **Get the code** on the server, from your Git repository:
   ```sh
   git clone https://github.com/risemotive-info/Life-Family.git life-family
   cd life-family
   ```
3. **Settings:**
   ```sh
   cp .env.example .env
   nano .env            # DOMAIN=family.yourdomain.rw, and the email settings
   ```
4. **Start the app:**
   ```sh
   docker compose up -d --build
   ```
5. **Nginx and HTTPS:**
   ```sh
   sudo cp deploy/nginx.conf /etc/nginx/sites-available/life-family
   sudo nano /etc/nginx/sites-available/life-family      # put your domain on the server_name line
   sudo ln -s /etc/nginx/sites-available/life-family /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d family.yourdomain.rw
   ```
   Ports 80 and 443 must be open in the server's firewall. Port 8080 must **not** be: the app is reached only through Nginx.
6. Open `https://your-domain` and create the first account. That person creates the family and becomes its administrator.

Two settings must match, or sign-in is refused: `DOMAIN` in `.env` must be the exact address people type (the app accepts requests only from `https://DOMAIN`), and Nginx must replace `X-Forwarded-For` as `deploy/nginx.conf` does, because the app uses it for its limits on password guessing.

**Updates:** `git pull`, then `docker compose up -d --build`. The database stays in the `appdata` volume.

**Logs:** `docker compose logs -f app`

### Backups

Run `deploy/backup.sh` daily. It makes a safe copy of the database **and all uploaded files** while the app runs, as one dated folder, and keeps 30 days in `backups/`. On your computer, `npm run backup` does the same into `data/backups/`. A cron line for 02:30 every night:

```
30 2 * * * /home/user/life-family/deploy/backup.sh >> /home/user/life-family/backups/backup.log 2>&1
```

Also copy `backups/` to storage **off the server**, kept in Rwanda. Test a restore regularly:

```sh
docker compose stop app
docker compose cp backups/2026-12-11T02-30-00-000Z/. app:/data/
docker compose start app
```

## Project layout

```
src/shared/rules.ts    business and permission rules (shared)
src/shared/records.ts  rules for assets, documents and messages
src/shared/plan.ts     rules for budgets, savings goals, loans, income and net worth
src/server/db.ts       database schema and storage (the only file that knows SQL)
src/server/app.ts      HTTP API, sign-in, security checks
src/server/records.ts  API for assets, documents, file upload and download, messages
src/server/plan.ts     API for budgets, savings goals, loans and income
src/server/reset.ts    forgotten passwords: email links and operator codes
src/server/mail.ts     sends email over SMTP (or prints it when no SMTP is set up)
src/server/main.ts     settings and start-up; "backup" command
src/web/               React app; public/ holds the HTML shell, styles, icons and manifest
src/web/i18n.ts        languages: t() for screen text, dates in each language
src/web/route.ts       screen addresses (/money, /plan/savings…)
src/web/locales/       rw.json and fr.json, the translations
test/api.test.ts       API and security tests
test/records.test.ts   tests for assets, documents, files and messages
test/plan.test.ts      tests for budgets, savings goals, loans, income and net worth
test/lang.test.ts      tests for languages and translation files
test/reset.test.ts     tests for password reset and the email sender
test/family.test.ts    tests for renaming and deleting families
test/browser.mjs       two-person browser test
deploy/                Nginx site config and backup script
```