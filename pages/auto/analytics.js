import { useState } from 'react'
import AutoLayout from '../../components/auto/AutoLayout'
import { Kpis, Bars, CallsChart, Code, Loading, ErrorBox } from '../../components/auto/ui'
import { useAutoData, fmt, kf, pc, day, dayShort, monthLabel, when, errorText } from '../../lib/auto/client'

const RANGES = [['7d', '7 days'], ['30d', '30 days'], ['mtd', 'This month'], ['90d', '90 days'], ['12m', '12 months']]
const ENDPOINTS = [['/ymm/makes', 'Makes'], ['/ymm/models', 'Models'], ['/ymm/years', 'Years'], ['/ymm/engines', 'Engines'], ['/articles', 'Fitment articles'], ['/vin', 'VIN search']]

function Analytics() {
  const [range, setRange] = useState('30d'), [customer, setCustomer] = useState(''), [endpoint, setEndpoint] = useState('')
  const [code, setCode] = useState(''), [q, setQ] = useState(''), [lim, setLim] = useState(25)
  const qs = new URLSearchParams({ range, ...(customer && { customer }), ...(endpoint && { endpoint }) }).toString()
  const { data: d, error, loading, reload } = useAutoData(`/api/auto/analytics?${qs}`)
  if (loading && !d) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />

  const label = range === 'mtd' ? 'this month' : `in the last ${RANGES.find((r) => r[0] === range)[1]}`
  const change = d.previous ? d.total / d.previous - 1 : null
  const log = d.errorLog.filter((e) => (!code || (code === '4' ? e.status_code >= 400 && e.status_code < 500 && e.status_code !== 429 : code === '5' ? e.status_code >= 500 : e.status_code === Number(code)))
    && (!q || `${errorText(e)} ${e.customer} ${e.request_id || ''} ${e.endpoint} ${e.status_code}`.toLowerCase().includes(q.toLowerCase())))

  return (
    <>
      <div className="ba-top"><div>
        <h1>{kf(d.total)} calls {label}</h1>
        <p>{change === null ? 'No earlier period to compare.' : `${change >= 0 ? 'Up' : 'Down'} ${pc(Math.abs(change))} on the ${d.days} days before.`}</p>
      </div></div>
      <div className="ba-filters">
        <div className="ba-seg" role="group" aria-label="Date range">{RANGES.map(([k, l]) => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}</div>
        <select value={customer} onChange={(e) => setCustomer(e.target.value)} aria-label="Customer"><option value="">All customers</option>{d.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={endpoint} onChange={(e) => setEndpoint(e.target.value)} aria-label="Endpoint"><option value="">All endpoints</option>{ENDPOINTS.map(([k, l]) => <option key={k} value={k}>{l} ({k})</option>)}</select>
      </div>
      <Kpis items={[
        ['Total calls', fmt(d.total), change === null ? '' : <span className={change >= 0 ? 'up' : 'dn'}>{change >= 0 ? '▲' : '▼'} {pc(Math.abs(change))} vs previous period</span>],
        ['Average per day', fmt(d.total / d.days)],
        ['VIN searches', fmt(d.vin)],
        ['Failed or refused', fmt(d.errors), d.total ? `${pc(d.errors / (d.total + d.errors), 2)} of requests` : ''],
        ['Customers calling', d.active, customer ? '' : `of ${d.customers.length}`],
      ]} />
      <div className="ba-card"><div className="ba-hd"><h2>API calls {d.monthly ? 'per month' : 'per day'}</h2></div>
        <CallsChart labels={d.points.map((p) => d.monthly ? monthLabel(p.label) : dayShort(p.label))} actual={d.points.map((p) => p.calls)} />
      </div>
      <div className="ba-grid2">
        <div className="ba-card"><h2>Top 20 brands</h2>
          {d.brands.length ? <Bars rows={d.brands.map((b) => [b.brand, b.calls])} total={d.total} numbered /> : <p className="ba-empty">Brand counts appear once the gateway records the brand of each lookup.</p>}
        </div>
        <div>
          <div className="ba-card"><h2>Calls by endpoint</h2><Bars rows={d.endpoints.map((e) => [e.endpoint, e.calls])} total={d.total} /></div>
          {!customer && <div className="ba-card"><h2>Top 10 customers</h2><Bars rows={d.topCustomers.map((c) => [c.name, c.calls])} total={d.total} numbered /></div>}
        </div>
      </div>
      <div className="ba-card" id="errors">
        <div className="ba-hd"><h2>Error logs</h2><span className="ba-note">{log.length} events{d.days > 30 ? ' · error details are kept for 30 days' : ''}</span></div>
        <div className="ba-filters">
          <div className="ba-seg">{[['', 'All'], ['4', '4xx'], ['429', '429'], ['5', '5xx']].map(([k, l]) => <button key={k} aria-pressed={code === k} onClick={() => { setCode(k); setLim(25) }}>{l}</button>)}</div>
          <input type="search" placeholder="Search message, customer or request ID" value={q} onChange={(e) => { setQ(e.target.value); setLim(25) }} aria-label="Search error logs" />
        </div>
        <div className="ba-scroll"><table className="stack"><thead><tr><th>Time</th><th>Customer</th><th>Endpoint</th><th>Status</th><th>What happened</th><th>Request ID</th></tr></thead><tbody>
          {log.length === 0 && <tr><td colSpan={6} className="ba-empty">No errors match these filters.</td></tr>}
          {log.slice(0, lim).map((e) => <tr key={e.id}><td className="mono">{when(e.occurred_at)}</td><td>{e.customer}</td><td className="mono">{e.endpoint}</td><td><Code code={e.status_code} /></td><td>{errorText(e)}</td><td className="mono">{e.request_id || '—'}</td></tr>)}
        </tbody></table></div>
        {log.length > lim && <div className="ba-row" style={{ justifyContent: 'center' }}><button className="ba-btn sm" onClick={() => setLim(lim + 25)}>Show more ({log.length - lim} left)</button></div>}
        <p className="ba-note" style={{ marginTop: 8 }}>{day(d.from)} to {day(d.to)}. Figures refresh every 15 minutes.</p>
      </div>
    </>
  )
}

export default function AnalyticsPage() {
  return <AutoLayout title="Analytics"><Analytics /></AutoLayout>
}
