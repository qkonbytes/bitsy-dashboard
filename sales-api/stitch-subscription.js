// Vercel Serverless Function — /api/stitch-subscription
// Stitch Express API — POST https://express.stitch.money/api/v1/subscriptions
// Scope: client_recurringpaymentconsentrequest

const { logError } = require('./_errorLogger');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const {
    fname, lname, email, phone,
    invoiceNumber, amount,
    interval, collectionDay,
    startDate, endDate,
  } = req.body || {};

  if (!fname || !lname) return res.status(400).json({ error: 'fname and lname are required' });
  if (!email)           return res.status(400).json({ error: 'email is required' });
  if (!invoiceNumber)   return res.status(400).json({ error: 'invoiceNumber is required' });
  if (!amount)          return res.status(400).json({ error: 'amount is required' });

  const clientId     = process.env.STITCH_CLIENT_ID;
  const clientSecret = process.env.STITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    await logError({
      page: 'subscriptions',
      errorCode: 'STITCH_CREDENTIALS_MISSING',
      message: 'Missing STITCH_CLIENT_ID or STITCH_CLIENT_SECRET env vars',
    });
    return res.status(500).json({ error: 'Missing STITCH_CLIENT_ID or STITCH_CLIENT_SECRET env vars' });
  }

  const amountCents = Math.round(parseFloat(amount) * 100);
  const byMonthDay  = parseInt(collectionDay) || 1;
  const byInterval  = parseInt(interval) || 1;

  if (amountCents < 100) return res.status(400).json({ error: 'Amount must be at least R1.00' });

  try {
    // ── Step 1: Get token ────────────────────────────────────────────────
    const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        clientId,
        clientSecret,
        scope: 'client_recurringpaymentconsentrequest',
      }),
    });
    const tokenText = await tokenRes.text();
    let tokenData;
    try { tokenData = JSON.parse(tokenText); }
    catch {
      await logError({
        page: 'subscriptions',
        errorCode: 'STITCH_SUB_TOKEN_NON_JSON',
        message: 'Stitch token endpoint returned non-JSON',
        context: { invoiceNumber, raw: tokenText.substring(0, 300) },
      });
      return res.status(500).json({ error: 'Token non-JSON: ' + tokenText.substring(0, 300) });
    }

    if (!tokenRes.ok || !tokenData.success) {
      const msg = (tokenData.message || tokenData.error || 'Token failed') +
        ' — ensure client_recurringpaymentconsentrequest is enabled. Email express-support@stitch.money.';
      await logError({
        page: 'subscriptions',
        errorCode: 'STITCH_SUB_TOKEN_FAILED',
        message: msg,
        context: { invoiceNumber },
      });
      return res.status(tokenRes.status).json({ error: msg });
    }

    const accessToken = tokenData.data.accessToken;

    // ── Step 2: Build subscription body ─────────────────────────────────
    const startISO = startDate
      ? new Date(startDate + 'T00:00:00+02:00').toISOString()
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const subscriptionBody = {
      amount:            amountCents,
      initialAmount:     amountCents,
      payerFullName:     `${fname} ${lname}`.trim(),
      email,
      payerId:           email,
      merchantReference: invoiceNumber,
      startDate:         startISO,
      recurrence: {
        frequency:  'MONTHLY',
        interval:   byInterval,
        byMonthDay: byMonthDay,
      },
      ...(endDate && { endDate: new Date(endDate + 'T23:59:59+02:00').toISOString() }),
      ...(phone   && { payerPhone: phone.replace(/\D/g, '').substring(0, 10) }),
    };

    console.log('Subscription body:', JSON.stringify(subscriptionBody));

    // ── Step 3: Create subscription ─────────────────────────────────────
    const subRes = await fetch('https://express.stitch.money/api/v1/subscriptions', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(subscriptionBody),
    });

    const subText = await subRes.text();
    console.log('Stitch subscription response:', subText);

    let subData;
    try { subData = JSON.parse(subText); }
    catch {
      await logError({
        page: 'subscriptions',
        errorCode: 'STITCH_SUB_CREATE_NON_JSON',
        message: 'Stitch subscriptions endpoint returned non-JSON',
        context: { invoiceNumber, raw: subText.substring(0, 300) },
      });
      return res.status(500).json({ error: 'Subscription non-JSON: ' + subText.substring(0, 300) });
    }

    if (!subRes.ok || !subData.success) {
      await logError({
        page: 'subscriptions',
        errorCode: 'STITCH_SUB_CREATE_FAILED',
        message: subData.message || subData.error || 'Subscription creation failed',
        context: { invoiceNumber, amount, fieldErrors: subData.fieldErrors, generalErrors: subData.generalErrors },
      });
      return res.status(subRes.status).json({
        error:         subData.message || subData.error || 'Subscription creation failed',
        fieldErrors:   subData.fieldErrors   || undefined,
        generalErrors: subData.generalErrors || undefined,
        raw:           subData,
      });
    }

    const subscription = subData.data?.subscription || subData.data;
    if (!subscription?.url) {
      await logError({
        page: 'subscriptions',
        errorCode: 'STITCH_SUB_NO_APPROVAL_URL',
        message: 'No approval URL returned by Stitch',
        context: { invoiceNumber, raw: subData },
      });
      return res.status(500).json({ error: 'No approval URL returned.', raw: subData });
    }

    // Save subscriptionId → profileName mapping in Supabase
    const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
    const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

    try {
      const sbRes = await fetch(`${SUPABASE_URL}/rest/v1/Subscriptions`, {
        method: 'POST',
        headers: {
          'apikey':        SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type':  'application/json',
          'Prefer':        'return=minimal',
        },
        body: JSON.stringify({
          stitch_subscription_id: subscription.id,
          profile_name:           invoiceNumber,
          company_name:           req.body.company || '',
          email:                  req.body.email   || '',
          amount:                 parseFloat(req.body.amount) || 0,
          created_at:             new Date().toISOString(),
        }),
      });
      if (!sbRes.ok) {
        const sbErr = await sbRes.text();
        console.error('Supabase insert warning:', sbErr);
        // This is critical: if this mapping isn't saved, the webhook can never mark the
        // recurring invoice paid later — so it gets a payment-error alert.
        await logError({
          page: 'subscriptions',
          errorCode: 'SUPABASE_SUBSCRIPTION_SAVE_FAILED',
          message: 'Subscription created in Stitch but failed to save subscriptionId→profileName mapping in Supabase: ' + sbErr,
          context: { stitchSubscriptionId: subscription.id, invoiceNumber },
        });
      } else {
        console.log('Supabase mapping saved:', subscription.id, '→', invoiceNumber);
      }
    } catch(sbErr) {
      console.error('Supabase save error:', sbErr.message);
      await logError({
        page: 'subscriptions',
        errorCode: 'SUPABASE_SUBSCRIPTION_SAVE_EXCEPTION',
        message: 'Supabase save threw: ' + sbErr.message,
        context: { stitchSubscriptionId: subscription.id, invoiceNumber },
      });
    }

    return res.status(200).json({
      id:                subscription.id,
      url:               subscription.url,
      merchantReference: invoiceNumber,
      startDate:         subscription.startDate,
      endDate:           subscription.endDate,
      status:            subscription.status,
    });

  } catch (err) {
    console.error('stitch-subscription error:', err.message);
    await logError({
      page: 'subscriptions',
      errorCode: 'STITCH_SUBSCRIPTION_EXCEPTION',
      message: err.message,
      context: { invoiceNumber, amount },
    });
    return res.status(500).json({ error: err.message });
  }
};
