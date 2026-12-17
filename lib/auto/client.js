// Browser-side helpers for the Bitsy Auto pages.
import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../supabaseClient'

export async function authFetch(path, opts = {}) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw Object.assign(new Error('Please sign in.'), { status: 401 })
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}), Authorization: `Bearer ${session.access_token}` },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  })
  let data = null
  try { data = await res.json() } catch { /* empty */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || 'Something went wrong. Please try again.'), { status: res.status })
  return data
}

// Signed-in user's Bitsy Auto access: { me, loading, denied }
export function useAutoAccess({ staffOnly = false } = {}) {
  const router = useRouter()
  const [state, setState] = useState({ me: null, loading: true, denied: null })
  useEffect(() => {
    let live = true
    authFetch('/api/auto/me').then((me) => {
      if (!live) return
      if (staffOnly && me.role === 'partner') { router.replace('/auto/partner'); return }
      setState({ me, loading: false, denied: null })
    }).catch((e) => {
      if (!live) return
      if (e.status === 401) router.replace('/login?next=' + encodeURIComponent(router.asPath))
      else setState({ me: null, loading: false, denied: e.message })
    })
    return () => { live = false }
  }, [staffOnly])
  return state
}

// Loads JSON from an API route; reload() fetches again.
export function useAutoData(path) {
  const [s, set] = useState({ data: null, error: null, loading: true })
  const load = useCallback(() => {
    if (!path) return
    set((x) => ({ ...x, loading: true }))
    authFetch(path).then((data) => set({ data, error: null, loading: false })).catch((e) => set({ data: null, error: e.message, loading: false }))
  }, [path])
  useEffect(() => { load() }, [load])
  return { ...s, reload: load }
}

// Where to send someone after signing in: Bitsy Auto for team and partners, the client portal otherwise.
export async function homeFor() {
  try { await authFetch('/api/auto/me'); return '/auto' } catch { return '/dashboard/overview' }
}

// ---------------------------------------------------------------- formatting (South African style)
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-ZA')
export const kf = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toLocaleString('en-ZA', { maximumFractionDigits: 2 }) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toLocaleString('en-ZA', { maximumFractionDigits: 1 }) + 'k' : String(Math.round(n)) }
export const pc = (x, d = 1) => ((isFinite(x) ? x : 0) * 100).toLocaleString('en-ZA', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%'
export const rand = (n, d = 2) => 'R ' + (Number(n) || 0).toLocaleString('en-ZA', { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 2) })
export const rate = (n) => 'R ' + (Number(n) || 0).toLocaleString('en-ZA', { minimumFractionDigits: 4, maximumFractionDigits: 5 })
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const day = (iso) => { if (!iso) return '—'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${+d} ${MON[+m - 1]} ${y}` }
export const dayShort = (iso) => { const [, m, d] = String(iso).slice(0, 10).split('-'); return `${+d} ${MON[+m - 1]}` }
export const monthLabel = (ym) => { const [y, m] = ym.split('-'); return `${MON[+m - 1]} ${y}` }
export const when = (ts) => { const d = new Date(ts); return d.toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) }

// Plain-language reason for a failed or refused call
export function errorText(e) {
  if (e.outcome === 'denied_brand') return 'Brand not in package'
  if (e.outcome === 'blocked') return 'Allowance reached (blocked)'
  const m = { upstream_unavailable: 'TecDoc unavailable', not_found: 'No match found', bad_request: 'Invalid request', internal_error: 'Gateway error' }
  return m[e.error_message] || e.error_message || (e.status_code >= 500 ? 'Server error' : 'Request failed')
}

// Package price with extra brand blocks (flat 5% per block of 10), same as the database.
export function packagePrice(plan, blocks) {
  if (!plan) return null
  const m = 1 + Number(plan.brand_block_markup) * blocks
  const perCall = Number(plan.per_call) * m
  return {
    fee: Math.round(Number(plan.monthly_fee) * m * 100) / 100, perCall, oob: perCall + Number(plan.oob_surcharge),
    brands: plan.max_brands + plan.brand_block_size * blocks, calls: plan.api_calls,
  }
}
