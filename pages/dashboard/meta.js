import { useEffect, useRef } from 'react'
import { Chart, registerables } from 'chart.js'
import Layout from '../../components/Layout'
import StatCard, { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'

Chart.register(...registerables)

const mock = {
  kpis: [
    { label: 'Spend',       value: 8580,    format: 'currency',   change: 3.2,  changeDirection: 'up'   },
    { label: 'ROAS',        value: 4.80,    format: 'multiplier', change: 6.1,  changeDirection: 'up'   },
    { label: 'Impressions', value: 1240000, format: 'number',     change: 14.8, changeDirection: 'up'   },
    { label: 'Clicks',      value: 22140,   format: 'number',     change: 8.3,  changeDirection: 'up'   },
    { label: 'CTR',         value: 1.79,    format: 'percentage', change: 0.1,  changeDirection: 'down' },
    { label: 'Conversions', value: 584,     format: 'number',     change: 10.4, changeDirection: 'up'   },
    { label: 'CPA',         value: 14.69,   format: 'currency',   change: 2.8,  changeDirection: 'down' },
  ],
  chart: {
    labels:  ['1 May','5 May','9 May','13 May','17 May','21 May','25 May','31 May'],
    spend:   [240, 275, 260, 310, 295, 330, 315, 390],
    revenue: [1140, 1280, 1220, 1560, 1420, 1680, 1540, 1960],
  },
  campaigns: [
    { name:'Prospecting — Broad',          objective:'Conversions',    status:'active', spend:2840, impressions:520000, clicks:9120, ctr:1.75, conversions:198, cpa:14.34, roas:5.12 },
    { name:'Retargeting — Website Visitors',objective:'Conversions',   status:'active', spend:1920, impressions:184000, clicks:6840, ctr:3.72, conversions:241, cpa:7.97,  roas:7.84 },
    { name:'Lookalike — Purchasers 1%',    objective:'Conversions',    status:'active', spend:2100, impressions:312000, clicks:4280, ctr:1.37, conversions:104, cpa:20.19, roas:4.21 },
    { name:'Catalogue — Dynamic Retarget', objective:'Catalogue Sales',status:'active', spend:1720, impressions:224000, clicks:1900, ctr:0.85, conversions:41,  cpa:41.95, roas:3.18 },
  ],
}

export default function Meta() {
  const { client, loading, signOut } = useAuth()
  const chartRef = useRef(null)
  const chartInst = useRef(null)

  useEffect(() => {
    if (!chartRef.current) return
    if (chartInst.current) chartInst.current.destroy()
    chartInst.current = new Chart(chartRef.current, {
      type: 'line',
      data: {
        labels: mock.chart.labels,
        datasets: [
          { label: 'Spend',   data: mock.chart.spend,   borderColor: '#ff6b9d', backgroundColor: 'rgba(255,107,157,0.06)', tension: 0.4, borderWidth: 2, pointRadius: 3 },
          { label: 'Revenue', data: mock.chart.revenue, borderColor: '#c8f04a', backgroundColor: 'rgba(200,240,74,0.06)',   tension: 0.4, borderWidth: 2, pointRadius: 3 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: true, labels: { color: '#6b6b80', font: { size: 11 }, boxWidth: 10 } }, tooltip: { backgroundColor: '#18181f', borderColor: '#1e1e2a', borderWidth: 1, titleColor: '#f0f0f5', bodyColor: '#6b6b80', padding: 10, cornerRadius: 8 } },
        scales: { x: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } }, y: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } } },
      },
    })
    return () => chartInst.current?.destroy()
  }, [])

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  return (
    <Layout client={client} signOut={signOut}>
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        {mock.kpis.map(k => <StatCard key={k.label} {...k} />)}
      </div>

      <div className="chart-row chart-row-1">
        <div className="chart-card">
          <div className="card-title">Spend vs Revenue</div>
          <div className="chart-wrap" style={{ height: 200 }}><canvas ref={chartRef} /></div>
        </div>
      </div>

      <div className="chart-card" style={{ marginBottom: 28 }}>
        <div className="card-title">Campaigns</div>
        <table className="data-table">
          <thead><tr><th>Campaign</th><th>Objective</th><th>Status</th><th>Spend</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Conversions</th><th>CPA</th><th>ROAS</th></tr></thead>
          <tbody>
            {mock.campaigns.map(c => (
              <tr key={c.name}>
                <td style={{ fontWeight: 500 }}>{c.name}</td>
                <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>{c.objective}</td>
                <td><span className={`badge badge-${c.status}`}>{c.status}</span></td>
                <td>{fmt(c.spend, 'currency')}</td>
                <td>{c.impressions.toLocaleString()}</td>
                <td>{c.clicks.toLocaleString()}</td>
                <td>{c.ctr}%</td>
                <td>{c.conversions}</td>
                <td>{fmt(c.cpa, 'currency')}</td>
                <td>{c.roas}x</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  )
}
