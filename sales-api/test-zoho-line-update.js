// ══════════════════════════════════════════════════════════════
// /api/test-zoho-line-update      (TEMPORARY — delete once the fix is confirmed)
// Isolated test: Supabase (Zoho_Invoice_Config) → Zoho invoice line items
//
// Does ONLY this:
//   1. Reads one row from Zoho_Invoice_Config
//   2. Fetches one Zoho invoice
//   3. Reports how every Zoho line matches (or fails to match) a Supabase column
//   4. With apply:true — PUTs the new rates, re-fetches the invoice and checks
//      that Zoho actually stored them
//
// Does NOT: read email, parse PDFs, sign / mark sent, or charge Stitch.
//
// POST body (JSON):
//   store    Zoho_Invoice_Config.shopify_store_name   (or use client)
//   client   Zoho_Invoice_Config.client_id
//   invoice  Zoho invoice number (INV-0152) or invoice_id.
//            If omitted, uses current_invoice_id from the Supabase row.
//   apply    true = write to Zoho. Omitted/false = dry run, nothing changes.
//
// Auth: Authorization: Bearer <CRON_SECRET>   (same as /api/process-shopify-bills)
// Uses the env vars already in Vercel: ZOHO_ORG_ID, ZOHO_CLIENT_ID,
// ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, CRON_SECRET.
// ══════════════════════════════════════════════════════════════

// Same Supabase project + anon key that process-shopify-bills.js already uses.
// If SUPABASE_SERVICE_ROLE_KEY is set in Vercel it is used instead.
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://mhwjrskbnggfdcaniigr.supabase.co').replace(/\/$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';
const SUPABASE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const USING_ANON    = !process.env.SUPABASE_SERVICE_ROLE_KEY;
const ZOHO_ORG_ID   = process.env.ZOHO_ORG_ID;
const ZOHO_ACCOUNTS = process.env.ZOHO_ACCOUNTS_URL || 'https://accounts.zoho.com';
const ZOHO_API      = process.env.ZOHO_API_URL      || 'https://www.zohoapis.com/books/v3';
const CONFIG_TABLE  = 'Zoho_Invoice_Config';

// Supabase column → label of the line on the Zoho invoice.
// A line matches if EITHER its item name OR its description equals the label
// (case and extra spaces are ignored).
const LINE_ITEM_MAP = {
  shopify_total:     'Shopify Total',
  revenue_share:     'Revenue Share',
  bitsy_admin:       'Bitsy Admin',
  bitsy_auto:        'Bitsy Auto',
  managed_services:  'Managed Services',
  bitsy_integration: 'Bitsy Integration',
};

const norm  = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const round = n => Math.round(Number(n) * 100) / 100;

// An error that carries the step it happened in, so the response says where it stopped.
class StepError extends Error {
  constructor(step, message, detail) { super(message); this.step = step; this.detail = detail; }
}

// ── Supabase ──────────────────────────────────────────────────
async function getConfig({ client, store }) {
  const filter = client !== undefined && client !== null && client !== ''
    ? `client_id=eq.${encodeURIComponent(client)}`
    : `shopify_store_name=eq.${encodeURIComponent(store)}`;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${CONFIG_TABLE}?${filter}&select=*`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  });
  const text = await res.text();
  if (!res.ok) throw new StepError('supabase', `Supabase ${res.status}: ${text}`);
  const rows = JSON.parse(text);
  if (!rows.length) {
    throw new StepError('supabase',
      `Supabase returned 0 rows from ${CONFIG_TABLE} for ${filter}. ` +
      (USING_ANON
        ? 'The anon key is in use: if Row Level Security is on for this table it returns an empty result instead of an error. Check the store name / client id, or add SUPABASE_SERVICE_ROLE_KEY in Vercel.'
        : 'Check the store name / client id.'));
  }
  return { row: rows[0], matchedRows: rows.length };
}

// ── Zoho ──────────────────────────────────────────────────────
async function getZohoToken() {
  const res = await fetch(`${ZOHO_ACCOUNTS}/oauth/v2/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: process.env.ZOHO_REFRESH_TOKEN,
      client_id:     process.env.ZOHO_CLIENT_ID,
      client_secret: process.env.ZOHO_CLIENT_SECRET,
      grant_type:    'refresh_token',
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.access_token) {
    throw new StepError('zoho_token', `Zoho token refresh failed: ${data.error || JSON.stringify(data)}`);
  }
  return data.access_token;
}

async function zoho(token, method, pathAndQuery, body) {
  const sep = pathAndQuery.includes('?') ? '&' : '?';
  const res = await fetch(`${ZOHO_API}${pathAndQuery}${sep}organization_id=${ZOHO_ORG_ID}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { code: -1, message: text.substring(0, 500) }; }
  return { httpStatus: res.status, data };
}

async function resolveInvoiceId(token, ref) {
  if (/^\d{10,}$/.test(ref)) return ref; // already an invoice_id
  const { data } = await zoho(token, 'GET', `/invoices?invoice_number=${encodeURIComponent(ref)}`);
  const hit = (data.invoices || []).find(i => norm(i.invoice_number) === norm(ref));
  if (!hit) throw new StepError('zoho_find_invoice', `No Zoho invoice found with number "${ref}" (code ${data.code}: ${data.message})`);
  return hit.invoice_id;
}

async function getInvoice(token, invoiceId) {
  const { httpStatus, data } = await zoho(token, 'GET', `/invoices/${invoiceId}`);
  if (data.code !== 0 || !data.invoice) {
    throw new StepError('zoho_get_invoice', `Could not fetch invoice ${invoiceId} (HTTP ${httpStatus}, code ${data.code}): ${data.message}`);
  }
  return data.invoice;
}

// ── Matching ──────────────────────────────────────────────────
function buildPlan(invoice, config) {
  const usedKeys = new Set();
  const plan = (invoice.line_items || []).map(item => {
    const key = Object.keys(LINE_ITEM_MAP).find(k => {
      const label = norm(LINE_ITEM_MAP[k]);
      return label === norm(item.name) || label === norm(item.description);
    });
    const oldRate = Number(item.rate) || 0;
    let newRate   = oldRate;
    let result    = 'NO MATCH - left unchanged';

    if (key) {
      usedKeys.add(key);
      const raw = config[key];
      if (raw === null || raw === undefined || raw === '') {
        result = `matched ${key}, but Supabase value is empty - left unchanged`;
      } else if (Number.isNaN(Number(raw))) {
        result = `matched ${key}, but Supabase value "${raw}" is not a number - left unchanged`;
      } else {
        newRate = Number(raw);
        result  = newRate === oldRate ? `matched ${key} (already correct)` : `matched ${key}`;
      }
    }
    return { item, key, oldRate, newRate, result };
  });
  const unusedKeys = Object.keys(LINE_ITEM_MAP).filter(k => !usedKeys.has(k));
  return { plan, unusedKeys };
}

// Send every existing line back (Zoho deletes lines that are left out of a PUT),
// keeping the fields that identify the line and its tax, and changing only the rate.
function toPutLine(p) {
  const i = p.item;
  const line = { line_item_id: i.line_item_id, rate: p.newRate, quantity: i.quantity ?? 1 };
  for (const f of ['item_id', 'name', 'description', 'item_order', 'unit', 'tax_id', 'discount', 'account_id']) {
    if (i[f] !== undefined && i[f] !== null && i[f] !== '') line[f] = i[f];
  }
  return line;
}

// ── Entry point ───────────────────────────────────────────────
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  // This endpoint can change invoices, so it always requires the secret.
  if (!process.env.CRON_SECRET) {
    return res.status(500).json({ error: 'CRON_SECRET is not set in Vercel - refusing to run unprotected.' });
  }
  if (req.headers['authorization'] !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const body    = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const apply   = body.apply === true;
  const out     = { mode: apply ? 'APPLY' : 'DRY RUN (nothing changed)', supabaseKey: USING_ANON ? 'anon' : 'service role' };

  try {
    const hasClient = body.client !== undefined && body.client !== null && body.client !== '';
    if (!hasClient && !body.store) {
      throw new StepError('input', 'Pass "store" (shopify_store_name) or "client" (client_id) in the JSON body.');
    }
    const missing = ['ZOHO_ORG_ID', 'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN'].filter(n => !process.env[n]);
    if (missing.length) throw new StepError('env', `Missing Vercel env vars: ${missing.join(', ')}`);

    // 1. Supabase
    const { row: config, matchedRows } = await getConfig(body);
    out.supabase = {
      client_id:              config.client_id,
      shopify_store_name:     config.shopify_store_name,
      current_invoice_id:     config.current_invoice_id,
      current_invoice_number: config.current_invoice_number,
      ...Object.fromEntries(Object.keys(LINE_ITEM_MAP).map(k => [k, config[k]])),
    };
    if (matchedRows > 1) out.supabase.warning = `${matchedRows} config rows matched - used the first.`;

    // 2. Zoho invoice
    const invoiceRef = body.invoice || config.current_invoice_id;
    if (!invoiceRef) {
      throw new StepError('input', 'No "invoice" given and current_invoice_id is empty in Supabase. Pass "invoice": "INV-xxxx".');
    }
    const token     = await getZohoToken();
    const invoiceId = await resolveInvoiceId(token, String(invoiceRef));
    const before    = await getInvoice(token, invoiceId);
    out.invoice = {
      invoice_number: before.invoice_number,
      invoice_id:     before.invoice_id,
      customer:       before.customer_name,
      status:         before.status,
      total:          round(before.total),
      rates_are:      before.is_inclusive_tax ? 'tax-inclusive' : 'tax-exclusive',
    };

    // 3. Matching
    const { plan, unusedKeys } = buildPlan(before, config);
    out.matching = plan.map(p => ({
      zoho_name:        p.item.name || '',
      zoho_description: p.item.description || '',
      current_rate:     round(p.oldRate),
      new_rate:         round(p.newRate),
      result:           p.result,
    }));
    out.supabase_columns_with_no_invoice_line = unusedKeys.map(k => `${k} (looking for a line called "${LINE_ITEM_MAP[k]}")`);

    if (!plan.some(p => p.key)) {
      throw new StepError('matching',
        'None of the Zoho lines matched a Supabase column. Compare zoho_name / zoho_description in "matching" with LINE_ITEM_MAP - that mismatch is the bug.');
    }

    const changes = plan.filter(p => p.newRate !== p.oldRate);
    out.lines_to_change = changes.length;
    if (!changes.length) {
      out.summary = 'Nothing to change - every matched line already has the Supabase value.';
      return res.status(200).json(out);
    }

    const putBody = { line_items: plan.map(toPutLine), reason: 'Bitsy billing update (isolated test)' };
    out.put_body = putBody;

    if (!apply) {
      out.summary = `DRY RUN: ${changes.length} line(s) would change. Send "apply": true to write to Zoho.`;
      return res.status(200).json(out);
    }

    // 4. Write
    const put = await zoho(token, 'PUT', `/invoices/${invoiceId}`, putBody);
    out.zoho_put = { http_status: put.httpStatus, code: put.data.code, message: put.data.message };
    if (put.data.code !== 0) {
      throw new StepError('zoho_put', `Zoho rejected the update: ${put.data.message}`, put.data);
    }

    // 5. Verify by reading the invoice back (don't trust the PUT response alone)
    const after = await getInvoice(token, invoiceId);
    out.verification = plan.map(p => {
      const now    = (after.line_items || []).find(l => l.line_item_id === p.item.line_item_id);
      const stored = now ? Number(now.rate) : NaN;
      return {
        line:   p.item.name || p.item.description,
        sent:   round(p.newRate),
        stored: now ? round(stored) : 'LINE MISSING',
        ok:     !!now && Math.abs(stored - p.newRate) < 0.005,
      };
    });
    out.invoice_after = { status: after.status, total_before: round(before.total), total_after: round(after.total) };

    if (out.verification.some(v => !v.ok)) {
      throw new StepError('verification', 'Zoho accepted the PUT but did not store every rate. See "verification" for which lines.');
    }
    out.summary = 'All line items updated and confirmed in Zoho.';
    return res.status(200).json(out);

  } catch (err) {
    out.failed_at = err.step || 'unexpected';
    out.error     = err.message;
    if (err.detail) out.zoho_detail = err.detail;
    return res.status(err.step === 'input' ? 400 : 500).json(out);
  }
};
