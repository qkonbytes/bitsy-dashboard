import { useEffect, useRef, useState } from 'react'
import { Chart, registerables } from 'chart.js'
import Layout from '../../components/Layout'
import StatCard, { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'
import { supabase } from '../../lib/supabaseClient'

Chart.register(...registerables)

export default function Overview() {
  const { client, loading, signOut } = useAuth()
  const [shopifyData, setShopifyData] = useState(null)
  const [dataLoading, setDataLoading] = useState(true)
  const lineRef  = useRef(null)
  const donutRef = useRef(null)
  const lineChart  = useRef(null)
  const donutChart = useRef(null)

  useEffect(() => {
    if (!client) return
    fetchData()
  }, [client])

  const fetchData = async () => {
    setDataLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/shopify-data', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (res.ok) setShopifyData(await res.json())
    } catch (err) {
      console.error('Overview data error:', err)
    } finally {
      setDataLoading(false)
    }
  }

  useEffect(() => {
    if (!lineRef.current || !donutRef.current) return

    const tooltip = { backgroundColor: '#18181f', borderColor: '#1e1e2a', borderWidth: 1, titleColor: '#f0f0f5', bodyColor: '#6b6b80', padding: 10, cornerRadius: 8 }
    const scales  = { x: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } }, y: { grid: { color: '#1e1e2a' }, ticks: { color: '#6b6b80', font: { size: 11 } } } }

    const labels   = shopifyData?.dailyRevenue?.map(d => d.date.substring(5)) || ['Nov','Dec','Jan','Feb','Mar','Apr','May']
    const revenues = shopifyData?.dailyRevenue?.map(d => d.revenue)            || [52000,89000,61000,74000,88000,112000,142850]

    if (lineChart.current) lineChart.current.destroy()
    lineChart.current = new Chart(lineRef.current, {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: 'Shopify', data: revenues, borderColor: '#c8f04a', backgroundColor: 'rgba(200,240,74,0.08)', tension: 0.4, borderWidth: 2, pointRadius: 3 },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip }, scales },
    })

    const channels = shopifyData?.trafficSources || [
      { source: 'Shopify Organic', revenue: 68000 },
      { source: 'Google Ads',      revenue: 52300 },
      { source: 'Meta Ads',        revenue: 41200 },
      { source: 'Email',           revenue: 12400 },
    ]

    if (donutChart.current) donutChart.current.destroy()
    donutChart.current = new Chart(donutRef.current, {
      type: 'doughnut',
      data: {
        labels: channels.map(c => c.source),
        datasets: [{ data: channels.map(c => c.revenue || c.orders), backgroundColor: ['#c8f04a','#4d9fff','#ff6b9d','#a78bfa'], borderWidth: 0 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '68%',
        plugins: { legend: { position: 'bottom', labels: { color: '#6b6b80', font: { size: 11 }, boxWidth: 10, padding: 14 } }, tooltip },
      },
    })

    return () => { lineChart.current?.destroy(); donutChart.current?.destroy() }
  }, [shopifyData])

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  const kpis = [
    { label: 'Total Revenue',  value: shopifyData?.kpis?.totalRevenue ?? 142850, format: 'currency',   change: 12.4, changeDirection: 'up' },
    { label: 'Ad Spend',       value: 18420,                                      format: 'currency',   change: 4.2,  changeDirection: 'up' },
    { label: 'Blended ROAS',   value: 7.76,                                       format: 'multiplier', change: 7.9,  changeDirection: 'up' },
    { label: 'Orders',         value: shopifyData?.kpis?.totalOrders ?? 1284,     format: 'number',     change: 9.1,  changeDirection: 'up' },
  ]

  return (
    <Layout client={client} signOut={signOut}>
      {dataLoading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 80 }}><div className="spinner" /></div>
      ) : (
        <>
          <div className="kpi-grid">
            {kpis.map(k => <StatCard key={k.label} {...k} />)}
          </div>
          <div className="chart-row chart-row-2">
            <div className="chart-card">
              <div className="card-title">Revenue Over Time</div>
              <div className="legend">
                {[['#c8f04a','Shopify'],['#4d9fff','Google'],['#ff6b9d','Meta']].map(([c,l]) => (
                  <div key={l} className="legend-item"><div className="legend-dot" style={{ background: c }} />{l}</div>
                ))}
              </div>
              <div className="chart-wrap" style={{ height: 220 }}><canvas ref={lineRef} /></div>
            </div>
            <div className="chart-card">
              <div className="card-title">Channel Breakdown</div>
              <div className="chart-wrap" style={{ height: 260 }}><canvas ref={donutRef} /></div>
            </div>
          </div>
        </>
      )}
    </Layout>
  )
}
