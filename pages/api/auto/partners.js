import { route, autoDb, must, body, isUuid, HttpError, audit } from '../../../lib/auto/server'

const KEYS = ['calls', 'projection', 'customers', 'customer_list', 'brands', 'endpoints', 'errors']
function clean(b) {
  const out = {}
  if (b.name !== undefined) { out.name = String(b.name).trim(); if (!out.name) throw new HttpError(400, 'Please enter the partner name.') }
  if (b.contact_email !== undefined) out.contact_email = String(b.contact_email || '').trim() || null
  if (b.scope !== undefined) { if (!['referred', 'all'].includes(b.scope)) throw new HttpError(400, 'Invalid scope.'); out.scope = b.scope }
  if (b.visibility !== undefined) out.visibility = Object.fromEntries(KEYS.map((k) => [k, Boolean(b.visibility?.[k])]))
  return out
}

export default route({
  POST: async (req, a) => {
    const v = clean(body(req))
    if (!v.name) throw new HttpError(400, 'Please enter the partner name.')
    const row = must(await autoDb.from('partners').insert(v).select('id').single())
    await audit(a, 'create', 'partner', row.id, null, v)
    return { id: row.id }
  },
  PUT: async (req, a) => {
    const b = body(req)
    if (!isUuid(b.id)) throw new HttpError(400, 'Invalid partner.')
    const v = clean(b)
    must(await autoDb.from('partners').update(v).eq('id', b.id))
    await audit(a, 'update', 'partner', b.id, null, v)
    return { ok: true }
  },
})
