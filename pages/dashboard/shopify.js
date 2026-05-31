import { useEffect, useRef } from 'react'
import { Chart, registerables } from 'chart.js'
import Layout from '../../components/Layout'
import StatCard, { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'

Chart.register(...registerables)

const mock = {
  kpis: [
    { label: 'Total Revenue',   value: 142850,  format: 'currency', change: 12.4, changeDirection: 'up' },
    { label: 'Orders',          value: 1284,    format: 'number',   change: 9.1,  changeDirection: 'up' },
    { label: 'Avg Order Value', value: 111.25,  format: 'currency', change: 3.0,  changeDirection: 'up' },
    { label: 'Sessions',        value: 38420,   format: 'number',   change: 6.5,  changeDirection: 'up' },
  ],
  dailyRevenue: {
    labels: ['1','3','5','7','9','11','13','15','17','19','21','23','25','27','29','31'].map(d => d + ' May'),
    data:   [3200,4100,3800,5200,4800,6100,5400,7200,6800,8100,7400,9200,8600,10400,9800,12750],
  },
  products: [
    { rank:1, name:'Classic White Tee',     sku:'CWT-001', orders:312, revenue:15288, aov:49  },
    { rank:2, name:'Premium Hoodie',        sku:'PHD-004', orders:241, revenue:28920, aov:120 },
    { rank:3, name:'Cargo Shorts',          sku:'CGS-012', orders:198, revenue:13860, aov:70  },
    { rank:4, name:'Logo Cap',              sku:'LCP-007', orders:187, revenue:7480,  aov:40  },
    { rank:5, name:'Relaxed Joggers',       sku:'RJG-009', orders:154, revenue:13860, aov:90  },
    { rank:6, name:'Graphic Tee Bundle',    sku:'GTB-003', orders:132, revenue:15840, aov:120 },
    { rank:7, name:'Crossbody Bag',         sku:'CBG-015', orders:98,  revenue:14210, aov:145 },
    { rank:8, name:'Crew Neck Sweatshirt',  sku:'CNS-006', orders:87,  revenue:9135,  aov:105 },
  ],
  traffic: [
    { source:'Paid Search',    sessions:12840, percentage:33.4, cvr:4.2 },
    { source:'Paid Social',    sessions:9820,  percentage:25.6, cvr:3.8 },
    { source:'Organic Search', sessions:7640,  percentage:19.9, cvr:5.1 },
    { source:'Direct',         sessions:4210,  percentage:11.0, cvr:6.2 },
    { source:'Email',          sessions:2480,  percentage:6.5,  cvr:7.4 },
    { source:'Referral',       sessions:1430,  percentage:3.7,  cvr:3.1 },
  ],
}

export default function Shopify() {
  const { client, loading, signOut } = useAuth()
  const barRef = useRef(null)
  const barChart = useRef(null)
  const maxSessions = Math.max(...mock.traffic.map(t => t.sessions))

  useEffect(() => {
    if (!barRef.current) return
    if (barChart.current) barChart.current.destroy()
    barChart.current = new Chart(barRef.current, {
      type: 'bar',
      data: { labels: mock.dailyRevenue.labels, datasets: [{ data: mock.dailyRevenue.data, backgroundColor: '#c8f04a', borderRadius: 4 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { backgroundColor: '#18181f', borderColor: '#1e1e2a', borderWidth: 1, titleColor: '#f0f0f5', bodyColor: '#6b6b80', padding: 10, cornerRadius: 8 } },
        scales: { x: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } }, y: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } } },
      },
    })
    return () => barChart.current?.destroy()
  }, [])

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  return (
    <Layout client={client} signOut={signOut}>
      <div className="kpi-grid">
        {mock.kpis.map(k => <StatCard key={k.label} {...k} />)}
      </div>

      <div className="chart-row chart-row-1">
        <div className="chart-card">
          <div className="card-title">Daily Revenue</div>
          <div className="chart-wrap" style={{ height: 200 }}><canvas ref={barRef} /></div>
        </div>
      </div>

      <div className="chart-row chart-row-2">
        <div className="chart-card">
          <div className="card-title">Top Products</div>
          <table className="data-table">
            <thead><tr><th>#</th><th>Product</th><th>Orders</th><th>Revenue</th><th>AOV</th></tr></thead>
            <tbody>
              {mock.products.map(p => (
                <tr key={p.sku}>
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
          {mock.traffic.map(t => (
            <div key={t.source} style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <span style={{ fontSize: 12 }}>{t.source}</span>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t.sessions.toLocaleString()} sessions</span>
              </div>
              <div className="progress-bar"><div className="progress-fill" style={{ width: `${(t.sessions / maxSessions * 100).toFixed(1)}%` }} /></div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>CVR {t.cvr}%</div>
            </div>
          ))}
        </div>
      </div>
    </Layout>
  )
}
