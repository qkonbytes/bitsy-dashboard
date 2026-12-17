import { route, autoDb, must, isStaff, isUuid, HttpError, sastToday, addDays, dayFraction, weekday, daysInMonth, weekdayAverages, recentErrors } from '../../../lib/auto/server'

// What a partner sees. Team members can preview any partner with ?partnerId=
export default route({
  GET: async (req, a) => {
    let partner = a.partner
    if (isStaff(a)) {
      const pid = req.query.partnerId
      const q = autoDb.from('partners').select('id,name,scope,visibility,contact_email').order('name').limit(1)
      partner = must(await (isUuid(pid) ? q.eq('id', pid) : q).maybeSingle())
      if (!partner) return { partner: null, empty: true }
    }
    if (!partner) throw new HttpError(403, 'No partner account.')
    const v = { calls: true, projection: true, customers: true, customer_list: true, brands: true, endpoints: false, errors: false, ...(partner.visibility || {}) }

    let cq = autoDb.from('v_customer_overview').select('id,name,status,plan_name,cycle_calls,cycle_vin_calls')
    if (partner.scope !== 'all') cq = cq.eq('partner_id', partner.id)
    const customers = must(await cq.order('name'))
    const ids = customers.map((c) => c.id)
    const out = { partner: { id: partner.id, name: partner.name, scope: partner.scope }, visibility: v, today: sastToday() }
    if (ids.length === 0) return { ...out, customersCount: 0 }

    const today = sastToday(), mStart = today.slice(0, 8) + '01', dim = daysInMonth(today)
    const [series, breakdown, wd] = await Promise.all([
      autoDb.rpc('dash_series', { p_from: mStart, p_to: today, p_customers: ids }).then(must),
      (v.brands || v.endpoints || v.customer_list) ? autoDb.rpc('dash_breakdown', { p_from: mStart, p_to: today, p_customers: ids }).then(must) : null,
      v.projection ? weekdayAverages(ids) : null,
    ])
    const frac = dayFraction(), days = [], actual = [], ghost = []
    for (let i = 0; i < dim; i++) {
      const d = addDays(mStart, i), r = series.find((x) => x.day === d)
      days.push(d); actual.push(r ? Number(r.calls) : 0)
      ghost.push(!wd ? 0 : d < today ? 0 : d === today ? wd[weekday(d)] * (1 - frac) : wd[weekday(d)])
    }
    const mtd = actual.reduce((s, x) => s + x, 0)
    if (v.calls) Object.assign(out, { mtd, days, actual })
    if (v.projection) Object.assign(out, { projected: mtd + ghost.reduce((s, x) => s + x, 0), ghost })
    if (v.customers) Object.assign(out, { customersCount: customers.length, activeCount: customers.filter((c) => c.status === 'active').length })
    if (v.customer_list) {
      const byC = Object.fromEntries((breakdown?.customers || []).map((r) => [r.customer_id, Number(r.calls)]))
      out.customerList = customers.map((c) => ({ name: c.name, status: c.status, plan: c.plan_name, calls: byC[c.id] || 0 })).sort((x, y) => y.calls - x.calls)
    }
    if (v.brands) out.brands = breakdown.brands
    if (v.endpoints) out.endpoints = breakdown.endpoints
    if (v.errors) {
      const names = Object.fromEntries(customers.map((c) => [c.id, c.name]))
      out.errors = (await recentErrors({ customers: ids, limit: 15 })).map((e) => ({ occurred_at: e.occurred_at, endpoint: e.endpoint, status_code: e.status_code, outcome: e.outcome, error_message: e.error_message, customer: names[e.customer_id] }))
    }
    return out
  },
}, { read: 'any' })
