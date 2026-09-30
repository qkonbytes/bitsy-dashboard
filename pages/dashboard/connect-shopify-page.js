import { useState } from 'react'
import Layout from '../../components/Layout'
import { useAuth } from '../../lib/withAuth'

export default function ConnectShopify() {
  const { client, loading, signOut, isAdmin } = useAuth()
  const [shop, setShop] = useState('')
  const [installUrl, setInstallUrl] = useState('')

  const generateInstallLink = () => {
    if (!shop) return
    const domain = shop.includes('.myshopify.com') ? shop : `${shop}.myshopify.com`
    const url = `/api/shopify-install?shop=${domain}`
    setInstallUrl(`${window.location.origin}${url}`)
  }

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>
  if (!isAdmin) return null

  return (
    <Layout client={client} signOut={signOut}>
      <div style={{ maxWidth: 600 }}>
        <h1 style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800, marginBottom: 8 }}>
          Connect Shopify Store
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 32 }}>
          Generate an install link to send to a client. When they open it, they&apos;ll be redirected to Shopify to approve the connection. The token is saved to Supabase automatically.
        </p>

        <div className="chart-card">
          <div className="admin-section-title">Generate Install Link</div>
          <div className="form-group" style={{ marginBottom: 16 }}>
            <label className="form-label">Shopify Store Domain</label>
            <input
              className="form-input"
              type="text"
              placeholder="acme-store.myshopify.com"
              value={shop}
              onChange={e => setShop(e.target.value)}
            />
            <div className="form-hint">Enter the full .myshopify.com domain or just the store name.</div>
          </div>
          <button className="btn-primary" onClick={generateInstallLink}>Generate Link</button>

          {installUrl && (
            <div style={{ marginTop: 24 }}>
              <div className="admin-section-title">Install Link</div>
              <div style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 16px', fontSize: 13, wordBreak: 'break-all', marginBottom: 12 }}>
                {installUrl}
              </div>
              <button
                className="btn-secondary"
                onClick={() => { navigator.clipboard.writeText(installUrl) }}
              >
                Copy Link
              </button>
              <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 12 }}>
                Send this link to the client. They click it, approve the Shopify permissions, and the connection is set up automatically.
              </p>
            </div>
          )}
        </div>

        <div className="chart-card" style={{ marginTop: 16 }}>
          <div className="admin-section-title">How It Works</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.8 }}>
            <div style={{ marginBottom: 8 }}>1. Generate the install link above</div>
            <div style={{ marginBottom: 8 }}>2. Send the link to the client</div>
            <div style={{ marginBottom: 8 }}>3. Client clicks the link → redirected to Shopify</div>
            <div style={{ marginBottom: 8 }}>4. Client approves the permissions</div>
            <div style={{ marginBottom: 8 }}>5. Shopify sends the token to Bitsy automatically</div>
            <div>6. Token saved to Supabase — Shopify page goes live for that client</div>
          </div>
        </div>
      </div>
    </Layout>
  )
}
