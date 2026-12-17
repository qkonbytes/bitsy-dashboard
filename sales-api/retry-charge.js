// ══════════════════════════════════════════════════════════════
// /api/retry-charge
// Retries a failed card charge for a Custom Billing client
// Creates a NEW charge log entry — keeps failed one as history
//
// Handles reauthorisation_required from Stitch:
//   → resets stitch_consent_status to PENDING
//   → alerts admin via ErrorLogs + email
//   → returns { reauthorisationRequired: true } so UI can prompt
// ══════════════════════════════════════════════════════════════

const { logError } = require('./_errorLogger');

const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST')   return res.status(405).json({ error: 'Method not allowed' });

  const { clientId } = req.body || {};
  if (!clientId) return res.status(400).json({ error: 'clientId is required' });

  const sbHeaders = {
    'apikey':        SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type':  'application/json',
  };

  try {
    // ── Step 1: Get client ────────────────────────────────────────────────
    const clientRes = await fetch(
      `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients` +
      `?id=eq.${clientId}` +
      `&select=id,company_name,invoice_number,stitch_token,stitch_consent_status`,
      { headers: sbHeaders }
    );
    const clients = await clientRes.json();
    const client  = clients?.[0];

    if (!client) return res.status(404).json({ error: 'Client not found' });

    if (!client.stitch_token) {
      return res.status(400).json({ error: 'No card consent token found for this client. Generate a consent link first.' });
    }

    if (client.stitch_consent_status !== 'GRANTED') {
      return res.status(400).json({
        error: `Card consent status is ${client.stitch_consent_status || 'not set'} — client must complete card consent before charges can be made.`,
        reauthorisationRequired: true,
      });
    }

    // ── Step 2: Get invoice config for charge total ───────────────────────
    const configRes = await fetch(
      `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?client_id=eq.${clientId}&limit=1`,
      { headers: sbHeaders }
    );
    const configs = await configRes.json();
    const config  = configs?.[0];

    if (!config) return res.status(400).json({ error: 'No invoice config found. Set up billing amounts first.' });

    const totalZAR = [
      config.shopify_total, config.revenue_share, config.bitsy_admin,
      config.bitsy_auto, config.bitsy_integration, config.managed_services,
    ].reduce((sum, v) => sum + (parseFloat(v) || 0), 0);

    if (totalZAR <= 0) {
      return res.status(400).json({ error: 'Invoice total is R0 — update billing amounts before retrying.' });
    }

    // ── Step 3: Get Stitch token ──────────────────────────────────────────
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
      throw new Error('Failed to get Stitch token');
    }

    const amountCents = Math.round(totalZAR * 100);

    // ── Step 4: Initiate payment ──────────────────────────────────────────
    const payRes = await fetch(
      `https://express.stitch.money/api/v1/card-consents/${client.stitch_token}/initiate-payment`,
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

    // ── Handle reauthorisation_required ──────────────────────────────────
    const generalErrors = payData?.generalErrors || [];
    const isReauth = generalErrors.some(e =>
      typeof e === 'string' && e.toLowerCase().includes('reauthorisation_required')
    ) || payData?.message?.toLowerCase().includes('reauthorisation_required');

    if (isReauth) {
      // Reset consent status — client needs to re-consent
      await fetch(
        `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients?id=eq.${clientId}`,
        {
          method:  'PATCH',
          headers: { ...sbHeaders, 'Prefer': 'return=minimal' },
          body: JSON.stringify({ stitch_consent_status: 'PENDING' }),
        }
      );

      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_REAUTHORISATION_REQUIRED',
        message:   `Card reauthorisation required for client: ${client.company_name}. Consent reset to PENDING — send a new consent link.`,
        context:   { clientId, company: client.company_name, consentId: client.stitch_token },
        notify:    true,
      });

      await logChargeAttempt(sbHeaders, clientId, config, totalZAR, null, 'failed',
        'Stitch reauthorisation required — client must re-consent'
      );

      return res.status(200).json({
        success:                false,
        reauthorisationRequired: true,
        error:                  'Card reauthorisation required. The client must complete a new consent. Their consent status has been reset to PENDING — generate and send a new consent link.',
      });
    }

    // ── Handle other payment failures ─────────────────────────────────────
    if (!payRes.ok || !payData.success) {
      const errMsg = generalErrors.join(', ') || payData?.message || 'Payment failed';

      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_RETRY_CHARGE_FAILED',
        message:   `Retry charge failed for ${client.company_name}: ${errMsg}`,
        context:   { clientId, totalZAR, amountCents },
        notify:    true,
      });

      await logChargeAttempt(sbHeaders, clientId, config, totalZAR, null, 'failed', errMsg);

      return res.status(200).json({ success: false, error: errMsg });
    }

    // ── Success ───────────────────────────────────────────────────────────
    const payment = payData.data.payment;
    await logChargeAttempt(sbHeaders, clientId, config, totalZAR, payment.id, 'success', null);

    return res.status(200).json({
      success:   true,
      paymentId: payment.id,
      status:    payment.status,
      amount:    totalZAR,
    });

  } catch (err) {
    console.error('retry-charge error:', err.message);
    await logError({
      page:      'custom-billing',
      errorCode: 'RETRY_CHARGE_EXCEPTION',
      message:   err.message,
      context:   { clientId },
      notify:    true,
    });
    return res.status(500).json({ error: err.message });
  }
};

// ── Write to Custom_Billing_Charge_Log ────────────────────────
async function logChargeAttempt(headers, clientId, config, totalZAR, paymentId, status, errorMsg) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/Custom_Billing_Charge_Log`, {
      method:  'POST',
      headers: { ...headers, 'Prefer': 'return=minimal' },
      body: JSON.stringify({
        client_id:         clientId,
        charge_date:       new Date().toISOString().slice(0, 10),
        shopify_total:     parseFloat(config.shopify_total)     || 0,
        revenue_share:     parseFloat(config.revenue_share)     || 0,
        bitsy_admin:       parseFloat(config.bitsy_admin)       || 0,
        bitsy_auto:        parseFloat(config.bitsy_auto)        || 0,
        bitsy_integration: parseFloat(config.bitsy_integration) || 0,
        managed_services:  parseFloat(config.managed_services)  || 0,
        total_charged:     totalZAR,
        stitch_payment_id: paymentId || null,
        status,
        error_message:     errorMsg || null,
      }),
    });
  } catch (e) {
    console.error('Failed to log charge attempt:', e.message);
  }
}
