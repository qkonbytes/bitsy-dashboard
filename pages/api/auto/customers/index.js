import { randomUUID } from 'crypto'
import { route, autoDb, must, body, isUuid, HttpError, audit, plansAndPartners } from '../../../../lib/auto/server'

export default route({
  GET: async () => {
    const [rows, extra] = await Promise.all([
      autoDb.from('v_customer_overview').select('*').order('name').then(must),
      plansAndPartners(),
    ])
    return { customers: rows, ...extra }
  },

  // Create a customer on a package (applies straight away) with its first API key.
  POST: async (req, a) => {
    const b = body(req)
    const name = String(b.name || '').trim()
    if (!name) throw new HttpError(400, 'Please enter the company name.')
    const plan = String(b.plan || 'bitsy_auto')
    const blocks = Math.max(0, Math.min(100, parseInt(b.blocks || 0, 10) || 0))
    const id = b.clientId ? String(b.clientId).trim() : randomUUID()
    if (!isUuid(id)) throw new HttpError(400, 'The client ID must be the UUID from the Clients table.')
    if (b.partnerId && !isUuid(b.partnerId)) throw new HttpError(400, 'Invalid partner.')

    const { error } = await autoDb.from('customers').insert({
      id, name, plan_id: plan, status: b.status === 'active' ? 'active' : 'trial',
      partner_id: b.partnerId || null, technical_email: b.email ? String(b.email).trim() : null,
      test_mode: Boolean(b.testMode),
    })
    if (error) {
      if (error.code === '23505') throw new HttpError(400, 'A customer with this ID already exists.')
      if (error.code === '23503') throw new HttpError(400, 'Unknown package or partner.')
      must({ error })
    }
    must(await autoDb.rpc('set_package', { p_customer: id, p_plan: plan, p_extra_blocks: blocks, p_changed_by: a.user.id, p_immediate: true }))
    const key = must(await autoDb.rpc('create_api_key', { p_customer: id, p_label: 'First key' }))
    await audit(a, 'create', 'customer', id, null, { name, plan, blocks })
    return { id, key }
  },
})
