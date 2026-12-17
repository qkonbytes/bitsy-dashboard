// Vercel Serverless Function — /api/zoho-token
// Exchanges ZOHO refresh token for a short-lived access token
// ZOHO access tokens expire after 1 hour

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const clientId     = process.env.ZOHO_CLIENT_ID;
  const clientSecret = process.env.ZOHO_CLIENT_SECRET;
  const refreshToken = process.env.ZOHO_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    return res.status(500).json({ error: 'Missing ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET or ZOHO_REFRESH_TOKEN env vars' });
  }

  try {
    const params = new URLSearchParams({
      refresh_token: refreshToken,
      client_id:     clientId,
      client_secret: clientSecret,
      grant_type:    'refresh_token',
    });

    const tokenRes = await fetch('https://accounts.zoho.com/oauth/v2/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body:    params.toString(),
    });

    const text = await tokenRes.text();
    let data;
    try { data = JSON.parse(text); }
    catch { return res.status(500).json({ error: 'ZOHO non-JSON: ' + text.substring(0, 300) }); }

    if (!tokenRes.ok || !data.access_token) {
      return res.status(tokenRes.status).json({
        error: data.error || data.message || 'ZOHO token refresh failed',
      });
    }

    return res.status(200).json({ access_token: data.access_token });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
