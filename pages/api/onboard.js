import { supabaseAdmin } from '../../lib/supabaseAdmin'

// Only the admin may onboard clients (this route creates logins with the service role key).
const ADMINS = [process.env.ADMIN_EMAIL || process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'dieter@qkonbytes.com',
  ...(process.env.AUTO_OWNER_EMAILS || '').split(',')].map((s) => s.trim().toLowerCase()).filter(Boolean)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const { data: who } = token ? await supabaseAdmin.auth.getUser(token) : { data: null }
  if (!who?.user || !ADMINS.includes((who.user.email || '').toLowerCase())) {
    return res.status(403).json({ error: 'Only an admin can onboard clients.' })
  }

  const {
    fullName, company, email, password,
    zohoContact, zohoName,
    shopifyDomain, shopifyToken, shopifyVersion,
    googleCid, googleGa4, googleOauthId, googleOauthSecret, googleRefresh,
    metaAccount, metaToken, metaPixel, metaBusiness,
    notes,
  } = req.body

  // Validate required fields
  if (!fullName || !company || !email || !password || !zohoContact || !shopifyDomain || !shopifyToken) {
    return res.status(400).json({ error: 'Missing required fields.' })
  }

  try {
    // 1. Create Supabase Auth user
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // skip email confirmation
    })

    if (authError) {
      if (authError.message.includes('already registered')) {
        return res.status(400).json({ error: 'A user with this email already exists.' })
      }
      throw authError
    }

    const userId = authData.user.id

    // 2. Insert into Clients table (same UUID as auth user)
    const { error: clientError } = await supabaseAdmin
      .from('Clients')
      .insert({
        id: userId,
        full_name: fullName,
        company_name: company,
        email,
        is_active: true,
      })

    if (clientError) throw clientError

    // 3. Insert ZOHO credentials
    const { error: zohoError } = await supabaseAdmin
      .from('ZOHO_Customer_API')
      .insert({
        client_id: userId,
        zoho_contact_id: zohoContact,
        display_name: zohoName || company,
      })

    if (zohoError) throw zohoError

    // 4. Insert Shopify credentials
    const { error: shopifyError } = await supabaseAdmin
      .from('shopify_credentials')
      .insert({
        client_id: userId,
        shop_domain: shopifyDomain,
        access_token: shopifyToken,
        api_version: shopifyVersion || '2024-01',
      })

    if (shopifyError) throw shopifyError

    // 5. Insert Google credentials (only if provided)
    if (googleCid || googleGa4) {
      const { error: googleError } = await supabaseAdmin
        .from('google_credentials')
        .insert({
          client_id: userId,
          google_customer_id: googleCid || null,
          ga4_property_id: googleGa4 || null,
          oauth_client_id: googleOauthId || null,
          oauth_client_secret: googleOauthSecret || null,
          refresh_token: googleRefresh || null,
        })

      if (googleError) throw googleError
    }

    // 6. Insert Meta credentials (only if provided)
    if (metaAccount || metaToken) {
      const { error: metaError } = await supabaseAdmin
        .from('meta_credentials')
        .insert({
          client_id: userId,
          ad_account_id: metaAccount || null,
          access_token: metaToken || null,
          pixel_id: metaPixel || null,
          business_id: metaBusiness || null,
        })

      if (metaError) throw metaError
    }

    return res.status(200).json({ success: true, userId })

  } catch (err) {
    console.error('Onboarding error:', err)
    return res.status(500).json({ error: err.message || 'Onboarding failed.' })
  }
}
