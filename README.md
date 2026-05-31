# Bitsy Client Dashboard

A private client reporting portal for Bitsy agency clients. Clients log in to view their Shopify, Google Ads, Meta Ads, and invoice data in one place.

---

## Tech Stack

| Layer | Tool |
|---|---|
| Frontend | Next.js (React) |
| Hosting | Vercel |
| Repository | GitHub |
| Database & Auth | Supabase |
| Financial Data | ZOHO Books |
| Ad Data | Shopify, Google Ads, Meta Ads APIs |

---

## Project Structure

```
bitsy-dashboard/
├── pages/
│   ├── index.js              # Login page
│   ├── dashboard/
│   │   ├── overview.js
│   │   ├── shopify.js
│   │   ├── google.js
│   │   ├── meta.js
│   │   ├── invoices.js
│   │   └── rev-share.js      # Placeholder — coming soon
├── lib/
│   ├── supabaseClient.js     # Supabase initialisation
│   └── zoho.js               # ZOHO token refresh + API calls
├── components/
│   ├── Sidebar.js
│   ├── TopBar.js
│   └── StatCard.js
├── data/                     # Static JSON mock data (for HTML prototype)
│   ├── overview.json
│   ├── shopify.json
│   ├── google.json
│   ├── meta.json
│   ├── invoices.json
│   └── revshare.json
├── public/
│   └── bitsy-dashboard.html  # Standalone HTML prototype
├── .env.local                # Local env vars — never commit this
├── .gitignore
└── vercel.json
```

---

## Pages

### Login
- Email + password authentication via Supabase Auth
- Forgot password (Supabase sends reset email)
- No sign-up — clients are pre-configured by Bitsy staff

### Overview
Blended view across all channels showing Total Revenue, Ad Spend, Blended ROAS, and Orders. Includes a revenue-over-time line chart and channel breakdown doughnut.

### Shopify
Revenue, Orders, AOV, and Sessions. Daily revenue bar chart, top products table, and traffic source breakdown with conversion rates.

### Google Ads
Spend, ROAS, Impressions, Clicks, CTR, Conversions, and CPA. Spend vs Revenue chart and campaign-level table.

### Meta Ads
Same metrics as Google. Spend vs Revenue chart and campaign-level table with objective column.

### Invoices
Pulls from ZOHO Books via the client's `zoho_contact_id`. Shows outstanding, overdue, and paid summaries plus full invoice history with status badges.

### Rev Share
Placeholder — to be scoped and built in a future sprint.

---

## Supabase Tables

### `clients`
Master client record. One row per client.

| Column | Type | Notes |
|---|---|---|
| id | uuid | Primary key |
| full_name | text | |
| company_name | text | |
| email | text | Unique |
| is_active | boolean | Toggle access |
| created_at | timestamptz | |

### `profiles`
Extends Supabase `auth.users`. Links auth identity to a client record.

| Column | Type | Notes |
|---|---|---|
| id | uuid | FK → auth.users.id |
| client_id | uuid | FK → clients.id |
| role | text | `client` or `admin` |
| last_login | timestamptz | |

### `ZOHO_Customer_API`
One row per client. Stores only the ZOHO contact ID — all ZOHO OAuth credentials live in Vercel environment variables.

| Column | Type | Notes |
|---|---|---|
| id | uuid | Primary key |
| client_id | uuid | FK → clients.id |
| zoho_contact_id | text | Customer record in ZOHO Books |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### `shopify_credentials`

| Column | Type | Notes |
|---|---|---|
| id | uuid | Primary key |
| client_id | uuid | FK → clients.id |
| shop_domain | text | e.g. store.myshopify.com |
| access_token | text | Admin API token |
| api_version | text | e.g. 2024-01 |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### `meta_credentials`

| Column | Type | Notes |
|---|---|---|
| id | uuid | Primary key |
| client_id | uuid | FK → clients.id |
| ad_account_id | text | e.g. act_XXXXXXXXX |
| access_token | text | Long-lived token |
| pixel_id | text | |
| business_id | text | |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### `google_credentials`

| Column | Type | Notes |
|---|---|---|
| id | uuid | Primary key |
| client_id | uuid | FK → clients.id |
| google_customer_id | text | Google Ads customer ID |
| ga4_property_id | text | GA4 property ID |
| refresh_token | text | OAuth refresh token |
| oauth_client_id | text | Google Cloud OAuth client ID |
| oauth_client_secret | text | Encrypted |
| created_at | timestamptz | |
| updated_at | timestamptz | |

---

## Row Level Security (RLS)

RLS is enabled on all tables. Clients can only `SELECT` their own rows via `auth.uid() = client_id`. All `INSERT`, `UPDATE`, and `DELETE` operations require the `service_role` key, which is only available server-side via Vercel API routes.

---

## Environment Variables

### `.env.local` (local development — never commit)

```env
NEXT_PUBLIC_SUPABASE_URL=https://ltsjjfahdguerevujdzh.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key_here
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key_here

ZOHO_CLIENT_ID=your_zoho_client_id
ZOHO_CLIENT_SECRET=your_zoho_client_secret
ZOHO_REFRESH_TOKEN=your_zoho_refresh_token
ZOHO_ORGANIZATION_ID=your_zoho_org_id
```

### Vercel
Add the same variables under **Project Settings → Environment Variables** in the Vercel dashboard. Vercel injects these at build and runtime — they are never exposed in the repository.

---

## Local Development

```bash
# Clone the repo
git clone https://github.com/your-org/bitsy-dashboard.git
cd bitsy-dashboard

# Install dependencies
npm install

# Create your local env file
cp .env.example .env.local
# Then fill in your values

# Run the dev server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Deployment

The app deploys automatically via Vercel on every push to the `main` branch.

1. Push to `main` on GitHub
2. Vercel detects the push and triggers a build
3. Build runs `next build`
4. App goes live at your Vercel domain

For preview deployments, push to any non-`main` branch — Vercel creates a unique preview URL automatically.

---

## Adding a New Client

1. Create the user in **Supabase → Authentication → Users** with their email and a temporary password
2. Copy their `auth.users.id` (UUID)
3. Insert a row into `clients` with their details, using the UUID as the `id`
4. Insert rows into each credentials table (`shopify_credentials`, `meta_credentials`, `google_credentials`, `ZOHO_Customer_API`) with `client_id` set to their UUID
5. Send the client their login URL and temporary password — they can reset it via Forgot Password

---

## Roadmap

- [ ] Wire login to Supabase Auth (replace demo credentials)
- [ ] Live Shopify API integration
- [ ] Live Google Ads API integration
- [ ] Live Meta Ads API integration
- [ ] Live ZOHO Books integration for invoices
- [ ] Staff login with client selector
- [ ] Rev Share page
- [ ] Date range picker for all pages
- [ ] Email summary reports

---

## Notes

- The `bitsy-dashboard.html` file in `/public` is a standalone HTML prototype with mock JSON data baked in. It is not the production app — it was used to validate the UI before the Next.js build.
- Never expose the `SUPABASE_SERVICE_ROLE_KEY` or any ZOHO credentials in client-side code. These must only be used in Next.js API routes (`/pages/api/`).
