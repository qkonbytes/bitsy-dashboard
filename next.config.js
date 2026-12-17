/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The sign-in key may be stored in Vercel as SB_PUBLIC_SUPABASE_ANON_KEY (Vercel refuses some
  // NEXT_PUBLIC_ names that end in _KEY). It is a public key, so it is passed to the browser here.
  env: {
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SB_PUBLIC_SUPABASE_ANON_KEY || '',
  },
}

module.exports = nextConfig
