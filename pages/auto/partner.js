import { useState } from 'react'
import Link from 'next/link'
import AutoLayout from '../../components/auto/AutoLayout'
import { Kpis, Bars, CallsChart, Legend, Pill, Code, Loading, ErrorBox } from '../../components/auto/ui'
import { useAutoData, fmt, kf, MONTHS, dayShort, when, errorText } from '../../lib/auto/client'

function Partner({ me }) {
  const staff = me.role !== 'partner'
  const [pid, setPid] = useState('')
  const settings = useAutoData(staff ? '/api/auto/settings' : null)
  const { data: d, error, loading, reload } = useAutoData(`/api/auto/partner${pid ? `?partnerId=${pid}` : ''}`)
  if (loading && !d) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />
  if (d.empty) return (
    <div className="ba-card"><h2>No partners yet</h2><p className="ba-note">Add a partner in <Link href="/auto/settings">Settings</Link> to preview what they see.</p></div>
  )
  const v = d.visibility, month = MONTHS[Number(d.today.slice(5, 7)) - 1]
  const any = Object.values(v).some(Boolean)

  return (
    <>
      {staff && (
        <div className="ba-banner">
          You are previewing what <b>{d.partner.name}</b> sees. Change what partners can see in <Link href="/auto/settings">Settings</Link>.
          {settings.data?.partners?.length > 1 && <> {' '}<select value={pid || d.partner.id} onChange={(e) => setPid(e.target.value)} aria-label="Partner" style={{ minHeight: 36 }}>{settings.data.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></>}
        </div>
      )}
      <div className="ba-top"><div>
        <h1>{v.calls && d.mtd !== undefined ? `${kf(d.mtd)} calls from your customers in ${month}` : `Welcome, ${d.partner.name}`}</h1>
        <p>{d.partner.scope === 'all' ? 'All Bitsy Auto customers' : `Customers you referred to Bitsy Auto`} · shared by Q-KON Bytes</p>
      </div></div>
      {!any && <div className="ba-card ba-empty">Nothing is shared with partners yet.</div>}
      {d.customersCount === 0 && <div className="ba-card ba-empty">No customers to show yet.</div>}
      {d.customersCount !== 0 && (
        <>
          <Kpis items={[
            v.calls && ['Calls this month', fmt(d.mtd)],
            v.projection && ['Projected monthly usage', fmt(d.projected), 'At the current weekday pace'],
            v.customers && ['Customers', d.customersCount, `${d.activeCount} active`],
          ]} />
          {v.calls && d.days && (
            <div className="ba-card"><div className="ba-hd"><h2>Daily calls, {month}</h2><Legend projected={v.projection} /></div>
              <CallsChart labels={d.days.map((x) => String(Number(x.slice(8))))} titles={d.days.map(dayShort)} actual={d.actual} ghost={v.projection ? d.ghost.map(Math.round) : null} />
            </div>
          )}
          {(v.brands || v.endpoints) && (
            <div className="ba-grid2">
              {v.brands && <div className="ba-card"><h2>Top 20 brands this month</h2>{d.brands?.length ? <Bars rows={d.brands.map((b) => [b.brand, b.calls])} total={d.mtd} numbered /> : <p className="ba-empty">No brand data yet.</p>}</div>}
              {v.endpoints && <div className="ba-card"><h2>Calls by endpoint</h2><Bars rows={(d.endpoints || []).map((e) => [e.endpoint, e.calls])} /></div>}
            </div>
          )}
          {v.customer_list && d.customerList && (
            <div className="ba-card"><h2>Customer usage</h2><div className="ba-scroll"><table className="stack"><thead><tr><th>Customer</th><th>Package</th><th>Status</th><th className="n">Calls this month</th></tr></thead><tbody>
              {d.customerList.map((c, i) => <tr key={i}><td>{c.name}</td><td>{c.plan || '—'}</td><td><Pill status={c.status} /></td><td className="n">{fmt(c.calls)}</td></tr>)}
            </tbody></table></div></div>
          )}
          {v.errors && d.errors && (
            <div className="ba-card"><h2>Recent errors</h2><div className="ba-scroll"><table className="stack"><thead><tr><th>Time</th><th>Customer</th><th>Endpoint</th><th>Status</th><th>What happened</th></tr></thead><tbody>
              {d.errors.length === 0 && <tr><td colSpan={5} className="ba-empty">No errors in the last 30 days.</td></tr>}
              {d.errors.map((e, i) => <tr key={i}><td className="mono">{when(e.occurred_at)}</td><td>{e.customer}</td><td className="mono">{e.endpoint}</td><td><Code code={e.status_code} /></td><td>{errorText(e)}</td></tr>)}
            </tbody></table></div></div>
          )}
        </>
      )}
    </>
  )
}

export default function PartnerPage() {
  return <AutoLayout title="Partner dashboard" staffOnly={false}>{(me) => <Partner me={me} />}</AutoLayout>
}
