import { route, autoDb, must, sastToday, dayFraction, weekday, daysInMonth, weekdayAverages, recentErrors, addDays } from '../../../lib/auto/server'

export default route({
  GET: async () => {
    const today = sastToday(), mStart = today.slice(0, 8) + '01', dim = daysInMonth(today)
    const [settings, series, wd, breakdown, customers, errors] = await Promise.all([
      autoDb.from('platform_settings').select('*').single().then(must),
      autoDb.rpc('dash_series', { p_from: mStart, p_to: today }).then(must),
      weekdayAverages(),
      autoDb.rpc('dash_breakdown', { p_from: mStart, p_to: today }).then(must),
      autoDb.from('v_customer_overview').select('id,name,status,plan_name,api_allowance,test_mode').then(must),
      recentErrors({ limit: 8 }),
    ])
    const frac = dayFraction()
    const days = [], actual = [], ghost = []
    for (let i = 0; i < dim; i++) {
      const d = addDays(mStart, i), row = series.find((r) => r.day === d)
      days.push(d); actual.push(row ? Number(row.calls) : 0)
      ghost.push(d < today ? 0 : d === today ? wd[weekday(d)] * (1 - frac) : wd[weekday(d)])
    }
    const mtd = actual.reduce((a, b) => a + b, 0)
    const errorsMtd = series.reduce((a, r) => a + Number(r.errors), 0)
    const projected = mtd + ghost.reduce((a, b) => a + b, 0)
    const names = Object.fromEntries(customers.map((c) => [c.id, c]))
    const todayCalls = actual[days.indexOf(today)] || 0
    const lastWeekSameDay = Number((await autoDb.rpc('dash_series', { p_from: addDays(today, -7), p_to: addDays(today, -7) }).then(must))[0]?.calls || 0)
    return {
      today, monthStart: mStart, settings,
      mtd, projected, errorsMtd, todayCalls, lastWeekSameDay: lastWeekSameDay * frac, dayFraction: frac,
      days, actual, ghost,
      counts: {
        total: customers.length,
        active: customers.filter((c) => c.status === 'active').length,
        trial: customers.filter((c) => c.status === 'trial').length,
        suspended: customers.filter((c) => c.status === 'suspended').length,
        test: customers.filter((c) => c.test_mode).length,
      },
      brands: breakdown.brands,
      topCustomers: breakdown.customers.slice(0, 6).map((r) => ({ ...r, name: names[r.customer_id]?.name || 'Unknown', plan: names[r.customer_id]?.plan_name, allowance: names[r.customer_id]?.api_allowance })),
      errors: errors.map((e) => ({ ...e, customer: names[e.customer_id]?.name || '—' })),
    }
  },
})
