import { route, autoDb, must, sastToday, addDays, isUuid, recentErrors } from '../../../lib/auto/server'

const RANGES = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 }

export default route({
  GET: async (req) => {
    const today = sastToday()
    const range = (RANGES[req.query.range] || req.query.range === 'mtd') ? req.query.range : '30d'
    const len = range === 'mtd' ? Number(today.slice(8, 10)) : RANGES[range]
    const from = addDays(today, -(len - 1))
    const customer = isUuid(req.query.customer) ? req.query.customer : null
    const endpoint = typeof req.query.endpoint === 'string' && req.query.endpoint.startsWith('/') ? req.query.endpoint : null
    const cs = customer ? [customer] : null

    const [series, prev, breakdown, customers, errors] = await Promise.all([
      autoDb.rpc('dash_series', { p_from: from, p_to: today, p_customers: cs, p_endpoint: endpoint }).then(must),
      autoDb.rpc('dash_series', { p_from: addDays(from, -len), p_to: addDays(from, -1), p_customers: cs, p_endpoint: endpoint }).then(must),
      autoDb.rpc('dash_breakdown', { p_from: from, p_to: today, p_customers: cs, p_endpoint: endpoint }).then(must),
      autoDb.from('customers').select('id,name').order('name').then(must),
      recentErrors({ customers: cs, endpoint, limit: 500 }),
    ])
    const sum = (rows, k) => rows.reduce((s, r) => s + Number(r[k]), 0)
    const names = Object.fromEntries(customers.map((c) => [c.id, c.name]))
    let points = series.map((r) => ({ label: r.day, calls: Number(r.calls), errors: Number(r.errors) }))
    if (len > 92) { // monthly
      const m = new Map()
      for (const p of points) { const k = p.label.slice(0, 7); const x = m.get(k) || { label: k, calls: 0, errors: 0 }; x.calls += p.calls; x.errors += p.errors; m.set(k, x) }
      points = [...m.values()]
    }
    return {
      range, from, to: today, days: len, monthly: len > 92,
      total: sum(series, 'calls'), vin: sum(series, 'vin_calls'), errors: sum(series, 'errors'), previous: sum(prev, 'calls'),
      points, endpoints: breakdown.endpoints, brands: breakdown.brands,
      topCustomers: breakdown.customers.slice(0, 10).map((r) => ({ ...r, name: names[r.customer_id] || 'Unknown' })),
      active: breakdown.customers.filter((r) => Number(r.calls) > 0).length,
      customers, errorLog: errors.filter((e) => e.occurred_at >= from).map((e) => ({ ...e, customer: names[e.customer_id] || '—' })),
    }
  },
})
