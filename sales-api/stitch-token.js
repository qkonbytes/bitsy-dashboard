// Vercel Serverless Function — /api/stitch-token
// Stitch Express API — POST https://express.stitch.money/api/v1/token
// Tokens are valid for 15 minutes
// Docs: https://express.stitch.money/api-docs/quickstart

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { scope } = req.body || {};
  if (!scope) return res.status(400).json({ error: 'scope is required' });

  const clientId     = process.env.STITCH_CLIENT_ID;
  const clientSecret = process.env.STITCH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'Missing STITCH_CLIENT_ID or STITCH_CLIENT_SECRET env vars' });
  }

  try {
    const tokenRes = await fetch('https://express.stitch.money/api/v1/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ clientId, clientSecret, scope }),
    });

    const text = await tokenRes.text();
    let data;
    try { data = JSON.parse(text); }
    catch { return res.status(500).json({ error: 'Stitch non-JSON response: ' + text.substring(0, 300) }); }

    if (!tokenRes.ok || !data.success) {
      return res.status(tokenRes.status).json({
        error: data.message || data.error || 'Token request failed',
      });
    }

    // Return accessToken in a consistent format
    return res.status(200).json({ access_token: data.data.accessToken });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
