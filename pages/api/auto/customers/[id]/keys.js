import { route, autoDb, must, body, isUuid, HttpError, audit } from '../../../../../lib/auto/server'

export default route({
  // New key: returned once, only its fingerprint is stored.
  POST: async (req, a) => {
    const id = req.query.id
    if (!isUuid(id)) throw new HttpError(404, 'Customer not found.')
    const label = String(body(req).label || '').slice(0, 80) || null
    const key = must(await autoDb.rpc('create_api_key', { p_customer: id, p_label: label }))
    await audit(a, 'create', 'api_key', id, null, { label, prefix: String(key).slice(0, 12) })
    return { key }
  },
  // Revoke: ?keyId=
  DELETE: async (req, a) => {
    const id = req.query.id, keyId = req.query.keyId
    if (!isUuid(id) || !isUuid(keyId)) throw new HttpError(400, 'Invalid key.')
    must(await autoDb.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', keyId).eq('customer_id', id).is('revoked_at', null))
    await audit(a, 'revoke', 'api_key', keyId, null, { customer: id })
    return { ok: true }
  },
})
