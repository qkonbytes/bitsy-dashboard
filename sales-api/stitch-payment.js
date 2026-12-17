// Vercel Serverless Function — /api/stitch-payment
// Stitch Express API — POST https://express.stitch.money/api/v1/payment-links
// Docs: https://express.stitch.money/api-docs

const { logError } = require('./_errorLogger');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { token, fname, lname, email, quote, amount } = req.body || {};

  if (!token)  return res.status(400).json({ error: 'token is required' });
  if (!amount) return res.status(400).json({ error: 'amount is required' });
  if (!quote)  return res.status(400).json({ error: 'quote (merchantReference) is required' });

  const amountCents = Math.round(parseFloat(amount) * 100);
  if (amountCents < 100) {
    return res.status(400).json({ error: 'Amount must be at least R1.00 (100 cents)' });
  }

  try {
    const body = {
      amount:            amountCents,
      payerName:         `${fname || ''} ${lname || ''}`.trim() || 'Customer',
      merchantReference: quote,
      ...(email && { payerEmailAddress: email }),
    };

    console.log('Stitch payment request body:', JSON.stringify(body));

    const paymentRes = await fetch('https://express.stitch.money/api/v1/payment-links', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    const text = await paymentRes.text();
    console.log('Stitch raw response:', text);

    let data;
    try { data = JSON.parse(text); }
    catch {
      await logError({
        page: 'once-off',
        errorCode: 'STITCH_PAYMENT_NON_JSON',
        message: 'Stitch returned non-JSON response on payment link creation',
        context: { quote, raw: text.substring(0, 300) },
      });
      return res.status(500).json({ error: 'Stitch non-JSON: ' + text.substring(0, 300) });
    }

    if (!paymentRes.ok || !data.success) {
      await logError({
        page: 'once-off',
        errorCode: 'STITCH_PAYMENT_LINK_FAILED',
        message: data.message || data.error || 'Payment link creation failed',
        context: { quote, amount, raw: data },
      });
      return res.status(paymentRes.status).json({
        error: data.message || data.error || 'Payment link creation failed',
        raw:   data,
      });
    }

    console.log('Stitch success response:', JSON.stringify(data));

    const payment = data.data?.payment || data.data;

    if (!payment?.link) {
      await logError({
        page: 'once-off',
        errorCode: 'STITCH_NO_PAYMENT_LINK_URL',
        message: 'Stitch did not return a payment link URL',
        context: { quote, raw: data },
      });
      return res.status(500).json({
        error: 'Stitch did not return a payment link URL.',
        raw:   data,
      });
    }

    return res.status(200).json({
      id:     payment.id,
      url:    payment.link,   // per PaymentLink schema: `link` field
      amount: payment.amount,
      status: payment.status,
    });

  } catch (err) {
    console.error('stitch-payment error:', err.message);
    await logError({
      page: 'once-off',
      errorCode: 'STITCH_PAYMENT_EXCEPTION',
      message: err.message,
      context: { quote, amount },
    });
    return res.status(500).json({ error: err.message });
  }
};
