import { createClient } from '@supabase/supabase-js'
import { env, isHttpUrl } from './env'

// Server only (pages/api). Used to invite team members and partner logins. Created on first use.
let client
export function getSupabaseAdmin() {
  const url = env(process.env.NEXT_PUBLIC_SUPABASE_URL), key = env(process.env.DASHBOARD_SUPABASE_SERVICE_ROLE_KEY)
  if (!isHttpUrl(url) || !key) return null
  if (!client) client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}
