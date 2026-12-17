import { route, autoDb, must, isUuid, HttpError } from '../../../../../lib/auto/server'

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

export default route({
  GET: async (req) => {
    const { id, from, to } = req.query
    if (!isUuid(id) || !isDate(from) || !isDate(to)) throw new HttpError(400, 'Choose a valid date range.')
    const [a, b] = from <= to ? [from, to] : [to, from]
    const rows = must(await autoDb.rpc('dash_series', { p_from: a, p_to: b, p_customers: [id] }))
    const t = rows.reduce((s, r) => ({ calls: s.calls + Number(r.calls), vin: s.vin + Number(r.vin_calls), errors: s.errors + Number(r.errors) }), { calls: 0, vin: 0, errors: 0 })
    return { from: a, to: b, calls: t.calls, vin: t.vin, api: t.calls - t.vin, errors: t.errors }
  },
})
