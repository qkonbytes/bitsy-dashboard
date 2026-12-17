// Vercel Serverless Function — /api/webhook
// Receives Stitch payment.paid events via Svix
// For LINK payments: looks up merchantReference from Stitch payment-links API,
//   then checks Zoho_Invoice_Config by profile_name — uses current_invoice_id if matched
// For CONSENT payments: looks up stitch_token in Custom_Billing_Clients → Zoho_Invoice_Config
// For SUBSCRIPTION payments: looks up profileName from Supabase subscriptions table
// Then marks the correct ZOHO invoice as paid

const crypto = require('crypto');

// Supabase config — same project as the app
const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const webhookSecret = process.env.STITCH_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return res.status(500).json({ error: 'Missing STITCH_WEBHOOK_SECRET env var' });
  }

  // ── Step 1: Verify Svix signature ──────────────────────────────────────
  const svixId        = req.headers['svix-id'];
  const svixTimestamp = req.headers['svix-timestamp'];
  const svixSignature = req.headers['svix-signature'];

  if (!svixId || !svixTimestamp || !svixSignature) {
    return res.status(400).json({ error: 'Missing Svix verification headers' });
  }

  const rawBody       = JSON.stringify(req.body);
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const secretBytes   = Buffer.from(webhookSecret.replace('whsec_', ''), 'base64');
  const computedSig   = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');
  const signatures    = svixSignature.split(' ');
  const isValid       = signatures.some(sig => sig.split(',')[1] === computedSig);

  if (!isValid) {
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  // ── Step 2: Parse event ─────────────────────────────────────────────────
  const event   = req.body;
  const payment = (event.status === 'PAID') ? event : (event.data || event);

  console.log('Webhook event received:', JSON.stringify(event));

  if (payment.status !== 'PAID') {
    return res.status(200).json({ message: 'Payment not PAID — status: ' + payment.status });
  }

  const paymentType    = payment.type;
  const paymentId      = payment.id;
  const amountCents    = payment.amount;
  const linkId         = payment.linkId         || null;
  const subscriptionId = payment.subscriptionId || null;
  const consentId      = payment.consentId       || null;

  console.log(`Payment PAID — type: ${paymentType}, id: ${paymentId}, amount: ${amountCents} cents`);

  // ── Step 3: Get ZOHO access token ───────────────────────────────────────
  const zohoToken = await getZohoToken();
  if (!zohoToken) {
    return res.status(500).json({ error: 'Failed to get ZOHO access token' });
  }

  const orgId       = process.env.ZOHO_ORG_ID;
  const zohoHeaders = {
    'Authorization': `Zoho-oauthtoken ${zohoToken}`,
    'Content-Type':  'application/json',
  };

  const sbHeaders = {
    'apikey':        SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type':  'application/json',
  };

  try {

    // ════════════════════════════════════════════════════════════════════════
    // CONSENT — custom billing payment link sent from Bitsy Sales UI
    // Flow: consentId → Custom_Billing_Clients.stitch_token
    //       → Zoho_Invoice_Config.current_invoice_id → mark paid
    // ════════════════════════════════════════════════════════════════════════
    if (paymentType === 'CONSENT' && consentId) {
      console.log(`CONSENT payment — consentId: ${consentId}`);

      // Look up client by stitch_token (= consentId stored at consent creation)
      const clientRes  = await fetch(
        `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients?stitch_token=eq.${encodeURIComponent(consentId)}&select=id,company_name,invoice_number`,
        { headers: sbHeaders }
      );
      const clientData = await clientRes.json();
      console.log('Custom_Billing_Clients lookup:', JSON.stringify(clientData));

      if (!clientData?.length) {
        return res.status(200).json({
          message: `No Custom_Billing_Clients record found for consentId: ${consentId}`,
          paymentId,
        });
      }

      const client          = clientData[0];
      const zohoProfileName = client.invoice_number;

      if (!zohoProfileName) {
        return res.status(200).json({
          message: `Client "${client.company_name}" has no invoice_number set`,
          paymentId,
        });
      }

      // Get current invoice ID from Zoho_Invoice_Config
      const configRes  = await fetch(
        `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?profile_name=eq.${encodeURIComponent(zohoProfileName)}&select=client_id,current_invoice_id,current_invoice_number,shopify_total,revenue_share,bitsy_admin,bitsy_auto,bitsy_integration,managed_services&limit=1`,
        { headers: sbHeaders }
      );
      const configData = await configRes.json();
      console.log('Zoho_Invoice_Config lookup (CONSENT):', JSON.stringify(configData));

      if (!configData?.length || !configData[0].current_invoice_id) {
        return res.status(200).json({
          message: `No current_invoice_id found in Zoho_Invoice_Config for profile: "${zohoProfileName}"`,
          paymentId,
        });
      }

      const invoiceId     = configData[0].current_invoice_id;
      const invoiceNumber = configData[0].current_invoice_number;
      const stitchFeeAmount = await getStitchFee(paymentId);

      await markInvoicePaidById(invoiceId, invoiceNumber, amountCents, stitchFeeAmount, orgId, zohoHeaders);

      // Write charge log
      await writeChargeLog({
        configRow:     configData[0],
        zohoInvoiceId: invoiceId,
        stitchPaymentId: paymentId,
        totalCharged:  amountCents / 100,
        status:        'paid',
      }, sbHeaders);

      console.log(`✅ CONSENT — invoice ${invoiceNumber} marked as paid`);
      return res.status(200).json({
        success: true,
        paymentType: 'CONSENT',
        invoiceId,
        invoiceNumber,
        grossAmount:  amountCents / 100,
        stitchFee:    stitchFeeAmount,
      });
    }

    // ════════════════════════════════════════════════════════════════════════
    // LINK — once-off payment link (custom billing from Bitsy Sales UI OR
    //        any regular once-off payment link)
    // Flow: linkId → Stitch payment-links API → merchantReference
    //       → check Zoho_Invoice_Config by profile_name first
    //       → if matched: use current_invoice_id directly
    //       → else: fall back to regular invoice number search
    // ════════════════════════════════════════════════════════════════════════
    if (paymentType === 'LINK') {
      let merchantReference = null;

      if (linkId) {
        try {
          const token = await getStitchToken('client_paymentrequest');
          const r     = await fetch(`https://express.stitch.money/api/v1/payment-links/${linkId}`, {
            headers: { 'Authorization': `Bearer ${token}` },
          });
          const data  = await r.json();
          console.log('Payment link lookup:', JSON.stringify(data));
          merchantReference = data?.data?.payment?.merchantReference || null;
        } catch(e) {
          console.error('Payment link lookup failed:', e.message);
        }
      }

      if (!merchantReference) {
        console.warn('LINK — could not resolve merchantReference');
        return res.status(200).json({ message: 'LINK payment — no merchantReference found', paymentId });
      }

      console.log(`LINK — merchantReference: ${merchantReference}`);

      const stitchFeeAmount = await getStitchFee(paymentId);

      // ── Check if this is a custom billing client (profile_name match) ──
      const configRes  = await fetch(
        `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?profile_name=eq.${encodeURIComponent(merchantReference)}&select=client_id,current_invoice_id,current_invoice_number,shopify_total,revenue_share,bitsy_admin,bitsy_auto,bitsy_integration,managed_services&limit=1`,
        { headers: sbHeaders }
      );
      const configData = await configRes.json();
      console.log('Zoho_Invoice_Config lookup (LINK):', JSON.stringify(configData));

      if (configData?.length && configData[0].current_invoice_id) {
        // Custom billing client — mark the known invoice paid directly
        const invoiceId     = configData[0].current_invoice_id;
        const invoiceNumber = configData[0].current_invoice_number;

        await markInvoicePaidById(invoiceId, invoiceNumber, amountCents, stitchFeeAmount, orgId, zohoHeaders);

        // Write charge log
        await writeChargeLog({
          configRow:       configData[0],
          zohoInvoiceId:   invoiceId,
          stitchPaymentId: paymentId,
          totalCharged:    amountCents / 100,
          status:          'paid',
        }, sbHeaders);

        console.log(`✅ LINK (custom billing) — invoice ${invoiceNumber} marked as paid`);
        return res.status(200).json({
          success: true,
          paymentType: 'LINK',
          invoiceId,
          invoiceNumber,
          merchantReference,
          grossAmount:  amountCents / 100,
          stitchFee:    stitchFeeAmount,
        });
      }

      // No profile match — treat as regular once-off (search by invoice number)
      console.log(`LINK — no profile match for "${merchantReference}", falling back to invoice number search`);
      await handleRegularInvoice(merchantReference, amountCents, stitchFeeAmount, orgId, zohoHeaders);

      console.log(`✅ LINK (regular) — invoice marked as paid via number: ${merchantReference}`);
      return res.status(200).json({
        success: true,
        paymentType: 'LINK',
        merchantReference,
        grossAmount:  amountCents / 100,
        stitchFee:    stitchFeeAmount,
      });
    }

    // ════════════════════════════════════════════════════════════════════════
    // SUBSCRIPTION — recurring Stitch subscription payment
    // Flow: subscriptionId → Supabase Subscriptions table → profile_name
    //       → find oldest unpaid child invoice → mark paid
    // ════════════════════════════════════════════════════════════════════════
    if (paymentType === 'SUBSCRIPTION' && subscriptionId) {
      let profileName = null;

      try {
        const r    = await fetch(
          `${SUPABASE_URL}/rest/v1/Subscriptions?stitch_subscription_id=eq.${subscriptionId}&select=profile_name`,
          { headers: sbHeaders }
        );
        const data = await r.json();
        console.log('Supabase subscription lookup:', JSON.stringify(data));
        profileName = data?.[0]?.profile_name || null;
      } catch(e) {
        console.error('Supabase lookup failed:', e.message);
      }

      if (!profileName) {
        console.error(`No profile name found in Supabase for subscriptionId: ${subscriptionId}`);
        return res.status(200).json({
          message: `Subscription ${subscriptionId} not found in Supabase. Make sure the subscription was created via Bitsy Sales.`,
        });
      }

      console.log(`SUBSCRIPTION — profileName: ${profileName}`);

      const stitchFeeAmount = await getStitchFee(paymentId);
      await handleRecurringInvoice(profileName, amountCents, stitchFeeAmount, orgId, zohoHeaders);

      console.log(`✅ SUBSCRIPTION — invoice marked as paid for profile: ${profileName}`);
      return res.status(200).json({
        success: true,
        paymentType: 'SUBSCRIPTION',
        profileName,
        grossAmount:  amountCents / 100,
        stitchFee:    stitchFeeAmount,
      });
    }

    // Unhandled payment type
    console.log(`Unhandled payment type: ${paymentType}`);
    return res.status(200).json({ message: `Unhandled payment type: ${paymentType}`, paymentId });

  } catch(err) {
    console.error('Webhook error:', err.message);
    return res.status(200).json({ error: err.message, paymentId, paymentType });
  }
};

// ── Get Stitch fee for a payment ────────────────────────────────────────────
async function getStitchFee(paymentId) {
  let stitchFeeAmount = 0;
  try {
    const token   = await getStitchToken('client_paymentrequest');
    const feeRes  = await fetch(`https://express.stitch.money/api/v1/fees?paymentId=${paymentId}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const feeData = await feeRes.json();
    console.log('Stitch fees response:', JSON.stringify(feeData));

    if (feeData?.success && feeData?.data?.fees?.length > 0) {
      const fee       = feeData.data.fees.find(f => f.paymentId === paymentId) || feeData.data.fees[0];
      stitchFeeAmount = fee.amount / 100;
      console.log(`Stitch fee: R${stitchFeeAmount}`);
    } else {
      // Fallback: fetch all fees and match
      const allFeeRes  = await fetch(`https://express.stitch.money/api/v1/fees`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const allFeeData = await allFeeRes.json();
      if (allFeeData?.success && allFeeData?.data?.fees?.length > 0) {
        const match = allFeeData.data.fees.find(f => f.paymentId === paymentId);
        if (match) {
          stitchFeeAmount = match.amount / 100;
          console.log(`Stitch fee (from all fees): R${stitchFeeAmount}`);
        }
      }
    }
  } catch(e) {
    console.error('Fee fetch failed:', e.message);
  }
  return stitchFeeAmount;
}

// ── Get Stitch access token ─────────────────────────────────────────────────
async function getStitchToken(scope = 'client_paymentrequest') {
  const clientId     = process.env.STITCH_CLIENT_ID;
  const clientSecret = process.env.STITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  try {
    const res  = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ clientId, clientSecret, scope }),
    });
    const data = await res.json();
    return data?.data?.accessToken || null;
  } catch { return null; }
}

// ── Get ZOHO access token ───────────────────────────────────────────────────
async function getZohoToken() {
  const params = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id:     process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type:    'refresh_token',
  });
  try {
    const res  = await fetch('https://accounts.zoho.com/oauth/v2/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body:    params.toString(),
    });
    const data = await res.json();
    return data.access_token || null;
  } catch { return null; }
}

// ── Build ZOHO payment body ─────────────────────────────────────────────────
function buildPaymentBody(invoice, amountCents, stitchFeeAmount, referenceNumber) {
  const today          = new Date().toISOString().split('T')[0];
  const grossAmount    = amountCents / 100;
  const invoiceBalance = parseFloat(invoice.balance || invoice.total || grossAmount);
  const amountApplied  = Math.min(grossAmount, invoiceBalance);
  const paymentStatus  = grossAmount < invoiceBalance ? 'PARTIAL' : grossAmount > invoiceBalance ? 'OVERPAID' : 'FULL';
  const sendThankYou   = paymentStatus !== 'PARTIAL';

  console.log(`Payment: ${paymentStatus} | Invoice balance: R${invoiceBalance} | Applied: R${amountApplied}`);

  return {
    customer_id:         invoice.customer_id,
    payment_mode:        'Stitch',
    amount:              grossAmount,
    bank_charges:        stitchFeeAmount,
    date:                today,
    reference_number:    referenceNumber,
    account_id:          process.env.ZOHO_FNB_ACCOUNT_ID || '6239929000001714007',
    send_thank_you_note: sendThankYou,
    invoices: [{
      invoice_id:     invoice.invoice_id,
      amount_applied: amountApplied,
    }],
  };
}

// ── Mark invoice as paid using invoice ID directly ──────────────────────────
// Used when we already know the invoice ID from Supabase (LINK + CONSENT custom billing)
async function markInvoicePaidById(invoiceId, invoiceNumber, amountCents, stitchFeeAmount, orgId, headers) {
  const invRes  = await fetch(
    `https://www.zohoapis.com/books/v3/invoices/${invoiceId}?organization_id=${orgId}`,
    { headers }
  );
  const invData = await invRes.json();
  const invoice = invData.invoice;

  if (!invoice) throw new Error(`Invoice not found in Zoho: ${invoiceId}`);

  if (invoice.status === 'paid') {
    console.log(`Invoice ${invoiceNumber} already paid — skipping`);
    return;
  }

  const payableStatuses = ['sent', 'overdue', 'partially_paid', 'unpaid', 'draft', 'viewed', 'signed'];
  if (!payableStatuses.includes(invoice.status)) {
    throw new Error(`Invoice ${invoiceNumber} has status "${invoice.status}" — cannot mark paid`);
  }

  const body    = buildPaymentBody(invoice, amountCents, stitchFeeAmount, invoiceNumber || invoice.invoice_number);
  const payRes  = await fetch(
    `https://www.zohoapis.com/books/v3/customerpayments?organization_id=${orgId}`,
    { method: 'POST', headers, body: JSON.stringify(body) }
  );
  const payData = await payRes.json();
  console.log('ZOHO payment response:', JSON.stringify(payData));
  if (payData.code !== 0) throw new Error('ZOHO payment failed: ' + payData.message);
}

// ── Handle regular once-off invoice (search by invoice number) ──────────────
async function handleRegularInvoice(invoiceNumber, amountCents, stitchFeeAmount, orgId, headers) {
  const r    = await fetch(
    `https://www.zohoapis.com/books/v3/invoices?organization_id=${orgId}&invoice_number=${encodeURIComponent(invoiceNumber)}`,
    { headers }
  );
  const data = await r.json();
  console.log('ZOHO invoice search:', JSON.stringify(data));

  const invoices = data.invoices || [];
  if (invoices.length === 0) throw new Error(`No ZOHO invoice found: ${invoiceNumber}`);

  const invoice = invoices[0];
  if (invoice.status === 'paid') {
    console.log(`Invoice ${invoiceNumber} already paid`);
    return;
  }

  const body    = buildPaymentBody(invoice, amountCents, stitchFeeAmount, invoiceNumber);
  const payRes  = await fetch(
    `https://www.zohoapis.com/books/v3/customerpayments?organization_id=${orgId}`,
    { method: 'POST', headers, body: JSON.stringify(body) }
  );
  const payData = await payRes.json();
  console.log('ZOHO payment response:', JSON.stringify(payData));
  if (payData.code !== 0) throw new Error('ZOHO payment failed: ' + payData.message);
}

// ── Handle recurring invoice ────────────────────────────────────────────────
async function handleRecurringInvoice(profileName, amountCents, stitchFeeAmount, orgId, headers) {
  const grossAmount = amountCents / 100;

  const searchRes  = await fetch(
    `https://www.zohoapis.com/books/v3/recurringinvoices?organization_id=${orgId}&recurrence_name=${encodeURIComponent(profileName)}`,
    { headers }
  );
  const searchData = await searchRes.json();
  console.log('ZOHO recurring invoice search:', JSON.stringify(searchData));

  const recurringList = searchData.recurring_invoices || [];
  if (recurringList.length === 0) {
    throw new Error(`No ZOHO recurring invoice profile found with name: "${profileName}"`);
  }

  const recurring   = recurringList[0];
  const recurringId = recurring.recurring_invoice_id;
  console.log(`Found profile: "${recurring.recurrence_name}" (ID: ${recurringId})`);

  const childRes  = await fetch(
    `https://www.zohoapis.com/books/v3/recurringinvoices/${recurringId}/invoices?organization_id=${orgId}`,
    { headers }
  );
  const childData = childRes.ok ? await childRes.json() : {};
  let allInvoices = childData.invoices || [];
  console.log(`Child invoices: ${allInvoices.length}`);

  if (allInvoices.length === 0) {
    const custId       = recurring.customer_id;
    const fallbackRes  = await fetch(
      `https://www.zohoapis.com/books/v3/invoices?organization_id=${orgId}` +
      `&customer_id=${custId}&status=unpaid&sort_column=date&sort_order=D&per_page=25`,
      { headers }
    );
    const fallbackData = fallbackRes.ok ? await fallbackRes.json() : {};
    allInvoices        = fallbackData.invoices || [];
    console.log(`Fallback invoices: ${allInvoices.length}`);
  }

  const unpaidInvoices = allInvoices
    .filter(inv => ['sent', 'overdue', 'partially_paid', 'unpaid'].includes(inv.status))
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  if (unpaidInvoices.length === 0) {
    console.log(`No outstanding invoices for profile: ${profileName}`);
    return;
  }

  const exactMatch = unpaidInvoices.find(inv => Math.abs(parseFloat(inv.total) - grossAmount) <= 1);
  const invoice    = exactMatch || unpaidInvoices[0];

  if (!exactMatch) {
    console.warn(`No exact amount match — using oldest invoice ${invoice.invoice_number} (R${invoice.total})`);
  } else {
    console.log(`Exact match: ${invoice.invoice_number} (R${invoice.total})`);
  }

  const body    = buildPaymentBody(invoice, amountCents, stitchFeeAmount, invoice.invoice_number);
  const payRes  = await fetch(
    `https://www.zohoapis.com/books/v3/customerpayments?organization_id=${orgId}`,
    { method: 'POST', headers, body: JSON.stringify(body) }
  );
  const payData = await payRes.json();
  console.log('ZOHO recurring payment response:', JSON.stringify(payData));
  if (payData.code !== 0) throw new Error('ZOHO recurring payment failed: ' + payData.message);
}

// ── Write a row to Custom_Billing_Charge_Log ────────────────────────────────
async function writeChargeLog({ configRow, zohoInvoiceId, stitchPaymentId, totalCharged, status, errorMessage }, sbHeaders) {
  try {
    const today = new Date().toISOString().split('T')[0];

    const shopifyTotal     = parseFloat(configRow.shopify_total     || 0);
    const revenueShare     = parseFloat(configRow.revenue_share     || 0);
    const bitsyAdmin       = parseFloat(configRow.bitsy_admin       || 0);
    const bitsyAuto        = parseFloat(configRow.bitsy_auto        || 0);
    const bitsyIntegration = parseFloat(configRow.bitsy_integration || 0);
    const managedServices  = parseFloat(configRow.managed_services  || 0);
    const baseAmount       = bitsyAdmin + bitsyAuto + bitsyIntegration + managedServices;

    const row = {
      client_id:            configRow.client_id,
      charge_date:          today,
      shopify_revenue:      shopifyTotal,
      revenue_share_amount: revenueShare,
      base_amount:          baseAmount,
      total_charged:        totalCharged,
      zoho_invoice_id:      zohoInvoiceId   || null,
      stitch_payment_id:    stitchPaymentId || null,
      status:               status,
      error_message:        errorMessage    || null,
      shopify_total:        shopifyTotal,
      revenue_share:        revenueShare,
      bitsy_admin:          bitsyAdmin,
      bitsy_auto:           bitsyAuto,
      bitsy_integration:    bitsyIntegration,
      managed_services:     managedServices,
    };

    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/Custom_Billing_Charge_Log`,
      {
        method:  'POST',
        headers: { ...sbHeaders, 'Prefer': 'return=minimal' },
        body:    JSON.stringify(row),
      }
    );

    if (!r.ok) {
      const err = await r.text();
      console.error('Failed to write charge log:', err);
    } else {
      console.log(`✅ Charge log written — client_id: ${configRow.client_id}, total: R${totalCharged}, status: ${status}`);
    }
  } catch(e) {
    // Never let a log failure break the payment flow
    console.error('writeChargeLog error:', e.message);
  }
}

module.exports.config = {
  api: { bodyParser: true },
};
