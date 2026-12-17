import { useState } from 'react'
import { useRouter } from 'next/router'
import Layout from '../../components/Layout'
import { useAuth } from '../../lib/withAuth'
import { supabase } from '../../lib/supabaseClient'

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'dieter@qkonbytes.com'

const Field = ({ label, id, type = 'text', placeholder, hint, required, value, onChange, secret }) => {
  const [show, setShow] = useState(false)
  return (
    <div className="form-group">
      <label className="form-label">{label}{required && <span className="req"> *</span>}</label>
      <div className={secret ? 'ptoggle' : ''}>
        <input
          className="form-input"
          id={id}
          type={secret ? (show ? 'text' : 'password') : type}
          placeholder={placeholder}
          value={value}
          onChange={e => onChange(e.target.value)}
          autoComplete="off"
        />
        {secret && <span className="peye" onClick={() => setShow(!show)}>{show ? '🙈' : '👁'}</span>}
      </div>
      {hint && <div className="form-hint">{hint}</div>}
    </div>
  )
}

export default function Admin() {
  const { client, loading, signOut, isAdmin } = useAuth()
  const router = useRouter()

  const [form, setForm] = useState({
    fullName: '', company: '', email: '', password: '',
    zohoContact: '', zohoName: '',
    shopifyDomain: '', shopifyToken: '', shopifyVersion: '2024-01',
    googleCid: '', googleGa4: '', googleOauthId: '', googleOauthSecret: '', googleRefresh: '',
    metaAccount: '', metaToken: '', metaPixel: '', metaBusiness: '',
    notes: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState('')
  const [error, setError] = useState('')

  const set = field => val => setForm(f => ({ ...f, [field]: val }))

  // Redirect non-admins
  if (!loading && !isAdmin) { router.replace('/dashboard/overview'); return null }
  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  const handleSubmit = async () => {
    setError('')
    setSuccess('')

    const required = { 'Full Name': form.fullName, 'Company': form.company, 'Email': form.email, 'Password': form.password, 'ZOHO Contact ID': form.zohoContact, 'Shopify Domain': form.shopifyDomain, 'Shopify Token': form.shopifyToken }
    const missing = Object.entries(required).filter(([, v]) => !v.trim()).map(([k]) => k)
    if (missing.length) { setError(`Please fill in: ${missing.join(', ')}`); return }

    setSubmitting(true)

    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/onboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify(form),
    })

    const data = await res.json()
    setSubmitting(false)

    if (!res.ok) {
      setError(data.error || 'Something went wrong. Please try again.')
    } else {
      setSuccess(`✓ Client "${form.company}" has been onboarded successfully.`)
      setForm({ fullName: '', company: '', email: '', password: '', zohoContact: '', zohoName: '', shopifyDomain: '', shopifyToken: '', shopifyVersion: '2024-01', googleCid: '', googleGa4: '', googleOauthId: '', googleOauthSecret: '', googleRefresh: '', metaAccount: '', metaToken: '', metaPixel: '', metaBusiness: '', notes: '' })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  return (
    <Layout client={client} signOut={signOut}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800, letterSpacing: '-0.5px' }}>
          Onboard New Client <span className="admin-badge">Admin Only</span>
        </h1>
        <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 13 }}>
          Creates the Supabase Auth user and inserts all credential rows in one step.
        </p>
      </div>

      {success && <div className="alert alert-success">{success}</div>}
      {error   && <div className="alert alert-error">{error}</div>}

      {/* 1. Account */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">1 — Client Account</div>
        <div className="form-grid">
          <Field label="Full Name"            id="fullName"  required value={form.fullName}  onChange={set('fullName')}  placeholder="Jane Smith" />
          <Field label="Company / Store Name" id="company"   required value={form.company}   onChange={set('company')}   placeholder="Acme Store" />
          <Field label="Login Email"          id="email"     required value={form.email}    onChange={set('email')}     placeholder="jane@acmestore.com" type="email" />
          <Field label="Temporary Password"   id="password"  required value={form.password} onChange={set('password')}  placeholder="Min 8 characters" secret hint="Client resets this on first login." />
        </div>
      </div>

      {/* 2. ZOHO */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">2 — ZOHO Books</div>
        <div className="form-grid">
          <Field label="ZOHO Contact ID" id="zohoContact" required value={form.zohoContact} onChange={set('zohoContact')} placeholder="2894712000000078001" hint="Found in ZOHO Books → Contacts → record URL." />
          <Field label="Display Name in ZOHO" id="zohoName" value={form.zohoName} onChange={set('zohoName')} placeholder="Acme Store" />
        </div>
      </div>

      {/* 3. Shopify */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">3 — Shopify</div>
        <div className="form-grid form-grid-3">
          <Field label="Shop Domain"      id="shopifyDomain"  required value={form.shopifyDomain}  onChange={set('shopifyDomain')}  placeholder="acme-store.myshopify.com" />
          <Field label="Admin API Token"  id="shopifyToken"   required value={form.shopifyToken}   onChange={set('shopifyToken')}   placeholder="shpat_xxxxxxxxxxxx" secret />
          <Field label="API Version"      id="shopifyVersion"          value={form.shopifyVersion}  onChange={set('shopifyVersion')} placeholder="2024-01" />
        </div>
      </div>

      {/* 4. Google */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">4 — Google Ads</div>
        <div className="form-grid form-grid-3">
          <Field label="Google Ads Customer ID" id="googleCid"         value={form.googleCid}         onChange={set('googleCid')}         placeholder="123-456-7890" />
          <Field label="GA4 Property ID"        id="googleGa4"         value={form.googleGa4}         onChange={set('googleGa4')}         placeholder="properties/123456789" />
          <Field label="OAuth Client ID"        id="googleOauthId"     value={form.googleOauthId}     onChange={set('googleOauthId')}     placeholder="xxxxxxxx.apps.googleusercontent.com" />
          <Field label="OAuth Client Secret"    id="googleOauthSecret" value={form.googleOauthSecret} onChange={set('googleOauthSecret')} placeholder="GOCSPX-xxxxxxxxxx" secret />
          <Field label="Refresh Token"          id="googleRefresh"     value={form.googleRefresh}     onChange={set('googleRefresh')}     placeholder="1//xxxxxxxxxxxxxxxxxx" secret />
        </div>
      </div>

      {/* 5. Meta */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">5 — Meta Ads</div>
        <div className="form-grid form-grid-3">
          <Field label="Ad Account ID"       id="metaAccount"  value={form.metaAccount}  onChange={set('metaAccount')}  placeholder="act_9876543210" />
          <Field label="Access Token"        id="metaToken"    value={form.metaToken}    onChange={set('metaToken')}    placeholder="EAAxxxxxxxxxx" secret />
          <Field label="Pixel ID"            id="metaPixel"    value={form.metaPixel}    onChange={set('metaPixel')}    placeholder="1234567890123456" />
          <Field label="Business Manager ID" id="metaBusiness" value={form.metaBusiness} onChange={set('metaBusiness')} placeholder="9876543210" />
        </div>
      </div>

      {/* 6. Notes */}
      <div className="chart-card admin-section">
        <div className="admin-section-title">6 — Internal Notes</div>
        <div className="form-grid">
          <div className="form-group full">
            <label className="form-label">Notes</label>
            <textarea className="form-input" rows={3} placeholder="Onboarding notes, billing details, special instructions..." value={form.notes} onChange={e => set('notes')(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="submit-row">
        <button className="btn-primary" onClick={handleSubmit} disabled={submitting}>
          {submitting ? 'Creating...' : 'Create Client Account'}
        </button>
        <button className="btn-secondary" onClick={() => { setSuccess(''); setError('') }}>Clear Messages</button>
      </div>
    </Layout>
  )
}
