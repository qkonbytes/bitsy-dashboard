import { route, autoDb, must, body, HttpError, audit, plansAndPartners } from '../../../lib/auto/server'

export default route({
  GET: async () => {
    const [settings, partners, members, staff, extra] = await Promise.all([
      autoDb.from('platform_settings').select('*').single().then(must),
      autoDb.from('partners').select('*').order('name').then(must),
      autoDb.from('partner_members').select('partner_id,user_id,email,created_at').then(must),
      autoDb.from('staff_members').select('*').order('created_at').then(must),
      plansAndPartners(),
    ])
    return {
      settings, staff, plans: extra.plans,
      partners: partners.map((p) => ({ ...p, members: members.filter((m) => m.partner_id === p.id) })),
      ownerEmails: (process.env.AUTO_OWNER_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
    }
  },
  PUT: async (req, a) => {
    const b = body(req)
    const upd = {}
    if (b.company !== undefined) upd.company = String(b.company).trim() || 'Q-KON Bytes'
    if (b.monthly_allowance !== undefined) {
      const n = parseInt(b.monthly_allowance, 10); if (!(n > 0)) throw new HttpError(400, 'The allowance must be more than 0.'); upd.monthly_allowance = n
    }
    if (b.alert_pct !== undefined) {
      const n = parseInt(b.alert_pct, 10); if (!(n >= 1 && n <= 100)) throw new HttpError(400, 'The alert level must be 1 to 100.'); upd.alert_pct = n
    }
    if (b.alert_email !== undefined) upd.alert_email = String(b.alert_email || '').trim() || null
    upd.updated_at = new Date().toISOString()
    const before = must(await autoDb.from('platform_settings').select('*').single())
    must(await autoDb.from('platform_settings').update(upd).eq('id', true))
    await audit(a, 'update', 'platform_settings', 'true', before, upd)
    return { ok: true }
  },
})
