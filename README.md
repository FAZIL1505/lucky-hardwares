# Lucky Hardwares — Private Billing & Stock App

Private, login-protected version of the Lucky Hardwares app for
**Lucky Hardwares, Perunali**. One shop login, same stock everywhere:

- **Android phone** — open the website in Chrome, add to home screen, use like an app
- **iPhone** — open in Safari, Add to Home Screen
- **Laptop** — use it as a normal website

Stock and bills live in a private cloud database (Supabase), not on any
one phone. Bill on the phone and the laptop shows the reduced stock;
upload the Excel sheet on the laptop and the phone shows the same stock.

> **Status: code ready, NOT live yet.** It becomes a live website only
> after the one-time setup below (Supabase project + hosting), which
> needs Fazil's own accounts. Until the two settings in step 4 are added,
> the site shows a clear "Setup not finished yet" screen — no fake data.

## Features

- Login only (no public sign-up in the app); logout in header/Settings
- Dashboard — today's sales/bills, stock value, low-stock list, recent bills
- New Bill — search, quantity, discount, optional GST %, customer name/phone.
  Saving checks stock and reduces it in the database in one step, so two
  devices billing at the same time cannot oversell
- Stock — add/edit/delete, stock in/out, search, category filter, low-stock alerts
- Excel import (preview + column mapping, same-name items update, new items
  add) and Excel/CSV export, sample template download
- Bills history, invoice view with logo, print, and share (WhatsApp etc.)
- Reports — last 7 days sales, top-selling items, stock value, profit estimate
- Starts **empty** for a real account. Upload the real Excel sheet to begin.
  A clearly-labelled optional "Load Sample Items (testing only)" button is
  in Settings; sample prices are not real shop prices
- Refresh button + automatic reload when returning to the app, so screens
  show the latest cloud data

## One-time setup (Fazil)

Menu names below are the usual Supabase/Vercel labels; if a screen looks
different, the setting is still in the same area (Authentication /
Settings → API). These screens were not re-verified live during the build.

### 1. Create the database (Supabase, free plan is enough to start)

1. Go to supabase.com, sign up / log in, create a **New project**
   (any name, e.g. `lucky-hardwares`; save the database password it asks
   for somewhere safe — the app itself never needs it)
2. In the project, open **SQL Editor**, paste the whole file
   [`supabase/setup.sql`](supabase/setup.sql), and click **Run**.
   It creates the tables, security rules, and bill function.
   Running it again later is safe and does not delete data.

### 2. Create the one shop login + stop public sign-ups

1. Open **Authentication → Users → Add user** and create the shop login
   (email + strong password). This is the login used on every device.
   Share it only with people who should see shop stock and bills.
2. Open **Authentication → Sign In / Providers** (Email provider settings)
   and turn **off** public sign-ups ("Allow new users to sign up") so
   strangers cannot create accounts. The app has no sign-up form anyway,
   and security rules mean another account could never see shop data —
   this is a second lock.

### 3. Copy the two connection values

In **Project Settings → API** copy:

- **Project URL** (looks like `https://xxxx.supabase.co`)
- **anon public key** (the long key labelled `anon` / public)

The anon key is safe to put in the website: without login it can read
nothing, and logged in it can only reach the shop account's own rows
(Row Level Security). **Never** copy the `service_role` key into the
website or share it — that key bypasses security.

### 4. Put the website online (pick one)

**Option A — Vercel (recommended: code repo can stay private)**

1. Push this folder to a private GitHub repo (or import it in Vercel)
2. In Vercel: **Add New → Project**, import the repo.
   Framework preset: **Vite**. Build command `npm run build`,
   output directory `dist`
3. In **Project Settings → Environment Variables** add:
   - `VITE_SUPABASE_URL` = Project URL from step 3
   - `VITE_SUPABASE_ANON_KEY` = anon public key from step 3
4. Deploy. Open the Vercel URL and log in with the shop login.

**Option B — GitHub Pages (free, but the code repo is public)**

Free GitHub Pages needs a **public** repo, so anyone can see the app
*code*. Shop stock/bills still stay private behind login + security
rules, and no keys/passwords are in the code. If public code is not
acceptable, use Vercel instead.

1. Push this folder to a public GitHub repo
2. Repo **Settings → Secrets and variables → Actions → Variables**: add
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (same values as above)
3. Repo **Settings → Pages → Source: GitHub Actions**.
   The included workflow (`.github/workflows/deploy.yml`) builds and
   deploys on every push to `main`.

### 5. First use

1. Open the website on the laptop, log in
2. **Stock tab → Upload stock sheet** → choose the real Excel file from
   the laptop → check the preview/column mapping → **Import**
3. Open the same website on the phone, log in with the same account —
   the same stock is already there

### 6. Add to home screen (app icon)

- **Android (Chrome):** open the website → menu (⋮) → **Add to Home
  screen / Install app**
- **iPhone (Safari):** open the website → Share button → **Add to Home
  Screen**

It then opens full-screen with the Lucky Hardwares logo like a normal app.
Internet is needed to load/save stock (data is in the cloud, never cached
on the phone).

## Excel columns understood

Same as the earlier app. Missing columns are fine (defaults are used);
rows with no item name or a non-number selling price are skipped and reported.

| App field | Accepted column names in your sheet |
|---|---|
| Item name (required) | Item, Name, Product, Item Name, Product Name, Material |
| Category | Category, Type, Group |
| Unit | Unit, UOM |
| Buying Price | Buying Price, Buy Price, Cost, Cost Price, Purchase Price |
| Selling Price | Selling Price, Sell Price, Price, Rate, MRP, Sale Price |
| Quantity | Quantity, Stock, Qty, Stock Qty, Available, Inventory |
| Low Stock | Low Stock, Reorder, Reorder Level, Min Stock, Alert |

Export stock to Excel anytime, edit in Excel, and re-import — matching
names update in place. Export regularly as your own backup copy too.

## How security works (short version)

- Every stock/bill row belongs to the shop login (`owner_id`)
- Row Level Security is on for all tables: a login can only read/write
  its own rows; no login = no data, even with the public anon key
- Bills are created by a database function that locks the stock rows,
  verifies quantities, computes totals from database prices, and reduces
  stock in one transaction — simultaneous billing on two devices cannot
  oversell or half-save
- The service worker caches only the app shell (page/icons), never
  stock or bill data
- No secrets in code; config is only `VITE_SUPABASE_URL` +
  `VITE_SUPABASE_ANON_KEY` (see `.env.example`)

## Run locally / test / build

```bash
cd ~/workspace/projects/lucky-hardwares-private
npm install
cp .env.example .env   # then put real Supabase values in .env (local only)
npm run dev            # open the URL Vite prints
npm test               # logic + data-mapping tests (no network needed)
npm run build          # production build into dist/
```

Without `.env` values the app shows the setup screen instead of crashing.
