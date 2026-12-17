# Bitsy Auto

Usage, billing and fitment-brand control for the Bitsy Auto vehicle-data API.

```
Client's Supabase function ──X-Bitsy-Key──► gateway (Cloudflare Worker) ──► TecDoc connection
                                               │ checks key, brands, allowance; counts every call
                                               ▼
                                     bitsy-auto-control (Supabase)
                                               ▲
                     Bitsy Dashboard /auto ────┘ (server-side only, secret key)
```

- `db/` — the bitsy-auto-control database, in the order it was applied (001–010), plus the 547 TecDoc brands.
- `gateway/worker.js` — the Cloudflare Worker. Paste into the Worker editor and deploy.
- The dashboard pages are in `pages/auto`, their API in `pages/api/auto`, shared code in `lib/auto`.

## Pricing rules (stored in the `plans` table)
- Package fee covers its API calls; per-call price R0,0167.
- Calls above the allowance: per-call price + R0,003 (never blocked unless set to block).
- Extra brands: blocks of 10, each +5% (flat) on the per-call price and the fee.
- VIN searches: R0,88 each, separate from the package.
- Package changes start on the customer's next billing cycle (cycles run from each customer's start day).
- Prices exclude VAT. Only successful lookups are charged.

## Vercel environment variables
| Name | Value |
|---|---|
| `AUTO_SUPABASE_URL` | `https://ymrihttvjhqmikwmbzhv.supabase.co` |
| `AUTO_SUPABASE_SECRET_KEY` | a secret key of bitsy-auto-control (server only) |
| `AUTO_OWNER_EMAILS` | comma-separated owner emails |
| `APP_URL` | public address of the dashboard, used in invite emails |
