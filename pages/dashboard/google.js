import { useEffect, useRef } from 'react'
import { Chart, registerables } from 'chart.js'
import Layout from '../../components/Layout'
import StatCard, { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'

Chart.register(...registerables)

const mock = {
  kpis: [
    { label: 'Spend',       value: 9840,   format: 'currency',   change: 5.1,  changeDirection: 'up'   },
    { label: 'ROAS',        value: 5.32,   format: 'multiplier', change: 8.4,  changeDirection: 'up'   },
    { label: 'Impressions', value: 842100, format: 'number',     change: 11.2, changeDirection: 'up'   },
    { label: 'Clicks',      value: 18420,  format: 'number',     change: 9.8,  changeDirection: 'up'   },
    { label: 'CTR',         value: 2.19,   format: 'percentage', change: 0.3,  changeDirection: 'up'   },
    { label: 'Conversions', value: 621,    format: 'number',     change: 14.2, changeDirection: 'up'   },
    { label: 'CPA',         value: 15.85,  format: 'currency',   change: 3.2,  changeDirection: 'down' },
  ],
  chart: {
    labels:  ['1 May','5 May','9 May','13 May','17 May','21 May','25 May','31 May'],
    spend:   [280, 310, 295, 340, 325, 360, 345, 410],
    revenue: [1480, 1620, 1540, 1890, 1760, 1980, 1850, 2180],
  },
  campaigns: [
    { name:'Brand Search',          status:'active', spend:1840,  impressions:124000, clicks:6210, ctr:5.01, conversions:198, cpa:9.29,  roas:8.42 },
    { name:'Shopping - All Products',status:'active', spend:3420,  impressions:412000, clicks:7840, ctr:1.90, conversions:241, cpa:14.19, roas:5.81 },
    { name:'Performance Max',       status:'active', spend:2880,  impressions:218000, clicks:3240, ctr:1.49, conversions:142, cpa:20.28, roas:4.12 },
    { name:'Competitor Conquesting',status:'active', spend:1700,  impressions:88100,  clicks:1130, ctr:1.28, conversions:40,  cpa:42.50, roas:2.94 },
  ],
}

export default function Google() {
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
          <thead><tr><th>Campaign</th><th>Status</th><th>Spend</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Conversions</th><th>CPA</th><th>ROAS</th></tr></thead>
          <tbody>
            {mock.campaigns.map(c => (
              <tr key={c.name}>
                <td style={{ fontWeight: 500 }}>{c.name}</td>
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
