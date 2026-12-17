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
