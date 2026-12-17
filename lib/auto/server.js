// Server-only helpers for the Bitsy Auto section. Never import this from a page component.
// Logins come from the Bitsy Dashboard Supabase project; Bitsy Auto data lives in bitsy-auto-control,
// which only this server talks to (with its secret key).
import { createClient } from '@supabase/supabase-js'

const noSession = { auth: { persistSession: false, autoRefreshToken: false } }

export const autoDb = createClient(process.env.AUTO_SUPABASE_URL || 'http://missing', process.env.AUTO_SUPABASE_SECRET_KEY || 'missing', noSession)
const authClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://missing', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'missing', noSession)

const OWNER_EMAILS = (process.env.AUTO_OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

// Who is calling, and what may they see? Returns null when the user has no Bitsy Auto access.
export async function getAccess(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Please sign in.')
  const { data, error } = await authClient.auth.getUser(token)
  if (error || !data?.user) throw new HttpError(401, 'Your session has expired. Please sign in again.')
  const user = data.user
  const email = (user.email || '').toLowerCase()

  if (OWNER_EMAILS.includes(email)) return { user, email, role: 'owner', name: user.user_metadata?.name || email }

  const { data: staff } = await autoDb.from('staff_members').select('role, name').eq('user_id', user.id).maybeSingle()
  if (staff) return { user, email, role: staff.role, name: staff.name || email }

  const { data: member } = await autoDb.from('partner_members')
    .select('partner_id, partners(id, name, scope, visibility, contact_email)').eq('user_id', user.id).maybeSingle()
  if (member?.partners) return { user, email, role: 'partner', name: member.partners.name, partner: member.partners }

  return null
}

export const isStaff = (a) => ['owner', 'admin', 'viewer'].includes(a?.role)
export const canEdit = (a) => ['owner', 'admin'].includes(a?.role)

// Wraps an API route: checks the role, and turns errors into clean JSON without leaking details.
// read: 'staff' (Q-KON Bytes team only) or 'any' (team and partners). Anything but GET needs an owner or admin.
export function route(handlers, { read = 'staff' } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const fn = handlers[req.method]
    if (!fn) return res.status(405).json({ error: 'Method not allowed.' })
    try {
      if (!process.env.AUTO_SUPABASE_URL || !process.env.AUTO_SUPABASE_SECRET_KEY) {
        throw new HttpError(503, 'Bitsy Auto is not connected yet (AUTO_SUPABASE_URL / AUTO_SUPABASE_SECRET_KEY missing).')
      }
      const access = await getAccess(req)
      if (!access) throw new HttpError(403, 'Your account does not have access to Bitsy Auto.')
      if (read === 'staff' && !isStaff(access)) throw new HttpError(403, 'Only the Q-KON Bytes team can see this.')
      if (req.method !== 'GET' && !canEdit(access)) throw new HttpError(403, 'Only owners and admins can make changes.')
      const out = await fn(req, access)
      return res.status(200).json(out ?? { ok: true })
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message })
      console.error('auto api error:', e?.message || e)
      return res.status(500).json({ error: 'Something went wrong. Please try again.' })
    }
  }
}

// Throws on a Supabase error, returns data otherwise.
export function must({ data, error }, message = 'Something went wrong. Please try again.') {
  if (error) {
    console.error('db error:', error.message)
    if (error.code === '23514' || /Brand limit/.test(error.message)) throw new HttpError(400, error.message)
    throw new HttpError(500, message)
  }
  return data
}

// ---------------------------------------------------------------- dates (South African time)

export function sastToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date())
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}
export function dayFraction() { // share of the SAST day that has passed
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
  const h = +parts.find((p) => p.type === 'hour').value, m = +parts.find((p) => p.type === 'minute').value
  return Math.min(1, Math.max(0.04, (h * 60 + m) / 1440))
}
export const weekday = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay()
export const daysInMonth = (iso) => { const [y, m] = iso.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() }

// Average calls per weekday over the last 28 full days (0 = Sunday).
export async function weekdayAverages(customers = null) {
  const today = sastToday()
  const rows = must(await autoDb.rpc('dash_series', { p_from: addDays(today, -28), p_to: addDays(today, -1), p_customers: customers }))
  const sum = Array(7).fill(0), n = Array(7).fill(0)
  for (const r of rows) { const w = weekday(r.day); sum[w] += Number(r.calls); n[w]++ }
  return sum.map((s, i) => (n[i] ? s / n[i] : 0))
}

// Expected calls for each day from `from` to `to` (inclusive) using weekday averages.
export function expectedCalls(wd, from, to) {
  let t = 0
  for (let d = from; d <= to; d = addDays(d, 1)) t += wd[weekday(d)]
  return t
}

export async function audit(access, action, entity, entityId, before, after) {
  await autoDb.from('audit_log').insert({
    actor_user_id: access.user.id, actor_email: access.email, action, entity, entity_id: String(entityId ?? ''),
    before: before ?? null, after: after ?? null,
  })
}

export function body(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try { return JSON.parse(req.body || '{}') } catch { throw new HttpError(400, 'Invalid request.') }
}

export const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''))

// Billing cycle containing `iso` for a customer whose cycle starts on day `anchor` (same rule as the database).
export function cycleBounds(anchor, iso) {
  const [y, m, d] = iso.split('-').map(Number)
  const dim = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate() // mm is 1-12
  const fmt = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
  let sy = y, sm = m, sd = Math.min(anchor, dim(y, m))
  if (sd > d) { sm -= 1; if (sm < 1) { sm = 12; sy -= 1 } sd = Math.min(anchor, dim(sy, sm)) }
  let ny = sy, nm = sm + 1; if (nm > 12) { nm = 1; ny += 1 }
  const next = fmt(ny, nm, Math.min(anchor, dim(ny, nm)))
  return { start: fmt(sy, sm, sd), end: addDays(next, -1) }
}

export async function plansAndPartners() {
  const [plans, partners] = await Promise.all([
    autoDb.from('plans').select('id,name,api_calls,max_brands,monthly_fee,per_call,oob_surcharge,brand_block_size,brand_block_markup,vin_rate,sort_order').eq('active', true).order('sort_order'),
    autoDb.from('partners').select('id,name').order('name'),
  ])
  return { plans: must(plans), partners: must(partners) }
}

// Recent failed or refused calls (raw calls are kept 30 days).
export async function recentErrors({ customers = null, endpoint = null, limit = 200 } = {}) {
  let q = autoDb.from('usage_events')
    .select('id,occurred_at,customer_id,endpoint,kind,outcome,status_code,error_message,request_id')
    .gte('occurred_at', new Date(Date.now() - 30 * 864e5).toISOString())
    .or('status_code.gte.400,outcome.in.(blocked,denied_brand,error)')
    .order('occurred_at', { ascending: false }).limit(limit)
  if (customers) q = q.in('customer_id', customers)
  if (endpoint) q = q.eq('endpoint', endpoint)
  return must(await q)
}
