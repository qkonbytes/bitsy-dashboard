import { createClient } from '@supabase/supabase-js'
import { env, isHttpUrl } from './env'

// NEXT_PUBLIC_ values are fixed at build time. A missing or wrong value must not stop the build:
// the app then shows which setting to fix instead of failing to deploy.
const url = env(process.env.NEXT_PUBLIC_SUPABASE_URL)
const key = env(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)

export const loginConfigError = !isHttpUrl(url)
  ? 'NEXT_PUBLIC_SUPABASE_URL is missing or not a valid https address in Vercel.'
  : !key ? 'NEXT_PUBLIC_SUPABASE_ANON_KEY is missing in Vercel.' : null

export const supabase = createClient(isHttpUrl(url) ? url : 'https://not-configured.supabase.co', key || 'not-configured')
