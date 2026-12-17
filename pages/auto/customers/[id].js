import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import AutoLayout from '../../../components/auto/AutoLayout'
import { Kpis, CallsChart, Pill, Code, Loading, ErrorBox, useToast } from '../../../components/auto/ui'
import { useAutoData, authFetch, fmt, kf, pc, rand, rate, day, dayShort, when, errorText, packagePrice } from '../../../lib/auto/client'

const charge = (c, api, vin) => Number(c.monthly_fee || 0) + Math.max(0, api - (c.api_allowance || 0)) * Number(c.api_oob_rate || 0) + vin * Number(c.vin_rate || 0)
const iso = (d) => d.toISOString().slice(0, 10)
// Package that applies to a cycle: the scheduled one once it has started, else the current one.
const pkgFor = (c, start) => c.pending && start >= String(c.pending.effective_from).slice(0, 10)
  ? { monthly_fee: c.pending.monthly_fee, api_allowance: c.pending.api_calls, api_oob_rate: c.pending.api_oob_rate, vin_rate: c.pending.vin_rate }
  : c

function PackageCard({ d, me, onSaved, toast }) {
  const c = d.customer, p = c.pending
  const [plan, setPlan] = useState(p?.plan_id || c.plan_id || 'bitsy_auto')
  const [blocks, setBlocks] = useState(p?.extra_brand_blocks ?? c.extra_brand_blocks ?? 0)
  const [vinRate, setVinRate] = useState(c.vin_rate ?? 0.88), [vinCap, setVinCap] = useState(c.vin_cap ?? '')
  const [busy, setBusy] = useState(false)
  const price = packagePrice(d.plans.find((x) => x.id === plan), Number(blocks) || 0)
  const save = async (bodyObj, msg) => {
    setBusy(true)
    try { await authFetch(`/api/auto/customers/${c.id}`, { method: 'PATCH', body: bodyObj }); toast(msg); onSaved() } catch (e) { toast(e.message) }
    setBusy(false)
  }
  return (
    <div className="ba-card">
      <h2>Package and pricing</h2>
      <div className="ba-banner">
        Current: <b>{c.plan_name}{c.extra_brand_blocks ? ` + ${c.extra_brand_blocks * 10} brands` : ''}</b> · {rand(c.monthly_fee)} a month · {fmt(c.api_allowance)} calls · {c.max_brands} brands · extra calls {rate(c.api_oob_rate)} each.
        {p ? <><br />Scheduled from <b>{day(p.effective_from)}</b>: <b>{d.plans.find((x) => x.id === p.plan_id)?.name}{p.extra_brand_blocks ? ` + ${p.extra_brand_blocks * 10} brands` : ''}</b> · {rand(p.monthly_fee)} a month.
          {me.canEdit && <> <button className="ba-btn sm" disabled={busy} onClick={() => save({ cancelPending: true }, 'Scheduled change cancelled')}>Cancel scheduled change</button></>}</>
          : <><br />Changes start on the next billing cycle{c.cycle_end ? `, ${day(new Date(new Date(c.cycle_end + 'T00:00:00Z').getTime() + 864e5).toISOString())}` : ''}. Until then, calls above the allowance are charged at the out-of-bundle price.</>}
      </div>
      <div className="ba-frow">
        <div className="ba-fld"><label htmlFor="pk">Package</label><select id="pk" value={plan} onChange={(e) => setPlan(e.target.value)} disabled={!me.canEdit}>
          {d.plans.map((x) => <option key={x.id} value={x.id}>{x.name} · {kf(x.api_calls)} calls · {rand(x.monthly_fee)}</option>)}</select></div>
        <div className="ba-fld"><label htmlFor="bl">Extra brand blocks</label><input id="bl" type="number" min="0" max="100" value={blocks} onChange={(e) => setBlocks(e.target.value)} disabled={!me.canEdit} /><small>Each block adds 10 brands and a flat 5% to the per-call price</small></div>
      </div>
      {price && <p className="ba-note" style={{ marginBottom: 12 }}>{rand(price.fee)} a month for {fmt(price.calls)} calls and {price.brands} brands · {rate(price.perCall)} per call · {rate(price.oob)} out of bundle</p>}
      {me.canEdit && <button className="ba-btn pri" disabled={busy} onClick={() => save({ package: { plan, blocks: Number(blocks) || 0 } }, 'Package change saved. It starts on the next billing cycle.')}>Schedule package change</button>}
      <h3 style={{ marginTop: 20 }}>VIN searches</h3>
      <div className="ba-frow">
        <div className="ba-fld"><label htmlFor="vr">Price per VIN search (R)</label><input id="vr" type="number" min="0" step="0.01" value={vinRate} onChange={(e) => setVinRate(e.target.value)} disabled={!me.canEdit} /></div>
        <div className="ba-fld"><label htmlFor="vc">Monthly cap</label><input id="vc" type="number" min="0" step="1" placeholder="No cap" value={vinCap} onChange={(e) => setVinCap(e.target.value)} disabled={!me.canEdit} /><small>Blank for no cap. VIN searches are charged separately from the package.</small></div>
      </div>
      {me.canEdit && <button className="ba-btn" disabled={busy} onClick={() => save({ vin_rate: Number(vinRate), vin_cap: vinCap === '' ? null : Number(vinCap) }, 'VIN settings saved')}>Save VIN settings</button>}
    </div>
  )
}

function BrandsCard({ d, me, onSaved, toast }) {
  const c = d.customer, limit = c.max_brands ?? Infinity
  const [sel, setSel] = useState(() => new Set(d.brands)), [q, setQ] = useState(''), [only, setOnly] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => { setSel(new Set(d.brands)) }, [d.brands])
  const shown = d.allBrands.filter((b) => (!q || b.toLowerCase().includes(q.toLowerCase())) && (!only || sel.has(b)))
  const toggle = (b) => {
    const n = new Set(sel)
    if (n.has(b)) n.delete(b)
    else { if (n.size >= limit) { toast(`Brand limit reached: this package allows ${limit} brands`); return } n.add(b) }
    setSel(n)
  }
  const selectShown = () => { const n = new Set(sel); for (const b of shown) { if (n.size >= limit) { toast(`Ticked up to the package limit of ${limit} brands`); break } n.add(b) } setSel(n) }
  const dirty = sel.size !== d.brands.length || d.brands.some((b) => !sel.has(b))
  const save = async () => {
    setBusy(true)
    try { await authFetch(`/api/auto/customers/${c.id}`, { method: 'PATCH', body: { brands: [...sel] } }); toast('Brands saved'); onSaved() } catch (e) { toast(e.message) }
    setBusy(false)
  }
  return (
    <div className="ba-card">
      <div className="ba-hd"><h2>Fitment data brands</h2><span className={sel.size > limit ? 'dn' : 'ba-note'}>{sel.size} of {c.max_brands ?? '∞'} used{c.pending && c.pending.max_brands !== c.max_brands ? ` · ${c.pending.max_brands} from ${day(c.pending.effective_from)}` : ''}</span></div>
      <p className="ba-note" style={{ marginBottom: 10 }}>The gateway only asks TecDoc for ticked brands. Changes apply within a minute.</p>
      <div className="ba-filters">
        <input type="search" placeholder="Filter brands" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter brands" />
        {me.canEdit && <><button className="ba-btn sm" onClick={selectShown}>Select shown</button><button className="ba-btn sm" onClick={() => setSel(new Set())}>Clear all</button></>}
        <label className="ba-note" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Ticked only</label>
      </div>
      <div className="ba-fit">
        {shown.map((b) => <label key={b} className="ba-chk"><input type="checkbox" checked={sel.has(b)} onChange={() => toggle(b)} disabled={!me.canEdit} /><span>{b}</span></label>)}
      </div>
      {me.canEdit && <div className="ba-row"><button className="ba-btn pri" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save brands'}</button>{dirty && <span className="warn">Unsaved changes</span>}</div>}
    </div>
  )
}

function AccountCard({ d, me, onSaved, toast }) {
  const c = d.customer
  const [f, setF] = useState({ status: c.status, technical_email: c.technical_email || '', partner_id: c.partner_id || '', test_mode: c.test_mode })
  const [busy, setBusy] = useState(false), [newKey, setNewKey] = useState(null)
  const call = async (fn) => { setBusy(true); try { await fn() } catch (e) { toast(e.message) } setBusy(false) }
  const save = () => call(async () => { await authFetch(`/api/auto/customers/${c.id}`, { method: 'PATCH', body: f }); toast('Account saved'); onSaved() })
  const mkKey = () => call(async () => { const r = await authFetch(`/api/auto/customers/${c.id}/keys`, { method: 'POST', body: { label: 'Created in dashboard' } }); setNewKey(r.key); onSaved() })
  const revoke = (k) => { if (!window.confirm || window.confirm(`Revoke key ${k.key_prefix}…? Calls with it will stop working.`)) call(async () => { await authFetch(`/api/auto/customers/${c.id}/keys?keyId=${k.id}`, { method: 'DELETE' }); toast('Key revoked'); onSaved() }) }
  return (
    <div className="ba-card">
      <h2>Account</h2>
      <div className="ba-frow">
        <div className="ba-fld"><label htmlFor="st">Status</label><select id="st" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} disabled={!me.canEdit}>
          <option value="trial">Trial</option><option value="active">Active</option><option value="suspended">Suspended (calls refused)</option><option value="cancelled">Cancelled</option></select></div>
        <div className="ba-fld"><label htmlFor="em">Technical contact</label><input id="em" type="email" value={f.technical_email} onChange={(e) => setF({ ...f, technical_email: e.target.value })} disabled={!me.canEdit} /></div>
        <div className="ba-fld"><label htmlFor="pa">Referred by partner</label><select id="pa" value={f.partner_id} onChange={(e) => setF({ ...f, partner_id: e.target.value })} disabled={!me.canEdit}><option value="">None</option>{d.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      </div>
      <label className="ba-chk"><input type="checkbox" checked={f.test_mode} onChange={(e) => setF({ ...f, test_mode: e.target.checked })} disabled={!me.canEdit} /><span>Test mode<small>Sample vehicles from the gateway; never invoiced.</small></span></label>
      {me.canEdit && <div className="ba-row"><button className="ba-btn pri" disabled={busy} onClick={save}>Save account</button></div>}

      <h3 style={{ marginTop: 20 }}>API keys</h3>
      {newKey && <div className="ba-keybox"><code className="mono">{newKey}</code><button className="ba-btn sm" onClick={() => navigator.clipboard?.writeText(newKey).catch(() => {})}>Copy</button><span className="ba-note" style={{ flexBasis: '100%' }}>Copy it now: it is shown only once.</span></div>}
      <div className="ba-scroll"><table><thead><tr><th>Key</th><th>Created</th><th>Last used</th><th /></tr></thead><tbody>
        {d.keys.length === 0 && <tr><td colSpan={4} className="ba-empty">No keys yet.</td></tr>}
        {d.keys.map((k) => <tr key={k.id}><td><span className="mono">{k.key_prefix}…</span>{k.label && <span className="sub">{k.label}</span>}</td><td>{day(k.created_at)}</td><td>{k.last_used_at ? when(k.last_used_at) : '—'}</td>
          <td className="n">{k.revoked_at ? <span className="sub">Revoked {day(k.revoked_at)}</span> : me.canEdit && <button className="ba-btn sm red" disabled={busy} onClick={() => revoke(k)}>Revoke</button>}</td></tr>)}
      </tbody></table></div>
      {me.canEdit && <div className="ba-row"><button className="ba-btn" disabled={busy} onClick={mkKey}>Create new key</button></div>}
    </div>
  )
}

function Totals({ id, today }) {
  const first = today.slice(0, 8) + '01'
  const [from, setFrom] = useState(first), [to, setTo] = useState(today), [r, setR] = useState(null), [err, setErr] = useState('')
  useEffect(() => { authFetch(`/api/auto/customers/${id}/totals?from=${from}&to=${to}`).then((x) => { setR(x); setErr('') }).catch((e) => setErr(e.message)) }, [id, from, to])
  const preset = (k) => {
    const t = new Date(today + 'T00:00:00Z'), y = t.getUTCFullYear(), m = t.getUTCMonth()
    const start = (mm) => iso(new Date(Date.UTC(y, mm, 1))), end = (mm) => iso(new Date(Date.UTC(y, mm + 1, 0)))
    if (k === 'tm') { setFrom(first); setTo(today) } else if (k === 'lm') { setFrom(start(m - 1)); setTo(end(m - 1)) } else if (k === 'l3') { setFrom(start(m - 3)); setTo(end(m - 1)) } else { setFrom(start(m - 12)); setTo(end(m - 1)) }
  }
  return (
    <div className="ba-card">
      <h2>Pull past totals</h2>
      <div className="ba-filters">
        <label className="ba-note" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>From <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="ba-note" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>To <input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="ba-seg">{[['tm', 'This month'], ['lm', 'Last month'], ['l3', 'Last 3 months'], ['l12', 'Last 12 months']].map(([k, l]) => <button key={k} onClick={() => preset(k)}>{l}</button>)}</div>
      </div>
      {err ? <p className="dn">{err}</p> : r && <Kpis items={[['Total calls', fmt(r.calls), `${day(r.from)} to ${day(r.to)}`], ['API calls', fmt(r.api)], ['VIN searches', fmt(r.vin)], ['Failed or refused', fmt(r.errors)]]} />}
    </div>
  )
}

function ErrorLog({ errors }) {
  const [code, setCode] = useState(''), [q, setQ] = useState('')
  const rows = errors.filter((e) => (!code || (code === '4' ? e.status_code >= 400 && e.status_code < 500 && e.status_code !== 429 : code === '5' ? e.status_code >= 500 : e.status_code === Number(code)))
    && (!q || `${errorText(e)} ${e.endpoint} ${e.request_id || ''} ${e.status_code}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="ba-card">
      <div className="ba-hd"><h2>Error log</h2><span className="ba-note">{errors.length} in the last 30 days</span></div>
      <div className="ba-filters">
        <div className="ba-seg">{[['', 'All'], ['4', '4xx'], ['429', '429'], ['5', '5xx']].map(([k, l]) => <button key={k} aria-pressed={code === k} onClick={() => setCode(k)}>{l}</button>)}</div>
        <input type="search" placeholder="Search message, endpoint or request ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search errors" />
      </div>
      <div className="ba-scroll"><table className="stack"><thead><tr><th>Time</th><th>Endpoint</th><th>Status</th><th>What happened</th><th>Request ID</th></tr></thead><tbody>
        {rows.length === 0 && <tr><td colSpan={5} className="ba-empty">No errors match.</td></tr>}
        {rows.map((e) => <tr key={e.id}><td className="mono">{when(e.occurred_at)}</td><td className="mono">{e.endpoint}</td><td><Code code={e.status_code} /></td><td>{errorText(e)}</td><td className="mono">{e.request_id || '—'}</td></tr>)}
      </tbody></table></div>
    </div>
  )
}

function Customer({ me }) {
  const { query } = useRouter()
  const { data: d, error, loading, reload } = useAutoData(query.id ? `/api/auto/customers/${query.id}` : null)
  const [toast, toastEl] = useToast()
  const chart = useMemo(() => d && { labels: d.series.map((r) => dayShort(r.day)), actual: d.series.map((r) => Number(r.calls)) }, [d])
  if ((loading && !d) || !query.id) return <Loading />
  if (error) return <ErrorBox error={error} onRetry={reload} />
  const c = d.customer, api = c.cycle_calls || 0, vin = c.cycle_vin_calls || 0
  const cur = d.forecast[0], next3 = d.forecast.slice(1).reduce((s, f) => s + f.calls, 0)

  return (
    <>
      <Link href="/auto/customers" className="ba-back">← All customers</Link>
      <div className="ba-top"><div>
        <Pill status={c.status} />{c.test_mode && <> <span className="ba-pill trial">Test mode</span></>}
        <h1 style={{ marginTop: 8 }}>{c.name}</h1>
        <p>{c.plan_name}{c.extra_brand_blocks ? ` + ${c.extra_brand_blocks * 10} brands` : ''} · billing cycle starts on day {c.cycle_anchor_day} · customer since {day(c.started_on)}</p>
      </div></div>

      <Kpis items={[
        ['API calls this cycle', `${kf(api)} / ${kf(c.api_allowance)}`, <span key="a" className={api > c.api_allowance ? 'dn' : ''}>{pc(api / (c.api_allowance || 1), 0)} of allowance{c.cycle_start ? ` · ${day(c.cycle_start)} – ${day(c.cycle_end)}` : ''}</span>],
        ['Out of bundle', fmt(c.cycle_oob_calls || 0), `${rand((c.cycle_oob_calls || 0) * c.api_oob_rate)} at ${rate(c.api_oob_rate)} each`],
        ['VIN searches', fmt(vin), `${rand(vin * c.vin_rate)} at ${rand(c.vin_rate)} each`],
        ['Estimated charge', rand(charge(c, cur.api, cur.vin)), 'This cycle, projected · excl. VAT'],
        ['Next 3 cycles', fmt(next3), 'Projected total calls'],
      ]} />

      <div className="ba-card"><div className="ba-hd"><h2>Daily calls, last 90 days</h2></div><CallsChart labels={chart.labels} actual={chart.actual} height={200} /></div>

      <div className="ba-card">
        <h2>Billing cycles and 3-cycle projection</h2>
        <div className="ba-scroll"><table className="stack"><thead><tr><th>Cycle</th><th className="n">API calls</th><th className="n">VIN searches</th><th className="n">Out of bundle</th><th className="n">Charge</th></tr></thead><tbody>
          {d.forecast.slice().reverse().map((f) => (
            <tr key={f.start} className="proj"><td>{day(f.start)} – {day(f.end)}<span className="sub">{f.current ? 'Current cycle, projected' : 'Projected'}</span></td>
              <td className="n">{fmt(f.api)}</td><td className="n">{fmt(f.vin)}</td><td className="n">{fmt(Math.max(0, f.api - pkgFor(c, f.start).api_allowance))}</td><td className="n">{rand(charge(pkgFor(c, f.start), f.api, f.vin))}</td></tr>))}
          {d.cycles.filter((b) => b.status !== 'open').map((b) => (
            <tr key={b.id}><td>{day(b.cycle_start)} – {day(b.cycle_end)}<span className="sub">{b.status === 'exported' ? `Invoiced${b.billing_ref ? ' · ' + b.billing_ref : ''}` : 'Closed'}</span></td>
              <td className="n">{fmt(b.api_calls)}</td><td className="n">{fmt(b.vin_calls)}</td><td className="n">{fmt(b.api_oob_calls)}</td><td className="n">{rand(b.total_amount)}</td></tr>))}
        </tbody></table></div>
        <p className="ba-note" style={{ marginTop: 8 }}>Projections use the average calls per weekday over the last 4 weeks and the current package. Amounts exclude VAT.</p>
      </div>

      <Totals id={c.id} today={d.today} />
      <div className="ba-grid2"><PackageCard d={d} me={me} onSaved={reload} toast={toast} /><BrandsCard d={d} me={me} onSaved={reload} toast={toast} /></div>
      <AccountCard d={d} me={me} onSaved={reload} toast={toast} />
      <ErrorLog errors={d.errors} />
      {toastEl}
    </>
  )
}

export default function CustomerPage() {
  return <AutoLayout title="Customer">{(me) => <Customer me={me} />}</AutoLayout>
}
