export default function handler(req, res) {
  const { shop } = req.query

  if (!shop) {
    return res.status(400).json({ error: 'Missing shop parameter. Use ?shop=yourstore.myshopify.com' })
  }

  // Validate shop domain format
  if (!shop.match(/^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/)) {
    return res.status(400).json({ error: 'Invalid shop domain format.' })
  }

  const clientId = process.env.SHOPIFY_CLIENT_ID
  const scopes = 'read_orders,read_all_orders,read_products,read_analytics,read_customers,read_reports'
  const redirectUri = `https://bitsy-dashboard.com/api/shopify-callback`
  const nonce = Math.random().toString(36).substring(2) // basic nonce for state param

  const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${clientId}&scope=${scopes}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${nonce}`

  return res.redirect(installUrl)
}
