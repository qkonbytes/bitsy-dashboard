import { useEffect, useRef, useState } from 'react'
import { Chart, registerables } from 'chart.js'
import Layout from '../../components/Layout'
import StatCard, { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'
import { supabase } from '../../lib/supabaseClient'

Chart.register(...registerables)

export default function Shopify() {
  const { client, loading, signOut } = useAuth()
  const [data, setData] = useState(null)
  const [dataLoading, setDataLoading] = useState(true)
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(true)
  const barRef = useRef(null)
  const barChart = useRef(null)

  useEffect(() => {
    if (!client) return
    fetchShopifyData()
  }, [client])

  useEffect(() => {
    if (!data?.dailyRevenue?.length || !barRef.current) return
    if (barChart.current) barChart.current.destroy()
    barChart.current = new Chart(barRef.current, {
      type: 'bar',
      data: {
        labels: data.dailyRevenue.map(d => d.date.substring(5)), // MM-DD
        datasets: [{ data: data.dailyRevenue.map(d => d.revenue), backgroundColor: '#c8f04a', borderRadius: 4 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { backgroundColor: '#18181f', borderColor: '#1e1e2a', borderWidth: 1, titleColor: '#f0f0f5', bodyColor: '#6b6b80', padding: 10, cornerRadius: 8 } },
        scales: { x: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } }, y: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } } },
      },
    })
    return () => barChart.current?.destroy()
  }, [data])

  const fetchShopifyData = async () => {
    setDataLoading(true)
    setError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/shopify-data', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (res.status === 404) { setConnected(false); setDataLoading(false); return }
      if (!res.ok) throw new Error('Failed to fetch Shopify data')
      const json = await res.json()
      setData(json)
    } catch (err) {
      setError(err.message)
    } finally {
      setDataLoading(false)
    }
  }

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  // Not connected state
  if (!connected) {
    return (
      <Layout client={client} signOut={signOut}>
        <div className="coming-soon">
          <div className="coming-soon-icon">🛍️</div>
          <h2>Shopify Not Connected</h2>
          <p>Your Shopify store hasn&apos;t been connected yet. Contact your account manager to get this set up.</p>
        </div>
      </Layout>
    )
  }

  const kpis = data ? [
    { label: 'Total Revenue',   value: data.kpis.totalRevenue, format: 'currency', change: 12.4, changeDirection: 'up' },
    { label: 'Orders',          value: data.kpis.totalOrders,  format: 'number',   change: 9.1,  changeDirection: 'up' },
    { label: 'Avg Order Value', value: data.kpis.aov,          format: 'currency', change: 3.0,  changeDirection: 'up' },
  ] : []

  const maxOrders = data ? Math.max(...(data.trafficSources || []).map(t => t.orders)) : 1

  return (
    <Layout client={client} signOut={signOut}>
      {error && <div className="alert alert-error" style={{ marginBottom: 24 }}>{error}</div>}

      {dataLoading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 80 }}><div className="spinner" /></div>
      ) : (
        <>
          <div className="kpi-grid">
            {kpis.map(k => <StatCard key={k.label} {...k} />)}
          </div>

          <div className="chart-row chart-row-1">
            <div className="chart-card">
              <div className="card-title">Daily Revenue — {data?.period}</div>
              <div className="chart-wrap" style={{ height: 200 }}><canvas ref={barRef} /></div>
            </div>
          </div>

          <div className="chart-row chart-row-2">
            <div className="chart-card">
              <div className="card-title">Top Products</div>
              <table className="data-table">
                <thead><tr><th>#</th><th>Product</th><th>Units Sold</th><th>Revenue</th><th>AOV</th></tr></thead>
                <tbody>
                  {(data?.topProducts || []).map(p => (
                    <tr key={p.name}>
                      <td><span className={`rank-badge${p.rank <= 3 ? ' top' : ''}`}>{p.rank}</span></td>
                      <td><div style={{ fontWeight: 500 }}>{p.name}</div><div style={{ color: 'var(--text-muted)', fontSize: 11 }}>{p.sku}</div></td>
                      <td>{p.orders.toLocaleString()}</td>
                      <td>{fmt(p.revenue, 'currency')}</td>
                      <td>{fmt(p.aov, 'currency')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="chart-card">
              <div className="card-title">Traffic Sources</div>
              {(data?.trafficSources || []).map(t => (
                <div key={t.source} style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: 12 }}>{t.source}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t.orders} orders</span>
                  </div>
                  <div className="progress-bar">
                    <div className="progress-fill" style={{ width: `${(t.orders / maxOrders * 100).toFixed(1)}%` }} />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{t.percentage}% of orders</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </Layout>
  )
}
