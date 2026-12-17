import { useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import AutoLayout from '../../../components/auto/AutoLayout'
import { Pill, Meter, Loading, ErrorBox, useToast } from '../../../components/auto/ui'
import { useAutoData, authFetch, fmt, kf, rand, day, packagePrice } from '../../../lib/auto/client'

function AddCustomer({ plans, partners, onClose, onCreated }) {
  const [f, setF] = useState({ name: '', email: '', plan: 'bitsy_auto', blocks: 0, partnerId: '', clientId: '', status: 'trial', testMode: false })
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [key, setKey] = useState(null)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const price = packagePrice(plans.find((p) => p.id === f.plan), Number(f.blocks) || 0)
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('')
    try { const r = await authFetch('/api/auto/customers', { method: 'POST', body: f }); setKey(r) } catch (x) { setErr(x.message) }
    setBusy(false)
  }
  if (key) return (
    <div className="ba-modal"><div>
      <h2>Customer created</h2>
      <p className="ba-note">This is their API key. Copy it now and send it to the customer securely: it is shown only once.</p>
      <div className="ba-keybox"><code className="mono">{key.key}</code>
        <button className="ba-btn sm" onClick={() => navigator.clipboard?.writeText(key.key).catch(() => {})}>Copy</button></div>
      <div className="ba-row"><button className="ba-btn pri" onClick={() => onCreated(key.id)}>Open customer</button></div>
    </div></div>
  )
  return (
    <div className="ba-modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit}>
        <h2>Add customer</h2>
        {err && <div className="ba-alert">{err}</div>}
        <div className="ba-fld"><label htmlFor="n">Company name</label><input id="n" value={f.name} onChange={set('name')} required autoFocus /></div>
        <div className="ba-fld"><label htmlFor="e">Technical contact email</label><input id="e" type="email" value={f.email} onChange={set('email')} placeholder="dev@company.co.za" /></div>
        <div className="ba-frow">
          <div className="ba-fld"><label htmlFor="p">Package</label><select id="p" value={f.plan} onChange={set('plan')}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {kf(p.api_calls)} calls</option>)}</select></div>
          <div className="ba-fld"><label htmlFor="b">Extra brand blocks</label><input id="b" type="number" min="0" max="100" value={f.blocks} onChange={set('blocks')} /><small>10 brands each, +5% per block</small></div>
        </div>
        {price && <p className="ba-note" style={{ marginBottom: 14 }}>{rand(price.fee)} a month · {fmt(price.calls)} calls · {price.brands} brands</p>}
        <div className="ba-frow">
          <div className="ba-fld"><label htmlFor="s">Status</label><select id="s" value={f.status} onChange={set('status')}><option value="trial">Trial</option><option value="active">Active</option></select></div>
          <div className="ba-fld"><label htmlFor="pa">Referred by partner</label><select id="pa" value={f.partnerId} onChange={set('partnerId')}><option value="">None</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        </div>
        <div className="ba-fld"><label htmlFor="c">Client ID (optional)</label><input id="c" value={f.clientId} onChange={set('clientId')} placeholder="UUID from the Clients table" /><small>Use the same ID as in Bitsy Dashboard and Billing. Leave blank to create a new one.</small></div>
        <label className="ba-chk" style={{ marginBottom: 14 }}><input type="checkbox" checked={f.testMode} onChange={set('testMode')} /><span>Test mode<small>Gets sample vehicles from the gateway and is never invoiced.</small></span></label>
        <div className="ba-row"><button className="ba-btn pri" disabled={busy}>{busy ? 'Creating…' : 'Create customer and API key'}</button><button type="button" className="ba-btn" onClick={onClose}>Cancel</button></div>
        <p className="ba-note" style={{ marginTop: 10 }}>The first package applies straight away. Later changes start on the next billing cycle.</p>
      </form>
    </div>
  )
}

function Customers({ me }) {
  const router = useRouter()
  const { data, error, loading, reload } = useAutoData('/api/auto/customers')
  const [q, setQ] = useState(''), [st, setSt] = useState(''), [pl, setPl] = useState(''), [sort, setSort] = useState('calls'), [adding, setAdding] = useState(false)
  const [, toastEl] = useToast()
  const rows = useMemo(() => {
    if (!data) return []
    const s = q.trim().toLowerCase()
    return data.customers
      .filter((c) => (!s || `${c.name} ${c.technical_email || ''}`.toLowerCase().includes(s)) && (!st || c.status === st) && (!pl || c.plan_id === pl))
      .sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name)
        : sort === 'used' ? (a, b) => (b.cycle_calls || 0) / (b.api_allowance || 1) - (a.cycle_calls || 0) / (a.api_allowance || 1)
        : (a, b) => (b.cycle_calls || 0) + (b.cycle_vin_calls || 0) - (a.cycle_calls || 0) - (a.cycle_vin_calls || 0))
  }, [data, q, st, pl, sort])
  if (loading && !data) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />
  const partners = Object.fromEntries(data.partners.map((p) => [p.id, p.name]))
  const active = data.customers.filter((c) => c.status === 'active').length

  return (
    <>
      <div className="ba-top">
        <div><h1>{data.customers.length} customers, {active} active</h1><p>Usage is for each customer&apos;s current billing cycle. Open a customer to set brands, package and pricing.</p></div>
        {me.canEdit && <button className="ba-btn pri" onClick={() => setAdding(true)}>+ Add customer</button>}
      </div>
      <div className="ba-filters">
        <input type="search" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Status"><option value="">All statuses</option><option value="active">Active</option><option value="trial">Trial</option><option value="suspended">Suspended</option><option value="cancelled">Cancelled</option></select>
        <select value={pl} onChange={(e) => setPl(e.target.value)} aria-label="Package"><option value="">All packages</option>{data.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort"><option value="calls">Sort: most calls</option><option value="used">Sort: allowance used</option><option value="name">Sort: name</option></select>
      </div>
      <div className="ba-card" style={{ padding: '6px 8px' }}>
        {rows.length === 0 ? <p className="ba-empty">{data.customers.length ? 'No customers match.' : 'No customers yet. Add your first one.'}</p> : (
          <div className="ba-scroll"><table className="stack"><thead><tr>
            <th>Customer</th><th>Package</th><th>Status</th><th className="n">API calls this cycle</th><th>Allowance used</th><th className="n">VIN searches</th><th>Cycle</th><th>Partner</th>
          </tr></thead><tbody>
            {rows.map((c) => (
              <tr key={c.id} className="click" tabIndex={0} onClick={() => router.push(`/auto/customers/${c.id}`)} onKeyDown={(e) => e.key === 'Enter' && router.push(`/auto/customers/${c.id}`)}>
                <td><b style={{ fontWeight: 600 }}>{c.name}</b>{c.test_mode && <span className="sub">Test mode</span>}{c.technical_email && <span className="sub">{c.technical_email}</span>}</td>
                <td>{c.plan_name || '—'}<span className="sub">{kf(c.api_allowance)} calls · {c.max_brands ?? '—'} brands</span>{c.pending && <span className="sub warn">→ change from {day(c.pending.effective_from)}</span>}</td>
                <td><Pill status={c.status} /></td>
                <td className="n">{fmt(c.cycle_calls || 0)}</td>
                <td style={{ minWidth: 140 }}><Meter value={c.cycle_calls || 0} max={c.api_allowance} /></td>
                <td className="n">{fmt(c.cycle_vin_calls || 0)}<span className="sub">{rand((c.cycle_vin_calls || 0) * (c.vin_rate || 0))}</span></td>
                <td>{c.cycle_start ? <span className="sub">{day(c.cycle_start)} – {day(c.cycle_end)}</span> : <span className="sub">Starts on first call</span>}</td>
                <td>{partners[c.partner_id] || '—'}</td>
              </tr>))}
          </tbody></table></div>
        )}
      </div>
      {adding && <AddCustomer plans={data.plans} partners={data.partners} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/auto/customers/${id}`)} />}
      {toastEl}
    </>
  )
}

export default function CustomersPage() {
  return <AutoLayout title="Customers">{(me) => <Customers me={me} />}</AutoLayout>
}
