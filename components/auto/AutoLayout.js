import Link from 'next/link'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { supabase } from '../../lib/supabaseClient'
import { useAutoAccess } from '../../lib/auto/client'

const I = {
  dash: <path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z" />,
  cust: <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-4-5.6" /></>,
  ana: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  part: <><path d="M8 12l3 3 5-6" /><rect x="3" y="3" width="18" height="18" rx="4" /></>,
  set: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>,
  out: <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />,
  ext: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
}
const Icon = ({ d }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>

// The other Bitsy products run in their own Vercel projects; their tabs show them inside the dashboard.
export const SALES_URL = (process.env.NEXT_PUBLIC_SALES_APP_URL || 'https://bitsy-sales.com').trim()
export const BRIDGE_URL = (process.env.NEXT_PUBLIC_BRIDGE_APP_URL || 'https://bridge.bitsy-dashboard.com').trim()

const STAFF_NAV = [
  ['/auto', 'Dashboard', I.dash], ['/auto/customers', 'Customers', I.cust], ['/auto/analytics', 'Analytics', I.ana],
  ['/auto/partner', 'Partner dashboard', I.part], ['/auto/settings', 'Settings', I.set],
]

export default function AutoLayout({ title, staffOnly = true, product = 'auto', children }) {
  const router = useRouter()
  const { me, loading, denied } = useAutoAccess({ staffOnly })
  const signOut = async () => { await supabase.auth.signOut(); router.replace('/login') }

  if (loading) return <div className="ba ba-center"><div className="ba-spin" /></div>
  if (denied) return (
    <div className="ba ba-center"><div className="ba-card" style={{ maxWidth: 440 }}>
      <h2>{/not connected yet/.test(denied) ? 'Bitsy Auto is not set up yet' : 'No access to Bitsy Auto'}</h2><p className="ba-note">{denied}</p>
      {/not connected yet/.test(denied)
        ? <p className="ba-note">Add the missing settings in Vercel → Settings → Environment Variables, then redeploy.</p>
        : <p className="ba-note">Ask a Q-KON Bytes owner to add you in Bitsy Auto → Settings.</p>}
      <div className="ba-row"><button className="ba-btn" onClick={signOut}>Sign out</button></div>
    </div></div>
  )

  const nav = me.role === 'partner' ? [['/auto/partner', 'Dashboard', I.dash]] : product === 'sales' ? [['/sales', 'Billing and payments', I.dash], [SALES_URL, 'Open Sales in new tab', I.ext]]
    : product === 'bridge' ? [['/bridge', 'Bitsy Bridge', I.dash], [BRIDGE_URL, 'Open Bridge in new tab', I.ext]] : STAFF_NAV
  const active = (href) => href === '/auto' || href === '/sales' ? router.pathname === href : router.pathname.startsWith(href)
  return (
    <div className="ba ba-app">
      <Head><title>{`${title || 'Bitsy Auto'} · Bitsy Dashboard`}</title></Head>
      <aside className="ba-side">
        <div className="ba-logo"><svg width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="8" fill="#0055FF" /><path d="M7 19a7 7 0 0 1 14 0" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" /><path d="M14 19l4-5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg><span>Bitsy Dashboard</span></div>
        {me.role !== 'partner' && (
          <div className="ba-prod" role="group" aria-label="Bitsy product">
            <Link href="/auto" aria-current={product === 'auto' ? 'true' : undefined}>Auto</Link>
            <Link href="/sales" aria-current={product === 'sales' ? 'true' : undefined}>Sales</Link>
            <Link href="/bridge" aria-current={product === 'bridge' ? 'true' : undefined}>Bridge</Link>
          </div>
        )}
        <nav className="ba-nav">
          {nav.map(([href, label, icon]) => (
            href.startsWith('http')
              ? <a key={href} href={href} target="_blank" rel="noopener noreferrer"><Icon d={icon} /><span>{label}</span></a>
              : <Link key={href} href={href} aria-current={active(href) ? 'page' : undefined}><Icon d={icon} /><span>{label}</span></Link>
          ))}
          <a href="#" onClick={(e) => { e.preventDefault(); signOut() }}><Icon d={I.out} /><span>Sign out</span></a>
        </nav>
        <div className="ba-who"><b>{me.role === 'partner' ? me.partner?.name : me.name}</b><span>{me.role === 'partner' ? 'Partner · Bitsy Auto' : `${me.email} · ${me.role}`}</span></div>
      </aside>
      <main className={product === 'auto' ? 'ba-main' : 'ba-main ba-full'}>{typeof children === 'function' ? children(me) : children}</main>
    </div>
  )
}
