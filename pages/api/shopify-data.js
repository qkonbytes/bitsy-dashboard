import { supabaseAdmin } from '../../lib/supabaseAdmin'
import { createClient } from '@supabase/supabase-js'

async function shopifyFetch(shop, accessToken, endpoint) {
  const res = await fetch(`https://${shop}/admin/api/2024-01/${endpoint}`, {
    headers: {
      'X-Shopify-Access-Token': accessToken,
      'Content-Type': 'application/json',
    },
  })
  if (!res.ok) throw new Error(`Shopify API error: ${res.status} ${endpoint}`)
  return res.json()
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  // Get auth token from request header
  const authHeader = req.headers.authorization
  if (!authHeader) return res.status(401).json({ error: 'Unauthorized' })

  const token = authHeader.replace('Bearer ', '')

  // Verify the user session
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )

  const { data: { user }, error: authError } = await supabase.auth.getUser(token)
  if (authError || !user) return res.status(401).json({ error: 'Invalid session' })

  try {
    // Get this client's Shopify credentials
    const { data: creds, error: credsError } = await supabaseAdmin
      .from('shopify_credentials')
      .select('shop_domain, access_token')
      .eq('client_id', user.id)
      .single()

    if (credsError || !creds) {
      return res.status(404).json({ error: 'No Shopify credentials found for this client.' })
    }

    const { shop_domain, access_token } = creds

    // Date range — current month
    const now = new Date()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString()

    // Fetch orders for this month
    const ordersData = await shopifyFetch(
      shop_domain, access_token,
      `orders.json?status=any&created_at_min=${startOfMonth}&created_at_max=${endOfMonth}&limit=250&fields=id,total_price,created_at,line_items,source_name`
    )

    const orders = ordersData.orders || []

    // Calculate KPIs from orders
    const totalRevenue = orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0)
    const totalOrders = orders.length
    const aov = totalOrders > 0 ? totalRevenue / totalOrders : 0

    // Top products from line items
    const productMap = {}
    orders.forEach(order => {
      (order.line_items || []).forEach(item => {
        if (!productMap[item.product_id]) {
          productMap[item.product_id] = {
            name: item.name,
            sku: item.sku || '-',
            orders: 0,
            revenue: 0,
          }
        }
        productMap[item.product_id].orders += item.quantity
        productMap[item.product_id].revenue += parseFloat(item.price) * item.quantity
      })
    })

    const topProducts = Object.values(productMap)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8)
      .map((p, i) => ({ ...p, rank: i + 1, aov: p.orders > 0 ? p.revenue / p.orders : 0 }))

    // Traffic sources from order source_name
    const sourceMap = {}
    orders.forEach(order => {
      const src = order.source_name || 'Direct'
      if (!sourceMap[src]) sourceMap[src] = { orders: 0, revenue: 0 }
      sourceMap[src].orders++
      sourceMap[src].revenue += parseFloat(order.total_price || 0)
    })

    const trafficSources = Object.entries(sourceMap).map(([source, data]) => ({
      source,
      orders: data.orders,
      revenue: data.revenue,
      percentage: totalOrders > 0 ? ((data.orders / totalOrders) * 100).toFixed(1) : 0,
    }))

    // Daily revenue for chart
    const dailyMap = {}
    orders.forEach(order => {
      const day = order.created_at?.substring(0, 10)
      if (!dailyMap[day]) dailyMap[day] = 0
      dailyMap[day] += parseFloat(order.total_price || 0)
    })

    const dailyRevenue = Object.entries(dailyMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, revenue]) => ({ date, revenue }))

    return res.status(200).json({
      shop: shop_domain,
      period: `${now.toLocaleString('default', { month: 'long' })} ${now.getFullYear()}`,
      kpis: {
        totalRevenue,
        totalOrders,
        aov,
      },
      topProducts,
      trafficSources,
      dailyRevenue,
    })

  } catch (err) {
    console.error('Shopify data error:', err)
    return res.status(500).json({ error: err.message || 'Failed to fetch Shopify data.' })
  }
}
