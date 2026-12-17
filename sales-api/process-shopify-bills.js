// ══════════════════════════════════════════════════════════════
// /api/process-shopify-bills
// Vercel cron job — runs daily (schedule is set in vercel.json)
// 1. Connects to IMAP (the mailbox set as IMAP_USER in Vercel)
// 2. Fetches unread emails, then moves them to the Archive folder
// 3. Parses PDF attachment → store name + Shopify bill total (ZAR)
// 4. Matches store to Supabase client
// 5. Calls Shopify Orders API → sums actual store sales for the period
// 6. Calculates revenue_share = store_sales × rev_share %
// 7. Updates Zoho_Invoice_Config:
//      shopify_total = Shopify bill (1:1 pass-through to client)
//      revenue_share = store_sales × rev_share % (separate charge)
// 8. Finds latest unpaid Zoho invoice → updates all line items from
//    Zoho_Invoice_Config → reads the invoice back to confirm the rates stuck
// 9. Marks the invoice Sent (if it is not already) → confirms → charges card via Stitch
// ══════════════════════════════════════════════════════════════

const { ImapFlow }     = require('imapflow');
const { simpleParser } = require('mailparser');
const pdfParse         = require('pdf-parse');
const { logError }     = require('./_errorLogger');

const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';
const ZOHO_ORG_ID       = process.env.ZOHO_ORG_ID;
const ZOHO_API          = 'https://www.zohoapis.com/books/v3';
const PROCESSED_FOLDER  = 'Archive';
const SHOPIFY_API_VER   = '2024-01';

// Public address of this app, used to call /api/zoho-mark-sent.
// (VERCEL_URL is the per-deployment address, which Vercel can put behind a login.)
const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://bitsy-sales.com').replace(/\/$/, '');

// Supabase column → Zoho line item label.
// A line matches if its item name OR its description equals the label
// (case and extra spaces are ignored).
const LINE_ITEM_MAP = {
  shopify_total:     'Shopify Total',
  revenue_share:     'Revenue Share',
  bitsy_admin:       'Bitsy Admin',
  bitsy_auto:        'Bitsy Auto',
  managed_services:  'Managed Services',
  bitsy_integration: 'Bitsy Integration',
};

// Zoho statuses that mean "already sent to the customer and awaiting payment".
// An invoice whose due date has passed shows as "overdue", not "sent".
const SENT_STATUSES = ['sent', 'viewed', 'overdue', 'unpaid', 'partially_paid'];

const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// ── Entry point ───────────────────────────────────────────────
module.exports = async (req, res) => {
  const auth = req.headers['authorization'];

  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const results = [];
  const errors  = [];

  const imap = new ImapFlow({
    host:   process.env.IMAP_HOST,
    port:   parseInt(process.env.IMAP_PORT || '993', 10),
    secure: true,
    auth: {
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
    },
    logger: false,
  });

  try {
    await imap.connect();
    console.log('IMAP connected to:', process.env.IMAP_HOST, 'as:', process.env.IMAP_USER);

    await ensureFolder(imap, PROCESSED_FOLDER);
    await imap.mailboxOpen('INBOX');
    console.log('INBOX opened');

    const uids = await imap.search({ unseen: true }, { uid: true });
    console.log('Unread UIDs found:', uids?.length || 0);

    if (!uids || uids.length === 0) {
      await imap.logout();
      return res.json({ message: 'No new emails', processed: 0 });
    }

    // Download all emails first — keeps the IMAP connection brief.
    // No other IMAP command may run inside this loop (it stalls the connection),
    // so the move to Archive happens after the loop has finished.
    const downloaded = [];
    for await (const message of imap.fetch(uids, { source: true, uid: true }, { uid: true })) {
      downloaded.push({ uid: message.uid, source: message.source });
    }

    const moved = [];
    try {
      await imap.messageMove(downloaded.map(d => d.uid), PROCESSED_FOLDER, { uid: true });
      moved.push(...downloaded.map(d => d.uid));
      console.log(`Moved ${moved.length} email(s) to ${PROCESSED_FOLDER}`);
    } catch (moveErr) {
      console.warn(`Could not move emails to ${PROCESSED_FOLDER}:`, moveErr.message);
      errors.push({ step: 'archive', error: `Could not move emails to ${PROCESSED_FOLDER}: ${moveErr.message}` });
    }

    await imap.logout();
    console.log(`IMAP closed — processing ${downloaded.length} downloaded emails`);

    for (const { uid, source } of downloaded) {
      try {
        const result = await processMessage(source);
        if (result) results.push(result);
      } catch (err) {
        errors.push({ uid, error: err.message });
        await logError({
          page:      'custom-billing',
          errorCode: 'MESSAGE_PROCESS_ERROR',
          message:   `Failed to process email UID ${uid}: ${err.message}`,
          context:   { uid },
          notify:    false,
        });
      }
    }

    return res.json({
      processed:   results.length,
      error_count: errors.length,
      archived:    moved.length,
      results,
      errors,
    });

  } catch (err) {
    console.error('IMAP error:', err);
    try { await imap.logout(); } catch { /* already closed */ }

    await logError({
      page:      'custom-billing',
      errorCode: 'IMAP_CONNECT_ERROR',
      message:   err.message,
      context:   {},
      notify:    false,
    });

    return res.status(500).json({ error: err.message });
  }
};


// ── Process one email ─────────────────────────────────────────
async function processMessage(source) {
  if (!source) throw new Error('No email source provided');

  const parsed   = await simpleParser(source);
  const fromAddr = parsed.from?.value?.[0]?.address || '';

  const pdfAttachment = (parsed.attachments || []).find(a =>
    a.contentType === 'application/pdf' ||
    (a.filename || '').toLowerCase().endsWith('.pdf')
  );

  const isShopifySender = fromAddr.includes('shopify.com');

  if (!isShopifySender && !pdfAttachment) {
    console.log(`Skipping email from ${fromAddr} — not from Shopify and no PDF attached`);
    return null;
  }
  if (!isShopifySender) {
    console.log(`Forwarded email from ${fromAddr} — processing PDF: ${pdfAttachment?.filename}`);
  }
  if (!pdfAttachment) {
    throw new Error(`No PDF attachment in email: ${parsed.subject}`);
  }

  // Try extracting store name from email body first
  const emailBody      = parsed.text || parsed.html || '';
  const bodyStoreMatch = emailBody.match(/Your Shopify store,\s+(.+?),\s+has been charged/i);
  const bodyStoreName  = bodyStoreMatch ? bodyStoreMatch[1].trim() : null;
  if (bodyStoreName) console.log(`Store name from email body: ${bodyStoreName}`);

  // Extract store name + Shopify bill total from PDF
  const {
    storeName: pdfStoreName,
    shopifyBillTotal: extractedTotal,
    billPeriodEnd,
  } = extractFromPdf((await pdfParse(pdfAttachment.content)).text);

  const storeName = bodyStoreName || pdfStoreName;
  console.log(`Store name: ${storeName} (source: ${bodyStoreName ? 'email body' : 'PDF'})`);

  if (!storeName)      throw new Error(`Could not extract store name from PDF: ${parsed.subject}`);
  if (!extractedTotal) throw new Error(`Could not extract ZAR total from PDF for: ${storeName}`);

  const shopifyBillTotal = extractedTotal;
  console.log(`Shopify bill total: R${shopifyBillTotal}`);

  // Look up client + their Shopify store credentials
  const clientData = await findClientByStoreName(storeName);

  if (!clientData) {
    await logError({
      page:      'custom-billing',
      errorCode: 'CLIENT_NOT_FOUND',
      message:   `No client found for Shopify store: "${storeName}"`,
      context:   { storeName, shopifyBillTotal },
      notify:    true,
    });
    return { storeName, status: 'client_not_found' };
  }

  const { client, store } = clientData;

  // Billing period
  const periodEnd   = billPeriodEnd || new Date(parsed.date || Date.now());
  const cycleDays   = parseInt(client.billing_date, 10) || 30;
  const periodStart = new Date(periodEnd);
  periodStart.setDate(periodStart.getDate() - cycleDays);

  // Shopify Orders API → store sales for rev share calc
  let storeSalesZAR = 0;
  try {
    storeSalesZAR = await getShopifyStoreSales(store.shopify_url, store.shopify_token, periodStart, periodEnd);
  } catch (shopifyErr) {
    console.warn(`Shopify Orders API failed for ${store.shopify_url}: ${shopifyErr.message} — using 0 for store sales`);
    await logError({
      page:      'custom-billing',
      errorCode: 'SHOPIFY_ORDERS_API_FAILED',
      message:   `Could not fetch store sales for ${store.shopify_url}: ${shopifyErr.message}`,
      context:   { clientId: client.id, storeName, shopifyUrl: store.shopify_url },
      notify:    false,
    });
  }

  // Revenue share = actual store sales × rev share %
  const revSharePct     = parseFloat(client.revenue_share) || 0;
  const revenueShareAmt = parseFloat((storeSalesZAR * revSharePct / 100).toFixed(2));

  // Update Zoho_Invoice_Config in Supabase
  await updateInvoiceConfig(client.id, client.invoice_number, shopifyBillTotal, revenueShareAmt);

  // Get full config row
  const invoiceConfig = await getInvoiceConfig(client.id);

  // Update Zoho invoice line items
  let zohoResult = null;
  if (invoiceConfig && client.invoice_number) {
    zohoResult = await updateZohoInvoice(client.invoice_number, invoiceConfig);
  }

  // Charge the card via Stitch
  // ONLY happens after the Zoho invoice has been updated and confirmed as Sent
  let chargeResult = null;
  if (client.stitch_token && client.stitch_consent_status === 'GRANTED') {
    const amountDue = zohoResult?.amountDue || 0;

    if (amountDue > 0) {
      chargeResult = await initiateCardPayment(
        client.stitch_token,
        amountDue,
        client.id,
        periodStart,
        periodEnd,
        invoiceConfig
      );
      console.log(`Card charged: R${amountDue} (amount due on Zoho invoice)`);
    } else {
      console.warn('Zoho amount due is 0 — skipping card charge');
    }
  }

  return {
    storeName,
    shopifyBillTotal,
    storeSalesZAR,
    revenueShareAmt,
    revSharePct,
    clientId:    client.id,
    periodStart: periodStart.toISOString().slice(0, 10),
    periodEnd:   periodEnd.toISOString().slice(0, 10),
    zoho:        zohoResult,
    charge:      chargeResult,
    status:      'success',
  };
}


// ── Stitch initiate-payment ───────────────────────────────────
async function initiateCardPayment(consentRequestId, totalZAR, clientId, periodStart, periodEnd, config) {
  const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId:     process.env.STITCH_CLIENT_ID,
      clientSecret: process.env.STITCH_CLIENT_SECRET,
      scope:        'client_recurringpaymentconsentrequest',
    }),
  });
  const tokenData = await tokenRes.json();

  if (!tokenData?.data?.accessToken) {
    throw new Error('Failed to get Stitch token for card payment');
  }

  const amountCents = Math.round(totalZAR * 100);

  const payRes = await fetch(
    `https://express.stitch.money/api/v1/card-consents/${consentRequestId}/initiate-payment`,
    {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${tokenData.data.accessToken}`,
      },
      body: JSON.stringify({ amount: amountCents }),
    }
  );
  const payData = await payRes.json();

  // Log charge to Custom_Billing_Charge_Log
  const logStatus = (payRes.ok && payData.success) ? 'success' : 'failed';
  const failReason = payData?.generalErrors?.join(', ') || payData?.message;

  const logBody = {
    client_id:         clientId,
    charge_date:       new Date().toISOString().slice(0, 10),
    shopify_total:     parseFloat(config.shopify_total) || 0,
    revenue_share:     parseFloat(config.revenue_share) || 0,
    bitsy_admin:       parseFloat(config.bitsy_admin) || 0,
    bitsy_auto:        parseFloat(config.bitsy_auto) || 0,
    bitsy_integration: parseFloat(config.bitsy_integration) || 0,
    managed_services:  parseFloat(config.managed_services) || 0,
    total_charged:     totalZAR,
    stitch_payment_id: payData?.data?.payment?.id || null,
    status:            logStatus,
    error_message:     logStatus === 'failed' ? (failReason || 'Unknown error') : null,
  };

  // A logging problem must never look like a failed payment (the card may already be charged).
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/Custom_Billing_Charge_Log`, {
      method:  'POST',
      headers: { ...SB_HEADERS(), 'Prefer': 'return=minimal' },
      body:    JSON.stringify(logBody),
    });
  } catch (logErr) {
    console.warn('Could not write Custom_Billing_Charge_Log:', logErr.message);
  }

  if (!payRes.ok || !payData.success) {
    await logError({
      page:      'custom-billing',
      errorCode: 'STITCH_INITIATE_PAYMENT_FAILED',
      message:   failReason || 'Card payment failed',
      context:   { clientId, consentRequestId, totalZAR, amountCents },
      notify:    true,
    });
    throw new Error('Card payment failed: ' + (failReason || payRes.status));
  }

  return {
    paymentId: payData.data.payment.id,
    status:    payData.data.payment.status,
    amount:    totalZAR,
  };
}


// ── PDF extraction ────────────────────────────────────────────
function extractFromPdf(text) {
  const overviewMatch = text.match(/OVERVIEW[\s\r\n]+([^\n\r]+)/i);
  const accountMatch  = text.match(/Account billed[\s\r\n]+([^\n\r]+)/i);
  const storeName     = (overviewMatch?.[1] || accountMatch?.[1] || '').trim() || null;

  const totalMatch       = text.match(/\bTotal\s*R([\d,]+\.?\d*)\s*ZAR/i);
  const shopifyBillTotal = totalMatch ? parseFloat(totalMatch[1].replace(/,/g, '')) : null;

  const dateMatch     = text.match(/(?:Bill created|Paid on)\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i);
  const billPeriodEnd = dateMatch ? new Date(dateMatch[1]) : null;

  console.log('PDF extracted — store:', storeName, ', total:', shopifyBillTotal, ', date:', billPeriodEnd);

  return { storeName, shopifyBillTotal, billPeriodEnd };
}


// ── Shopify Orders API ────────────────────────────────────────
async function getShopifyStoreSales(shopifyUrl, token, periodStart, periodEnd) {
  const store   = shopifyUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const baseUrl = `https://${store}/admin/api/${SHOPIFY_API_VER}/orders.json`;
  const headers = { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' };

  let totalSales = 0;
  let pageInfo   = null;
  let firstPage  = true;

  const startISO = periodStart.toISOString();
  const endISO   = periodEnd.toISOString();
  const fields   = 'fields=current_total_price,financial_status,cancelled_at';

  do {
    const url = firstPage
      ? `${baseUrl}?status=any&created_at_min=${encodeURIComponent(startISO)}&created_at_max=${encodeURIComponent(endISO)}&limit=250&${fields}`
      : `${baseUrl}?page_info=${pageInfo}&limit=250&${fields}`;
    firstPage = false;

    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Shopify Orders API error for ${store}: ${res.status}`);

    const orders = (await res.json()).orders || [];
    for (const order of orders) {
      if (order.cancelled_at) continue;
      if (order.financial_status === 'voided') continue;
      totalSales += parseFloat(order.current_total_price || 0);
    }

    const link      = res.headers.get('link') || '';
    const nextMatch = link.match(/<[^>]*[?&]page_info=([^&>]+)[^>]*>;\s*rel="next"/);
    pageInfo = nextMatch ? nextMatch[1] : null;
  } while (pageInfo);

  return parseFloat(totalSales.toFixed(2));
}


// ── Supabase helpers ──────────────────────────────────────────
const SB_HEADERS = () => ({
  'apikey':        SUPABASE_ANON_KEY,
  'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
  'Content-Type':  'application/json',
});

async function findClientByStoreName(storeName) {
  const clientRes = await fetch(
    `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients` +
    `?shopify_store_name=ilike.${encodeURIComponent(storeName)}` +
    `&select=id,company_name,invoice_number,revenue_share,billing_date,shopify_store_name,stitch_token,stitch_consent_status` +
    `&limit=1`,
    { headers: SB_HEADERS() }
  );
  if (!clientRes.ok) throw new Error('Supabase client lookup failed: ' + clientRes.status);

  const clients = await clientRes.json();
  if (!clients?.length) return null;
  const client = clients[0];

  const storeRes = await fetch(
    `${SUPABASE_URL}/rest/v1/Shopify_Stores?client_id=eq.${client.id}&select=shopify_url,shopify_token&limit=1`,
    { headers: SB_HEADERS() }
  );
  if (!storeRes.ok) throw new Error('Supabase store lookup failed: ' + storeRes.status);

  const stores = await storeRes.json();
  if (!stores?.length) throw new Error(`No Shopify store found for client: ${client.company_name}`);

  return { client, store: stores[0] };
}

async function updateInvoiceConfig(clientId, profileName, shopifyTotal, revenueShare) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?on_conflict=client_id`, {
    method:  'POST',
    headers: { ...SB_HEADERS(), 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      client_id:     clientId,
      profile_name:  profileName,
      shopify_total: shopifyTotal,
      revenue_share: revenueShare,
      updated_at:    new Date().toISOString(),
    }),
  });

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error('Failed to upsert Zoho_Invoice_Config: ' + (e.message || res.status));
  }
}

async function getInvoiceConfig(clientId) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?client_id=eq.${clientId}&limit=1`,
    { headers: SB_HEADERS() }
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data?.[0] || null;
}


// ── Zoho helpers ──────────────────────────────────────────────
async function getZohoToken() {
  const params = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id:     process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type:    'refresh_token',
  });

  const res = await fetch('https://accounts.zoho.com/oauth/v2/token', {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    params.toString(),
  });

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error('Zoho token returned non-JSON: ' + text.substring(0, 200)); }

  if (!data.access_token) throw new Error('No Zoho access_token: ' + JSON.stringify(data));
  return data.access_token;
}

async function fetchZohoInvoice(invoiceId, headers) {
  const res  = await fetch(`${ZOHO_API}/invoices/${invoiceId}?organization_id=${ZOHO_ORG_ID}`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.code !== 0 || !data.invoice) {
    throw new Error(`Failed to fetch Zoho invoice ${invoiceId}: ${data.message || res.status}`);
  }
  return data.invoice;
}


// ── Update Zoho invoice ───────────────────────────────────────
async function updateZohoInvoice(profileName, config) {
  const token   = await getZohoToken();
  const headers = {
    'Authorization': `Zoho-oauthtoken ${token}`,
    'Content-Type':  'application/json',
  };

  // Find recurring profile → get customer_id
  const profileRes = await fetch(
    `${ZOHO_API}/recurringinvoices?organization_id=${ZOHO_ORG_ID}` +
    `&recurrence_name=${encodeURIComponent(profileName)}`,
    { headers }
  );
  const profileData = await profileRes.json();
  const profiles    = profileData.recurring_invoices || [];

  // Prefer the profile whose name matches exactly, so a loose search result
  // can never point this bill at another customer.
  const profile =
    profiles.find(p => norm(p.recurrence_name) === norm(profileName)) ||
    (profiles.length === 1 ? profiles[0] : null);
  const customerId = profile?.customer_id;

  console.log('Recurring profile:', profile?.recurrence_name, 'customer_id:', customerId);

  if (!customerId) {
    throw new Error(
      `No recurring profile found in Zoho called "${profileName}" ` +
      `(${profiles.length} result(s) returned: ${profileData.message || 'no message'})`
    );
  }

  // Find latest unpaid/draft invoice
  const custInvRes = await fetch(
    `${ZOHO_API}/invoices?organization_id=${ZOHO_ORG_ID}` +
    `&customer_id=${customerId}&sort_column=date&sort_order=D&per_page=25`,
    { headers }
  );
  const custInvData = await custInvRes.json();
  const invoices    = (custInvData.invoices || []).filter(
    i => !['paid', 'void', 'voided'].includes((i.status || '').toLowerCase())
  );

  console.log(
    'Invoices for customer:', invoices.length,
    invoices.map(i => `${i.invoice_number}:${i.status}:R${i.total}`).join(', ')
  );

  if (!invoices.length) {
    throw new Error('No unpaid/sent/draft invoices found for customer of profile: ' + profileName);
  }

  const invoiceId     = invoices[0].invoice_id;
  const invoiceNumber = invoices[0].invoice_number;
  console.log('Selected:', invoiceNumber, 'invoice_id:', invoiceId, 'total: R' + invoices[0].total);

  // Fetch full invoice to get the line items
  const before   = await fetchZohoInvoice(invoiceId, headers);
  const existing = before.line_items || [];

  console.log('Existing line items:', existing.map(i => `${i.name || i.description}:${i.rate}`).join(', '));

  // Fetch Stitch card rate from Supabase
  let cardRate = 2.9;
  try {
    const rateRes  = await fetch(
      `${SUPABASE_URL}/rest/v1/Stitch_Rates?id=eq.1&select=local_card_%25`,
      { headers: SB_HEADERS() }
    );
    const rateData = await rateRes.json();
    cardRate = parseFloat(rateData?.[0]?.['local_card_%'] || 2.9);
  } catch (e) {
    console.warn('Could not fetch Stitch rate:', e.message);
  }

  // Bitsy Admin = preset admin fee + transaction fee on all lines
  const lineSubtotal = [
    parseFloat(config.shopify_total)     || 0,
    parseFloat(config.revenue_share)     || 0,
    parseFloat(config.bitsy_auto)        || 0,
    parseFloat(config.managed_services)  || 0,
    parseFloat(config.bitsy_integration) || 0,
  ].reduce((sum, v) => sum + v, 0);

  const presetAdmin    = parseFloat(config.bitsy_admin) || 0;
  const transactionFee = parseFloat(((lineSubtotal + presetAdmin) * cardRate / 100).toFixed(2));
  const bitsyAdmin     = parseFloat((presetAdmin + transactionFee).toFixed(2));

  console.log(`Bitsy Admin: R${presetAdmin} preset + R${transactionFee} tx fee (${cardRate}%) = R${bitsyAdmin}`);

  // Work out the new rate for every existing line
  const plan = existing.map(item => {
    const key = Object.keys(LINE_ITEM_MAP).find(k => {
      const label = norm(LINE_ITEM_MAP[k]);
      return label === norm(item.name) || label === norm(item.description);
    });

    const oldRate = Number(item.rate) || 0;
    let newRate   = oldRate;

    if (key === 'bitsy_admin') {
      newRate = bitsyAdmin;
    } else if (key && config[key] !== undefined) {
      newRate = parseFloat(config[key]) || 0;
    }

    const label = item.name || item.description || '(unnamed line)';
    console.log(key ? `Updating "${label}": ${oldRate} -> ${newRate}` : `No match for "${label}" — keeping rate: ${oldRate}`);

    return { item, key, label, oldRate, newRate };
  });

  const matchedKeys = plan.filter(p => p.key).map(p => p.key);
  if (!matchedKeys.length) {
    throw new Error(
      `None of the lines on ${invoiceNumber} match LINE_ITEM_MAP. Lines found: ` +
      existing.map(i => `"${i.name || i.description}"`).join(', ')
    );
  }
  const missingKeys = Object.keys(LINE_ITEM_MAP).filter(
    k => !matchedKeys.includes(k) && (parseFloat(config[k]) || 0) !== 0
  );
  if (missingKeys.length) {
    console.warn(`No line on ${invoiceNumber} for: ${missingKeys.join(', ')} — these Supabase values are NOT on the invoice`);
  }

  // Send every line back (Zoho removes lines left out of a PUT), keeping the
  // fields that identify the line and its tax, and changing only the rate.
  const lineItems = plan.map(p => {
    const i    = p.item;
    const line = { line_item_id: i.line_item_id, rate: p.newRate, quantity: i.quantity ?? 1 };
    for (const f of ['item_id', 'name', 'description', 'item_order', 'unit', 'tax_id', 'discount', 'account_id']) {
      if (i[f] !== undefined && i[f] !== null && i[f] !== '') line[f] = i[f];
    }
    return line;
  });

  const putRes  = await fetch(`${ZOHO_API}/invoices/${invoiceId}?organization_id=${ZOHO_ORG_ID}`, {
    method: 'PUT',
    headers,
    body:   JSON.stringify({ line_items: lineItems, reason: 'Bitsy billing update' }),
  });
  const putData = await putRes.json().catch(() => ({}));
  console.log(`Zoho PUT response: HTTP ${putRes.status}, code ${putData.code}: ${putData.message}`);

  if (!putRes.ok || putData.code !== 0) {
    throw new Error('Zoho update failed: ' + (putData.message || putRes.status));
  }

  // Read the invoice back and confirm every rate was stored
  // (the PUT response alone is not proof that the lines changed)
  let current = await fetchZohoInvoice(invoiceId, headers);
  const notStored = plan.filter(p => {
    const now = (current.line_items || []).find(l => l.line_item_id === p.item.line_item_id);
    return !now || Math.abs(Number(now.rate) - p.newRate) >= 0.005;
  });

  if (notStored.length) {
    const detail = notStored.map(p => `${p.label} (expected ${p.newRate})`).join(', ');
    await logError({
      page:      'custom-billing',
      errorCode: 'ZOHO_LINES_NOT_UPDATED',
      message:   `Zoho accepted the update for ${invoiceNumber} but did not store: ${detail}`,
      context:   { invoiceId, invoiceNumber },
      notify:    true,
    });
    throw new Error(`Zoho did not store the new rates on ${invoiceNumber}: ${detail}`);
  }
  console.log(`✅ Zoho invoice ${invoiceNumber} line items updated and confirmed`);

  // Mark as Sent — only needed if the invoice is not already sent/overdue
  let status = (current.status || '').toLowerCase();

  if (!SENT_STATUSES.includes(status)) {
    const markSentRes  = await fetch(`${APP_BASE_URL}/api/zoho-mark-sent`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ invoiceId }),
    });
    const markSentText = await markSentRes.text();
    let markSentData   = {};
    try { markSentData = JSON.parse(markSentText); } catch { /* not JSON */ }

    if (!markSentRes.ok || !markSentData.success) {
      await logError({
        page:      'custom-billing',
        errorCode: 'ZOHO_MARK_SENT_FAILED',
        message:   `Failed to mark Zoho invoice ${invoiceId} as Sent`,
        context:   {
          invoiceId,
          invoiceNumber,
          httpStatus: markSentRes.status,
          response:   markSentText.substring(0, 300),
        },
        notify: true,
      });
      throw new Error(
        `Zoho invoice ${invoiceNumber} could not be marked as Sent ` +
        `(HTTP ${markSentRes.status}: ${markSentData.error || markSentData.message || markSentText.substring(0, 120)})`
      );
    }
    console.log(`Zoho mark-sent called for invoice ${invoiceNumber}`);

    current = await fetchZohoInvoice(invoiceId, headers);
    status  = (current.status || '').toLowerCase();
  } else {
    console.log(`Invoice ${invoiceNumber} is already "${status}" — no need to mark as Sent`);
  }

  if (!SENT_STATUSES.includes(status)) {
    await logError({
      page:      'custom-billing',
      errorCode: 'ZOHO_INVOICE_NOT_SENT',
      message:   `Zoho invoice ${invoiceId} was not confirmed as Sent`,
      context:   { invoiceId, invoiceNumber, status: status || 'unknown' },
      notify:    true,
    });
    throw new Error(`Zoho invoice ${invoiceNumber} was not confirmed as Sent (status: ${status || 'unknown'})`);
  }
  console.log(`✅ Zoho invoice ${invoiceNumber} confirmed as ${status}`);

  // Amount to charge = what is still owed on the invoice
  const zohoTotal = parseFloat(current.total) || 0;
  const balance   = parseFloat(current.balance);
  const amountDue = balance > 0 ? balance : zohoTotal;
  console.log(`✅ Zoho invoice total: R${zohoTotal}, amount due: R${amountDue}`);

  // Save invoice reference to Supabase
  await fetch(`${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?client_id=eq.${config.client_id}`, {
    method:  'PATCH',
    headers: { ...SB_HEADERS(), 'Prefer': 'return=minimal' },
    body: JSON.stringify({
      last_synced_at:         new Date().toISOString(),
      current_invoice_id:     invoiceId,
      current_invoice_number: invoiceNumber || null,
    }),
  });
  console.log(`✅ Saved invoice reference: ${invoiceNumber} (${invoiceId})`);

  return {
    invoiceId,
    invoiceNumber,
    status,
    zohoTotal,
    amountDue,
    lineItemsUpdated: matchedKeys.length,
    lines: plan.map(p => ({ line: p.label, from: p.oldRate, to: p.newRate, matched: !!p.key })),
  };
}


// ── IMAP folder helper ────────────────────────────────────────
async function ensureFolder(imap, folderName) {
  try {
    const list   = await imap.list();
    const exists = list.some(m => m.name === folderName || m.path === folderName);
    if (!exists) await imap.mailboxCreate(folderName);
  } catch {
    // non-fatal
  }
}
