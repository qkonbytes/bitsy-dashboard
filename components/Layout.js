import Link from 'next/link'
import { useRouter } from 'next/router'

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'dieter@qkonbytes.com'

const navItems = [
  { href: '/dashboard/overview',  label: 'Overview',  icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg> },
  { href: '/dashboard/shopify',   label: 'Shopify',   icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg> },
  { href: '/dashboard/google',    label: 'Google',    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/><path d="M11 8v6M8 11h6"/></svg> },
  { href: '/dashboard/meta',      label: 'Meta',      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z"/></svg> },
  { href: '/dashboard/invoices',  label: 'Invoices',  icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg> },
  { href: '/dashboard/rev-share', label: 'Rev Share', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></svg> },
]

const adminNav = { href: '/dashboard/admin', label: 'Onboard Client', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg> }

const pageTitles = {
  '/dashboard/overview':  'Overview',
  '/dashboard/shopify':   'Shopify',
  '/dashboard/google':    'Google Ads',
  '/dashboard/meta':      'Meta Ads',
  '/dashboard/invoices':  'Invoices',
  '/dashboard/rev-share': 'Rev Share',
  '/dashboard/admin':     'Onboard Client',
}

export default function Layout({ children, client, signOut }) {
  const router = useRouter()
  const isAdmin = client?.email === ADMIN_EMAIL
  const title = pageTitles[router.pathname] || 'Dashboard'
  const period = 'May 2025'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">bitsy<span>.</span></div>
        <div className="nav-label">Menu</div>

        {navItems.map(item => (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-item${router.pathname === item.href ? ' active' : ''}`}
          >
            <span className="nav-icon">{item.icon}</span>
            {item.label}
          </Link>
        ))}

        {isAdmin && (
          <>
            <div className="nav-divider" />
            <Link
              href={adminNav.href}
              className={`nav-item${router.pathname === adminNav.href ? ' active' : ''}`}
            >
              <span className="nav-icon">{adminNav.icon}</span>
              {adminNav.label}
            </Link>
          </>
        )}

        <div className="sidebar-bottom">
          <div className="sidebar-client">
            <strong>{client?.company_name || client?.full_name || 'Client'}</strong>
            <span>{client?.email}</span>
          </div>
          <button className="logout-btn" onClick={signOut}>← Sign out</button>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <div className="topbar-title">{title}</div>
          <div className="topbar-period">
            <span className="period-dot" />
            <span>{period}</span>
          </div>
        </div>
        <div className="content">
          {children}
        </div>
      </div>
    </div>
  )
}
