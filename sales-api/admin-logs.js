// Vercel Serverless Function — /api/admin-logs
// Returns recent ErrorLogs rows for the admin Troubleshooting page.
// GET /api/admin-logs              -> last 100 logs across all pages
// GET /api/admin-logs?page=once-off -> last 100 logs for that page only
// GET /api/admin-logs?page=subscriptions&limit=50

const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { page, limit } = req.query || {};
  const cappedLimit = Math.min(parseInt(limit) || 100, 500);

  let url = `${SUPABASE_URL}/rest/v1/ErrorLogs?select=*&order=created_at.desc&limit=${cappedLimit}`;
  if (page) {
    url += `&page=eq.${encodeURIComponent(page)}`;
  }

  try {
    const r = await fetch(url, {
      headers: {
        'apikey':        SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      },
    });
    if (!r.ok) {
      const errText = await r.text();
      return res.status(500).json({ error: 'Supabase query failed: ' + errText });
    }
    const data = await r.json();
    return res.status(200).json({ logs: data });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
