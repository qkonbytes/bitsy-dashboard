// Add or remove people: Q-KON Bytes team members and partner logins.
// Logins live in the Bitsy Dashboard project; new people get an invite email to set their password.
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin'
import { route, autoDb, must, body, isUuid, HttpError, audit } from '../../../lib/auto/server'

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

async function findOrInvite(email, origin) {
  const supabaseAdmin = getSupabaseAdmin()
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new HttpError(500, 'Could not look up users.')
    const hit = data.users.find((u) => (u.email || '').toLowerCase() === email)
    if (hit) return { id: hit.id, invited: false }
    if (data.users.length < 1000) break
  }
  const { data, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, { redirectTo: `${origin}/reset-password` })
  if (error) throw new HttpError(400, `Could not send the invite: ${error.message}`)
  return { id: data.user.id, invited: true }
}

export default route({
  POST: async (req, a) => {
    const b = body(req)
    const email = String(b.email || '').trim().toLowerCase()
    if (!emailOk(email)) throw new HttpError(400, 'Please enter a valid email address.')
    if (!getSupabaseAdmin()) throw new HttpError(503, 'DASHBOARD_SUPABASE_SERVICE_ROLE_KEY is not set, so logins cannot be created.')
    const origin = (process.env.APP_URL || `https://${req.headers.host}`).replace(/\/+$/, '')

    if (b.type === 'staff') {
      const role = ['owner', 'admin', 'viewer'].includes(b.role) ? b.role : 'viewer'
      if (role === 'owner' && a.role !== 'owner') throw new HttpError(403, 'Only an owner can add another owner.')
      const u = await findOrInvite(email, origin)
      must(await autoDb.from('staff_members').upsert({ user_id: u.id, email, name: String(b.name || '').trim() || null, role }))
      await audit(a, 'add', 'staff_member', u.id, null, { email, role })
      return { ok: true, invited: u.invited }
    }
    if (b.type === 'partner') {
      if (!isUuid(b.partnerId)) throw new HttpError(400, 'Choose a partner.')
      const u = await findOrInvite(email, origin)
      must(await autoDb.from('partner_members').upsert({ partner_id: b.partnerId, user_id: u.id, email }))
      await audit(a, 'add', 'partner_member', u.id, null, { email, partner: b.partnerId })
      return { ok: true, invited: u.invited }
    }
    throw new HttpError(400, 'Unknown member type.')
  },

  // Removes access to Bitsy Auto only; the login itself stays (it may be used for the client portal).
  DELETE: async (req, a) => {
    const { type, userId, partnerId } = req.query
    if (!isUuid(userId)) throw new HttpError(400, 'Invalid user.')
    if (type === 'staff') {
      if (userId === a.user.id) throw new HttpError(400, 'You cannot remove yourself.')
      must(await autoDb.from('staff_members').delete().eq('user_id', userId))
    } else if (type === 'partner' && isUuid(partnerId)) {
      must(await autoDb.from('partner_members').delete().eq('user_id', userId).eq('partner_id', partnerId))
    } else throw new HttpError(400, 'Unknown member type.')
    await audit(a, 'remove', `${type}_member`, userId, null, { partnerId: partnerId || null })
    return { ok: true }
  },
})
