import Link from 'next/link'
import { useRouter } from 'next/router'
import AutoLayout from '../../components/auto/AutoLayout'
import { Kpis, Bars, CallsChart, Legend, Meter, Loading, ErrorBox, Code } from '../../components/auto/ui'
import { useAutoData, fmt, kf, pc, MONTHS, dayShort, when, errorText } from '../../lib/auto/client'

function Overview() {
  const router = useRouter()
  const { data: d, error, loading, reload } = useAutoData('/api/auto/overview')
  if (loading && !d) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />

  const A = d.settings.monthly_allowance, used = d.mtd / A, proj = d.projected / A
  const month = MONTHS[Number(d.today.slice(5, 7)) - 1]
  const left = d.days.length - Number(d.today.slice(8, 10))
  const elapsed = Number(d.today.slice(8, 10)) - 1 + d.dayFraction
  const vsWeek = d.lastWeekSameDay > 0 ? d.todayCalls / d.lastWeekSameDay - 1 : null

  return (
    <>
      <div className="ba-top"><div>
        <h1>{month} is on track for {kf(d.projected)} calls</h1>
        <p>{pc(proj, 0)} of the {kf(A)} monthly allowance, based on usage so far.</p>
      </div></div>

      {used >= d.settings.alert_pct / 100
        ? <div className="ba-alert"><b>Usage alert:</b> {pc(used, 0)} of the monthly allowance is used, past your {d.settings.alert_pct}% alert level.</div>
        : proj >= 1 ? <div className="ba-alert"><b>Heads up:</b> at the current pace this month will exceed the allowance by {kf(d.projected - A)} calls.</div> : null}

      <section className="ba-hero">
        <div>
          <span>Calls this month</span><b>{fmt(d.mtd)}</b>
          <div className="ba-meter" title="Used, projected and alert level">
            <i style={{ width: `${Math.min(100, used * 100)}%` }} />
            <i className="gh" style={{ left: `${Math.min(100, used * 100)}%`, width: `${Math.max(0, Math.min(100, proj * 100) - used * 100)}%` }} />
            <em style={{ left: `${d.settings.alert_pct}%` }} />
          </div>
          <small>{pc(used)} of {fmt(A)} used · {left} day{left === 1 ? '' : 's'} left · yellow line marks the {d.settings.alert_pct}% alert</small>
        </div>
        <div className="side">
          <span>Projected monthly usage</span><b>{fmt(d.projected)}</b>
          <small>{pc(proj, 0)} of allowance · {d.projected > A ? `${kf(d.projected - A)} over` : `${kf(A - d.projected)} to spare`}</small>
        </div>
      </section>

      <Kpis items={[
        ['Total customers', d.counts.total, `${d.counts.active} active · ${d.counts.trial} trial · ${d.counts.suspended} suspended${d.counts.test ? ` · ${d.counts.test} test` : ''}`],
        ['Calls today', fmt(d.todayCalls), vsWeek === null ? 'No calls this time last week' : <span className={vsWeek >= 0 ? 'up' : 'dn'}>{vsWeek >= 0 ? '▲' : '▼'} {pc(Math.abs(vsWeek))} vs same time last week</span>],
        ['Average per day', fmt(d.mtd / Math.max(elapsed, 0.04)), 'This month'],
        ['Error rate', d.mtd ? pc(d.errorsMtd / (d.mtd + d.errorsMtd), 2) : '—', `${fmt(d.errorsMtd)} failed or refused calls this month`],
      ]} />

      <div className="ba-card">
        <div className="ba-hd"><h2>Daily calls, {month}</h2><Legend /></div>
        <CallsChart labels={d.days.map((x) => String(Number(x.slice(8))))} titles={d.days.map(dayShort)} actual={d.actual} ghost={d.ghost.map((g) => Math.round(g))} />
        <p className="ba-note" style={{ marginTop: 8 }}>The projection uses the average of the same weekday over the last 4 weeks. Figures refresh every 15 minutes.</p>
      </div>

      <div className="ba-grid2">
        <div className="ba-card">
          <div className="ba-hd"><h2>Top 20 brands this month</h2><Link href="/auto/analytics">Filter in Analytics</Link></div>
          {d.brands.length ? <Bars rows={d.brands.map((b) => [b.brand, b.calls])} total={d.mtd} numbered />
            : <p className="ba-empty">Brand counts appear once the gateway records the brand of each lookup.</p>}
        </div>
        <div>
          <div className="ba-card">
            <div className="ba-hd"><h2>Top customers this month</h2><Link href="/auto/customers">All customers</Link></div>
            {d.topCustomers.length ? (
              <div className="ba-scroll"><table><thead><tr><th>Customer</th><th className="n">Calls</th><th>Allowance used</th></tr></thead><tbody>
                {d.topCustomers.map((c) => (
                  <tr key={c.customer_id} className="click" onClick={() => router.push(`/auto/customers/${c.customer_id}`)}>
                    <td>{c.name}<span className="sub">{c.plan}</span></td><td className="n">{fmt(c.calls)}</td>
                    <td style={{ width: '38%' }}><Meter value={Number(c.calls) - Number(c.vin_calls || 0)} max={c.allowance} /></td>
                  </tr>))}
              </tbody></table></div>
            ) : <p className="ba-empty">No calls yet this month.</p>}
          </div>
          <div className="ba-card">
            <div className="ba-hd"><h2>Recent errors</h2><Link href="/auto/analytics#errors">All error logs</Link></div>
            {d.errors.length ? (
              <div className="ba-scroll"><table><tbody>{d.errors.map((e) => (
                <tr key={e.id}><td><Code code={e.status_code} /></td><td>{errorText(e)}<span className="sub">{e.customer} · {e.endpoint}</span></td><td className="n"><span className="sub">{when(e.occurred_at)}</span></td></tr>
              ))}</tbody></table></div>
            ) : <p className="ba-empty">No errors in the last 30 days.</p>}
          </div>
        </div>
      </div>
    </>
  )
}

export default function AutoHome() {
  return <AutoLayout title="Dashboard"><Overview /></AutoLayout>
}
