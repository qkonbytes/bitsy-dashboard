import { supabaseAdmin } from '../../lib/supabaseAdmin'

export default async function handler(req, res) {
  const { code, shop, state } = req.query

  // 1. Validate required params
  if (!code || !shop) {
    return res.status(400).json({ error: 'Missing code or shop parameter.' })
  }

  // 2. Validate shop domain
  if (!shop.match(/^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/)) {
    return res.status(400).json({ error: 'Invalid shop domain.' })
  }

  const clientId     = process.env.SHOPIFY_CLIENT_ID
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET

  try {
    // 3. Exchange code for permanent access token
    const tokenResponse = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id:     clientId,
        client_secret: clientSecret,
        code,
      }),
    })

    if (!tokenResponse.ok) {
      const err = await tokenResponse.text()
      console.error('Shopify token exchange failed:', err)
      return res.status(400).json({ error: 'Failed to exchange code for access token.' })
    }

    const { access_token } = await tokenResponse.json()

    if (!access_token) {
      return res.status(400).json({ error: 'No access token returned by Shopify.' })
    }

    // 4. Save to Supabase shopify_credentials table
    // Check if this shop already exists — if so update, otherwise insert
    const { data: existing } = await supabaseAdmin
      .from('shopify_credentials')
      .select('id')
      .eq('shop_domain', shop)
      .single()

    if (existing) {
      // Update existing record
      const { error: updateError } = await supabaseAdmin
        .from('shopify_credentials')
        .update({
          access_token,
          app_client_id:     clientId,
          app_client_secret: clientSecret,
          updated_at:        new Date().toISOString(),
        })
        .eq('shop_domain', shop)

      if (updateError) throw updateError
    } else {
      // Insert new record
      const { error: insertError } = await supabaseAdmin
        .from('shopify_credentials')
        .insert({
          shop_domain:       shop,
          access_token,
          app_client_id:     clientId,
          app_client_secret: clientSecret,
        })

      if (insertError) throw insertError
    }

    // 5. Redirect to dashboard with success message
    return res.redirect(`https://bitsy-dashboard.com/dashboard/overview?shopify_connected=true&shop=${shop}`)

  } catch (err) {
    console.error('Shopify callback error:', err)
    return res.status(500).json({ error: err.message || 'OAuth callback failed.' })
  }
}
