import { createClient } from '@supabase/supabase-js'

// Only use this server-side (in /pages/api/) — never expose service role key to the browser
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)
