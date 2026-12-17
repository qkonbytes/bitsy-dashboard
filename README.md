# Bitsy Dashboard

Internal dashboard for Q-KON Bytes and Bitsy partners. First product: **Bitsy Auto** (`/auto`). Sales and Bridge will be added as further sections.

- Next.js (pages router), hosted on Vercel.
- Logins: the Bitsy Dashboard Supabase project. Bitsy Auto data: the `bitsy-auto-control` project, read only on the server.
- See `bitsy-auto/README.md` for the gateway, database and pricing rules, and `.env.local.example` for the Vercel settings.

```
npm install
cp .env.local.example .env.local   # fill in the values
npm run dev
```

## Bitsy Sales (`/sales`)
The Bitsy Sales app from the `bitsy-sales` repo, unchanged:
- `public/sales-app/index.html` — the Sales portal (own sign-in against the Bitsy Sales Supabase project), shown in the dashboard's Sales tab.
- `sales-api/` — its serverless functions, byte-for-byte. `pages/api/<name>.js` serves each one at its original address (`/api/webhook`, `/api/stitch-payment`, …).
- `vercel.json` — its daily cron (`/api/process-shopify-bills`, 06:00 UTC). Crons only run on production deployments.
- Environment variables keep their original names (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STITCH_*`, `ZOHO_*`, `IMAP_*`, `RESEND_*`, `CRON_SECRET`, `APP_BASE_URL`). The dashboard's own key is therefore `DASHBOARD_SUPABASE_SERVICE_ROLE_KEY`.
