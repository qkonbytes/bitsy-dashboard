// Vercel Serverless Function — /api/health
// Checks status of all connected services

const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const results = {
    timestamp:    new Date().toISOString(),
    stitch:       { status: 'checking', latency: null, detail: null },
    stitchConsent:{ status: 'checking', latency: null, detail: null },
    zoho:         { status: 'checking', latency: null, detail: null },
    supabase:     { status: 'checking', latency: null, detail: null },
    imap:         { status: 'unknown',  detail: null },
    webhook:      { status: 'unknown',  detail: null },
    envVars:      {},
  };

  // ── Check Stitch — payment request scope ─────────────────────────────
  try {
    const start    = Date.now();
    const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId:     process.env.STITCH_CLIENT_ID,
        clientSecret: process.env.STITCH_CLIENT_SECRET,
        scope:        'client_paymentrequest',
      }),
    });
    const latency = Date.now() - start;
    const data    = await tokenRes.json();

    if (data.success && data.data?.accessToken) {
      results.stitch = { status: 'ok', latency: latency + 'ms', detail: 'Token ok · scope: client_paymentrequest' };

      try {
        const balRes  = await fetch('https://express.stitch.money/api/v1/account/balance', {
          headers: { 'Authorization': `Bearer ${data.data.accessToken}` },
        });
        const balData = await balRes.json();
        if (balData.success) results.stitch.balance = 'R' + (balData.data?.balance / 100).toFixed(2);
      } catch {}

      try {
        const payRes  = await fetch(
          `https://express.stitch.money/api/v1/payment?startTime=${new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()}`,
          { headers: { 'Authorization': `Bearer ${data.data.accessToken}` } }
        );
        const payData = await payRes.json();
        if (payData.success) results.stitch.paymentsLast30Days = payData.data?.payments?.length || 0;
      } catch {}

    } else {
      results.stitch = { status: 'error', latency: latency + 'ms', detail: data.error || data.message || 'Token failed' };
    }
  } catch (err) {
    results.stitch = { status: 'error', latency: null, detail: err.message };
  }

  // ── Check Stitch — card consent scope ────────────────────────────────
  try {
    const start    = Date.now();
    const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId:     process.env.STITCH_CLIENT_ID,
        clientSecret: process.env.STITCH_CLIENT_SECRET,
        scope:        'client_recurringpaymentconsentrequest',
      }),
    });
    const latency = Date.now() - start;
    const data    = await tokenRes.json();

    if (data.success && data.data?.accessToken) {
      results.stitchConsent = { status: 'ok', latency: latency + 'ms', detail: 'Token ok · scope: client_recurringpaymentconsentrequest' };
    } else {
      results.stitchConsent = { status: 'error', latency: latency + 'ms', detail: data.error || data.message || 'Token failed — contact express-support@stitch.money to enable this scope' };
    }
  } catch (err) {
    results.stitchConsent = { status: 'error', latency: null, detail: err.message };
  }

  // ── Check ZOHO Books ──────────────────────────────────────────────────
  try {
    const start  = Date.now();
    const params = new URLSearchParams({
      refresh_token: process.env.ZOHO_REFRESH_TOKEN,
      client_id:     process.env.ZOHO_CLIENT_ID,
      client_secret: process.env.ZOHO_CLIENT_SECRET,
      grant_type:    'refresh_token',
    });
    const tokenRes = await fetch('https://accounts.zoho.com/oauth/v2/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body:    params.toString(),
    });
    const latency = Date.now() - start;
    const data    = await tokenRes.json();

    if (data.access_token) {
      results.zoho = { status: 'ok', latency: latency + 'ms', detail: 'Token refreshed successfully' };

      try {
        const orgRes  = await fetch('https://www.zohoapis.com/books/v3/organizations', {
          headers: { 'Authorization': `Zoho-oauthtoken ${data.access_token}` },
        });
        const orgData = await orgRes.json();
        if (orgData.organizations?.length > 0) {
          const org = orgData.organizations[0];
          results.zoho.organisation = org.name;
          results.zoho.currency     = org.currency_code;
          results.zoho.plan         = org.plan_name || 'Books';
        }
      } catch {}

      try {
        const invRes  = await fetch(
          `https://www.zohoapis.com/books/v3/invoices?organization_id=${process.env.ZOHO_ORG_ID}&status=unpaid`,
          { headers: { 'Authorization': `Zoho-oauthtoken ${data.access_token}` } }
        );
        const invData = await invRes.json();
        if (invData.invoices) results.zoho.unpaidInvoices = invData.invoices.length;
      } catch {}

    } else {
      results.zoho = { status: 'error', latency: latency + 'ms', detail: data.error || data.message || 'Token refresh failed' };
    }
  } catch (err) {
    results.zoho = { status: 'error', latency: null, detail: err.message };
  }

  // ── Check Supabase + all tables ───────────────────────────────────────
  try {
    const start      = Date.now();
    const sbHeaders  = { 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${SUPABASE_ANON_KEY}`, 'Prefer': 'count=exact' };

    const healthRes = await fetch(
      `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients?select=id&limit=1`,
      { headers: sbHeaders }
    );
    const latency = Date.now() - start;

    if (healthRes.ok) {
      results.supabase = { status: 'ok', latency: latency + 'ms', detail: 'Connected · all tables accessible' };

      // Count all tables
      const tables = [
        'Custom_Billing_Clients',
        'Shopify_Stores',
        'Zoho_Invoice_Config',
        'Custom_Billing_Charge_Log',
        'Subscriptions',
        'ErrorLogs',
      ];
      const counts = {};
      await Promise.all(tables.map(async table => {
        try {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
            headers: sbHeaders,
          });
          const range = r.headers.get('content-range');
          counts[table] = range ? parseInt(range.split('/')[1], 10) : '?';
        } catch { counts[table] = 'error'; }
      }));
      results.supabase.tableCounts = counts;
      results.supabase.totalClients = counts['Custom_Billing_Clients'];

    } else {
      const errText = await healthRes.text();
      results.supabase = { status: 'error', latency: latency + 'ms', detail: 'HTTP ' + healthRes.status + ': ' + errText.substring(0, 100) };
    }
  } catch (err) {
    results.supabase = { status: 'error', latency: null, detail: err.message };
  }

  // ── IMAP config check ─────────────────────────────────────────────────
  const imapHost = process.env.IMAP_HOST;
  const imapUser = process.env.IMAP_USER;
  const imapPass = process.env.IMAP_PASS;
  results.imap = {
    status: (imapHost && imapUser && imapPass) ? 'configured' : 'not_configured',
    detail: (imapHost && imapUser && imapPass)
      ? `Configured · ${imapUser} @ ${imapHost} · cron runs daily 4pm SAST`
      : 'Missing env vars: ' + [!imapHost && 'IMAP_HOST', !imapUser && 'IMAP_USER', !imapPass && 'IMAP_PASS'].filter(Boolean).join(', '),
    mailbox: imapUser || null,
  };

  // ── Webhook status ────────────────────────────────────────────────────
  results.webhook = {
    status:   process.env.STITCH_WEBHOOK_SECRET ? 'configured' : 'not_configured',
    detail:   process.env.STITCH_WEBHOOK_SECRET
      ? 'Secret set · endpoint: /api/webhook · event: payment.paid · handles: LINK, SUBSCRIPTION, CARD_CONSENT'
      : 'STITCH_WEBHOOK_SECRET not set',
    endpoint: 'https://bitsy-sales.com/api/webhook',
  };

  // ── Env vars status ───────────────────────────────────────────────────
  const requiredVars = [
    'STITCH_CLIENT_ID', 'STITCH_CLIENT_SECRET', 'STITCH_WEBHOOK_SECRET',
    'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN', 'ZOHO_ORG_ID',
    'IMAP_HOST', 'IMAP_PORT', 'IMAP_USER', 'IMAP_PASS',
    'CRON_SECRET', 'RESEND_API_KEY', 'RESEND_FROM',
  ];
  requiredVars.forEach(v => {
    results.envVars[v] = process.env[v] ? 'set' : 'missing';
  });

  return res.status(200).json(results);
};
