import {
  route, autoDb, must, body, isUuid, HttpError, audit, sastToday, addDays, dayFraction, weekday,
  weekdayAverages, expectedCalls, cycleBounds, plansAndPartners, recentErrors,
} from '../../../../../lib/auto/server'

async function load(id) {
  if (!isUuid(id)) throw new HttpError(404, 'Customer not found.')
  const c = must(await autoDb.from('v_customer_overview').select('*').eq('id', id).maybeSingle())
  if (!c) throw new HttpError(404, 'Customer not found.')
  return c
}

export default route({
  GET: async (req) => {
    const id = req.query.id
    const c = await load(id)
    const today = sastToday()
    const [brands, allBrands, keys, cycles, series, wd, errors, extra] = await Promise.all([
      autoDb.from('customer_brands').select('brand').eq('customer_id', id).then(must),
      autoDb.from('brands').select('name').eq('active', true).order('name').then(must),
      autoDb.from('api_keys').select('id,key_prefix,label,created_at,revoked_at,last_used_at').eq('customer_id', id).order('created_at', { ascending: false }).then(must),
      autoDb.from('billing_cycles').select('*').eq('customer_id', id).order('cycle_start', { ascending: false }).limit(13).then(must),
      autoDb.rpc('dash_series', { p_from: addDays(today, -89), p_to: today, p_customers: [id] }).then(must),
      weekdayAverages([id]),
      recentErrors({ customers: [id], limit: 300 }),
      plansAndPartners(),
    ])

    // Projection: this cycle to its end, then the next three cycles, from the last 4 weeks' weekday averages.
    const last28 = series.filter((r) => r.day >= addDays(today, -28) && r.day < today)
    const t28 = last28.reduce((s, r) => s + Number(r.calls), 0)
    const vinShare = t28 ? last28.reduce((s, r) => s + Number(r.vin_calls), 0) / t28 : 0
    const cur = cycleBounds(c.cycle_anchor_day, today)
    const frac = dayFraction()
    const usedNow = (c.cycle_calls || 0) + (c.cycle_vin_calls || 0)
    const restOfCycle = wd[weekday(today)] * (1 - frac) + (cur.end > today ? expectedCalls(wd, addDays(today, 1), cur.end) : 0)
    const forecast = [{ start: cur.start, end: cur.end, current: true, calls: usedNow + restOfCycle }]
    let s = addDays(cur.end, 1)
    for (let i = 0; i < 3; i++) {
      const b = cycleBounds(c.cycle_anchor_day, s)
      forecast.push({ start: b.start, end: b.end, calls: expectedCalls(wd, b.start, b.end) })
      s = addDays(b.end, 1)
    }
    forecast.forEach((f) => { f.vin = f.calls * vinShare; f.api = f.calls - f.vin })

    return {
      customer: c, brands: brands.map((b) => b.brand), allBrands: allBrands.map((b) => b.name),
      keys, cycles, series, forecast, vinShare, errors, today, ...extra,
    }
  },

  PATCH: async (req, a) => {
    const id = req.query.id
    const c = await load(id)
    const b = body(req)
    const changes = {}

    // Account details
    const upd = {}
    if (b.status !== undefined) {
      if (!['trial', 'active', 'suspended', 'cancelled'].includes(b.status)) throw new HttpError(400, 'Invalid status.')
      upd.status = b.status
    }
    if (b.technical_email !== undefined) upd.technical_email = String(b.technical_email || '').trim() || null
    if (b.partner_id !== undefined) {
      if (b.partner_id && !isUuid(b.partner_id)) throw new HttpError(400, 'Invalid partner.')
      upd.partner_id = b.partner_id || null
    }
    if (b.test_mode !== undefined) upd.test_mode = Boolean(b.test_mode)
    if (b.name !== undefined && String(b.name).trim()) upd.name = String(b.name).trim()
    if (Object.keys(upd).length) { must(await autoDb.from('customers').update(upd).eq('id', id)); changes.account = upd }

    // VIN price / cap: applies now (a new settings row copying the current one)
    if (b.vin_rate !== undefined || b.vin_cap !== undefined) {
      const curS = must(await autoDb.from('current_customer_settings').select('*').eq('customer_id', id).maybeSingle())
      if (!curS) throw new HttpError(400, 'This customer has no package yet.')
      const rate = b.vin_rate !== undefined ? Number(b.vin_rate) : Number(curS.vin_rate)
      const cap = b.vin_cap === undefined ? curS.vin_calls : (b.vin_cap === null || b.vin_cap === '' ? null : parseInt(b.vin_cap, 10))
      if (!(rate >= 0) || (cap !== null && !(cap >= 0))) throw new HttpError(400, 'Invalid VIN price or cap.')
      const { id: _i, created_at: _c, effective_from: _e, ...copy } = curS
      must(await autoDb.from('customer_settings').insert({ ...copy, vin_rate: rate, vin_oob_rate: rate, vin_calls: cap, changed_by: a.user.id, note: 'VIN price/cap changed' }))
      changes.vin = { rate, cap }
    }

    // Package: starts on the next billing cycle
    if (b.package) {
      const plan = String(b.package.plan || ''), blocks = Math.max(0, Math.min(100, parseInt(b.package.blocks || 0, 10) || 0))
      if (plan === c.plan_id && blocks === (c.extra_brand_blocks || 0)) {
        must(await autoDb.from('customer_settings').delete().eq('customer_id', id).gt('effective_from', new Date().toISOString()))
        changes.package = 'unchanged; scheduled change removed'
      } else {
        must(await autoDb.rpc('set_package', { p_customer: id, p_plan: plan, p_extra_blocks: blocks, p_changed_by: a.user.id, p_immediate: false }))
        changes.package = { plan, blocks }
      }
    }
    if (b.cancelPending) {
      must(await autoDb.from('customer_settings').delete().eq('customer_id', id).gt('effective_from', new Date().toISOString()))
      changes.cancelPending = true
    }

    // Fitment brands (the database refuses more than the current package allows)
    if (Array.isArray(b.brands)) {
      const list = [...new Set(b.brands.map((x) => String(x)))]
      if (c.max_brands != null && list.length > c.max_brands) {
        throw new HttpError(400, `This package allows ${c.max_brands} brands; ${list.length} are ticked.`)
      }
      const n = must(await autoDb.rpc('set_customer_brands', { p_customer: id, p_brands: list }))
      changes.brands = n
    }

    await audit(a, 'update', 'customer', id, null, changes)
    return { ok: true, changes }
  },
})
