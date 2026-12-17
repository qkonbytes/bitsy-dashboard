// ══════════════════════════════════════════════════════════════
// /api/stitch-card-consent
// Creates a Stitch card consent request for Custom Billing clients
// Scope: client_recurringpaymentconsentrequest
//
// Flow:
// 1. Receive clientId + amount from form
// 2. Get Stitch token
// 3. POST /api/v1/card-consents → get consentRequestId + URL
// 4. Save consentRequestId as stitch_token on Custom_Billing_Clients
// 5. Return URL for sales person to send to client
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

  const { clientId, amount, payerFullName, email } = req.body || {};

  if (!clientId)      return res.status(400).json({ error: 'clientId is required' });
  if (!amount)        return res.status(400).json({ error: 'amount is required' });
  if (!payerFullName) return res.status(400).json({ error: 'payerFullName is required' });
  if (!email)         return res.status(400).json({ error: 'email is required' });

  const clientIdStr  = process.env.STITCH_CLIENT_ID;
  const clientSecret = process.env.STITCH_CLIENT_SECRET;
  if (!clientIdStr || !clientSecret) {
    await logError({
      page:      'custom-billing',
      errorCode: 'STITCH_CREDENTIALS_MISSING',
      message:   'Missing STITCH_CLIENT_ID or STITCH_CLIENT_SECRET env vars',
      context:   { clientId },
      notify:    true,
    });
    return res.status(500).json({ error: 'Missing Stitch credentials' });
  }

  const amountCents = Math.round(parseFloat(amount) * 100);
  if (amountCents < 100) return res.status(400).json({ error: 'Amount must be at least R1.00' });

  try {
    // ── Step 1: Get Stitch token ──────────────────────────────────────────
    const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        clientId:     clientIdStr,
        clientSecret: clientSecret,
        scope:        'client_recurringpaymentconsentrequest',
      }),
    });

    const tokenText = await tokenRes.text();
    let tokenData;
    try { tokenData = JSON.parse(tokenText); }
    catch {
      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_CONSENT_TOKEN_NON_JSON',
        message:   'Stitch token endpoint returned non-JSON',
        context:   { clientId, raw: tokenText.substring(0, 300) },
        notify:    true,
      });
      return res.status(500).json({ error: 'Token non-JSON: ' + tokenText.substring(0, 300) });
    }

    if (!tokenRes.ok || !tokenData.success) {
      const msg = (tokenData.message || tokenData.error || 'Token failed') +
        ' — ensure client_recurringpaymentconsentrequest scope is enabled.';
      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_CONSENT_TOKEN_FAILED',
        message:   msg,
        context:   { clientId },
        notify:    true,
      });
      return res.status(tokenRes.status).json({ error: msg });
    }

    const accessToken = tokenData.data.accessToken;

    // ── Step 2: Create card consent request ───────────────────────────────
    const consentRes = await fetch('https://express.stitch.money/api/v1/card-consents', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        payerFullName:  payerFullName,
        email:          email,
        payerId:        email,
        initialAmount:  amountCents,
      }),
    });

    const consentText = await consentRes.text();
    let consentData;
    try { consentData = JSON.parse(consentText); }
    catch {
      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_CONSENT_CREATE_NON_JSON',
        message:   'Stitch card-consents endpoint returned non-JSON',
        context:   { clientId, raw: consentText.substring(0, 300) },
        notify:    true,
      });
      return res.status(500).json({ error: 'Consent non-JSON: ' + consentText.substring(0, 300) });
    }

    if (!consentRes.ok || !consentData.success) {
      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_CONSENT_CREATE_FAILED',
        message:   consentData.message || consentData.error || 'Card consent creation failed',
        context:   { clientId, amount, fieldErrors: consentData.fieldErrors, generalErrors: consentData.generalErrors },
        notify:    true,
      });
      return res.status(consentRes.status).json({
        error:         consentData.message || consentData.error || 'Card consent creation failed',
        fieldErrors:   consentData.fieldErrors   || undefined,
        generalErrors: consentData.generalErrors || undefined,
      });
    }

    const consent = consentData.data?.cardConsent;
    if (!consent?.url) {
      const detail = JSON.stringify(consentData).substring(0, 500);
      await logError({
        page:      'custom-billing',
        errorCode: 'STITCH_CONSENT_NO_URL',
        message:   'No consent URL returned by Stitch. Raw response: ' + detail,
        context:   { clientId, raw: consentData },
        notify:    true,
      });
      return res.status(500).json({
        error: 'No consent URL returned by Stitch — the Card Consent feature may not be enabled on your account. Contact express-support@stitch.money to request access.',
        stitchResponse: consentData,
      });
    }

    // ── Step 3: Save consentRequestId + status to Supabase ────────────────
    const sbHeaders = {
      'apikey':        SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type':  'application/json',
      'Prefer':        'return=minimal',
    };

    const sbRes = await fetch(
      `${SUPABASE_URL}/rest/v1/Custom_Billing_Clients?id=eq.${clientId}`,
      {
        method:  'PATCH',
        headers: sbHeaders,
        body: JSON.stringify({
          stitch_token:          consent.id,
          stitch_consent_status: 'PENDING',
        }),
      }
    );

    if (!sbRes.ok) {
      const sbErr = await sbRes.text();
      // Consent was created — flag this so it can be manually updated
      await logError({
        page:      'custom-billing',
        errorCode: 'SUPABASE_CONSENT_SAVE_FAILED',
        message:   'Card consent created in Stitch but failed to save stitch_token in Supabase: ' + sbErr,
        context:   { clientId, consentId: consent.id },
        notify:    true,
      });
    }

    return res.status(200).json({
      consentId: consent.id,
      url:       consent.url,
      status:    consent.status,
    });

  } catch (err) {
    console.error('stitch-card-consent error:', err.message);
    await logError({
      page:      'custom-billing',
      errorCode: 'STITCH_CONSENT_EXCEPTION',
      message:   err.message,
      context:   { clientId, amount },
      notify:    true,
    });
    return res.status(500).json({ error: err.message });
  }
};
