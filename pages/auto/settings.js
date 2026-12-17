import { useEffect, useState } from 'react'
import Link from 'next/link'
import AutoLayout from '../../components/auto/AutoLayout'
import { Loading, ErrorBox, useToast } from '../../components/auto/ui'
import { useAutoData, authFetch, fmt, rand, rate } from '../../lib/auto/client'
import { useTheme, THEMES } from '../../lib/theme'

const VIS = [['calls', 'Calls this month', 'Total and daily calls for their customers'], ['projection', 'Projected monthly usage', 'Month-end projection'],
  ['customers', 'Customer count', 'Number of customers and how many are active'], ['customer_list', 'Customer list with usage', 'Names, packages and calls per customer'],
  ['brands', 'Top 20 brands', 'Most looked-up brands'], ['endpoints', 'Calls by endpoint', 'Makes, models, fitment, VIN'], ['errors', 'Error logs', 'Recent failed calls for their customers']]

function PartnerEditor({ p, canEdit, onSaved, toast }) {
  const [f, setF] = useState({ name: p.name, contact_email: p.contact_email || '', scope: p.scope, visibility: { ...p.visibility } })
  const [email, setEmail] = useState(''), [busy, setBusy] = useState(false)
  const run = async (fn, msg) => { setBusy(true); try { await fn(); toast(msg); onSaved() } catch (e) { toast(e.message) } setBusy(false) }
  return (
    <div className="ba-card">
      <div className="ba-hd"><h2>{p.name}</h2><Link href={`/auto/partner?partnerId=${p.id}`}>Preview</Link></div>
      <div className="ba-frow">
        <div className="ba-fld"><label>Partner name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!canEdit} /></div>
        <div className="ba-fld"><label>Contact email</label><input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} disabled={!canEdit} /></div>
        <div className="ba-fld"><label>Partner sees data for</label><select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} disabled={!canEdit}><option value="referred">Only customers they referred</option><option value="all">All customers</option></select></div>
      </div>
      <h3>What this partner can see</h3>
      {VIS.map(([k, l, s]) => <label key={k} className="ba-chk"><input type="checkbox" checked={!!f.visibility[k]} disabled={!canEdit} onChange={(e) => setF({ ...f, visibility: { ...f.visibility, [k]: e.target.checked } })} /><span>{l}<small>{s}</small></span></label>)}
      {canEdit && <div className="ba-row"><button className="ba-btn pri" disabled={busy} onClick={() => run(() => authFetch('/api/auto/partners', { method: 'PUT', body: { id: p.id, ...f } }), 'Partner saved')}>Save partner</button></div>}
      <h3 style={{ marginTop: 18 }}>Partner logins</h3>
      <div className="ba-scroll"><table><tbody>
        {p.members.length === 0 && <tr><td className="ba-empty">No logins yet.</td></tr>}
        {p.members.map((m) => <tr key={m.user_id}><td>{m.email}</td><td className="n">{canEdit && <button className="ba-btn sm red" disabled={busy} onClick={() => run(() => authFetch(`/api/auto/members?type=partner&userId=${m.user_id}&partnerId=${p.id}`, { method: 'DELETE' }), 'Access removed')}>Remove</button>}</td></tr>)}
      </tbody></table></div>
      {canEdit && <div className="ba-filters" style={{ marginTop: 12 }}>
        <input type="email" placeholder="partner.user@company.co.za" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Partner login email" />
        <button className="ba-btn" disabled={busy || !email} onClick={() => run(async () => { const r = await authFetch('/api/auto/members', { method: 'POST', body: { type: 'partner', partnerId: p.id, email } }); setEmail(''); if (r.invited) toast('Invite sent') }, 'Login added')}>Add login</button>
      </div>}
      <p className="ba-note">New people get an email to set their password. Existing logins are given access straight away.</p>
    </div>
  )
}

function Appearance() {
  const { mode, setMode } = useTheme()
  return (
    <div className="ba-card">
      <div className="ba-hd"><h2>Appearance</h2></div>
      <div className="ba-seg" role="group" aria-label="Theme">{THEMES.map(([k, l]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div>
      <p className="ba-note" style={{ marginTop: 10 }}>Applies to you, in this browser. &ldquo;Match system&rdquo; follows your computer&apos;s light or dark setting.</p>
    </div>
  )
}

function Settings({ me }) {
  const { data: d, error, loading, reload } = useAutoData('/api/auto/settings')
  const [toast, toastEl] = useToast()
  const [s, setS] = useState(null), [busy, setBusy] = useState(false)
  const [np, setNp] = useState(''), [staff, setStaff] = useState({ email: '', name: '', role: 'viewer' })
  useEffect(() => { if (d) setS({ company: d.settings.company, monthly_allowance: d.settings.monthly_allowance, alert_pct: d.settings.alert_pct, alert_email: d.settings.alert_email || '' }) }, [d])
  if ((loading && !d) || !s) return error ? <ErrorBox error={error} onRetry={reload} /> : <Loading />
  const run = async (fn, msg) => { setBusy(true); try { await fn(); toast(msg); reload() } catch (e) { toast(e.message) } setBusy(false) }
  const ce = me.canEdit

  return (
    <>
      <div className="ba-top"><div><h1>Settings</h1><p>Appearance, allowance, alerts, partners, team and packages.</p></div></div>
      <Appearance />
      <div className="ba-grid2">
        <div className="ba-card"><h2>Usage and alerts</h2>
          <div className="ba-fld"><label>Company name</label><input value={s.company} onChange={(e) => setS({ ...s, company: e.target.value })} disabled={!ce} /></div>
          <div className="ba-fld"><label>Monthly call allowance (all customers)</label><input type="number" min="1000" step="1000" value={s.monthly_allowance} onChange={(e) => setS({ ...s, monthly_allowance: e.target.value })} disabled={!ce} /><small>Used for the usage meter and projection on the dashboard.</small></div>
          <div className="ba-frow">
            <div className="ba-fld"><label>Alert at (% of allowance)</label><input type="number" min="1" max="100" value={s.alert_pct} onChange={(e) => setS({ ...s, alert_pct: e.target.value })} disabled={!ce} /></div>
            <div className="ba-fld"><label>Send alerts to</label><input type="email" value={s.alert_email} onChange={(e) => setS({ ...s, alert_email: e.target.value })} disabled={!ce} /></div>
          </div>
          <p className="ba-note">The alert shows on the dashboard. Email alerts come in a later step.</p>
          {ce && <div className="ba-row"><button className="ba-btn pri" disabled={busy} onClick={() => run(() => authFetch('/api/auto/settings', { method: 'PUT', body: s }), 'Settings saved')}>Save</button></div>}
        </div>
        <div className="ba-card"><h2>Packages</h2>
          <div className="ba-scroll"><table><thead><tr><th>Package</th><th className="n">Calls</th><th className="n">Brands</th><th className="n">Fee / month</th><th className="n">Per call</th><th className="n">Extra call</th></tr></thead><tbody>
            {d.plans.map((p) => <tr key={p.id}><td>{p.name}</td><td className="n">{fmt(p.api_calls)}</td><td className="n">{p.max_brands}</td><td className="n">{rand(p.monthly_fee)}</td><td className="n">{rate(p.per_call)}</td><td className="n">{rate(Number(p.per_call) + Number(p.oob_surcharge))}</td></tr>)}
          </tbody></table></div>
          <p className="ba-note" style={{ marginTop: 8 }}>Extra brands: blocks of 10, each +5% on the per-call price and fee. VIN searches {rand(d.plans[0]?.vin_rate)} each. Prices exclude VAT.</p>
        </div>
      </div>

      <div className="ba-card"><div className="ba-hd"><h2>Q-KON Bytes team</h2></div>
        <div className="ba-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th /></tr></thead><tbody>
          {d.ownerEmails.map((e) => <tr key={e}><td>—</td><td>{e}</td><td>Owner (set in Vercel)</td><td /></tr>)}
          {d.staff.map((m) => <tr key={m.user_id}><td>{m.name || '—'}</td><td>{m.email}</td><td>{m.role}</td><td className="n">{ce && <button className="ba-btn sm red" disabled={busy} onClick={() => run(() => authFetch(`/api/auto/members?type=staff&userId=${m.user_id}`, { method: 'DELETE' }), 'Access removed')}>Remove</button>}</td></tr>)}
        </tbody></table></div>
        {ce && <div className="ba-filters" style={{ marginTop: 12 }}>
          <input placeholder="Name" value={staff.name} onChange={(e) => setStaff({ ...staff, name: e.target.value })} aria-label="Name" />
          <input type="email" placeholder="Email" value={staff.email} onChange={(e) => setStaff({ ...staff, email: e.target.value })} aria-label="Email" />
          <select value={staff.role} onChange={(e) => setStaff({ ...staff, role: e.target.value })} aria-label="Role"><option value="viewer">Viewer</option><option value="admin">Admin</option>{me.role === 'owner' && <option value="owner">Owner</option>}</select>
          <button className="ba-btn" disabled={busy || !staff.email} onClick={() => run(async () => { const r = await authFetch('/api/auto/members', { method: 'POST', body: { type: 'staff', ...staff } }); setStaff({ email: '', name: '', role: 'viewer' }); if (r.invited) toast('Invite sent') }, 'Team member added')}>Add</button>
        </div>}
        <p className="ba-note">Owners and admins can change customers and settings. Viewers can only look.</p>
      </div>

      <h2 style={{ margin: '8px 0 12px' }}>Partners</h2>
      {d.partners.map((p) => <PartnerEditor key={p.id} p={p} canEdit={ce} onSaved={reload} toast={toast} />)}
      {ce && <div className="ba-card"><h3>Add a partner</h3><div className="ba-filters">
        <input placeholder="Partner name" value={np} onChange={(e) => setNp(e.target.value)} aria-label="Partner name" />
        <button className="ba-btn pri" disabled={busy || !np.trim()} onClick={() => run(async () => { await authFetch('/api/auto/partners', { method: 'POST', body: { name: np } }); setNp('') }, 'Partner added')}>Add partner</button>
      </div></div>}
      {toastEl}
    </>
  )
}

export default function SettingsPage() {
  return <AutoLayout title="Settings">{(me) => <Settings me={me} />}</AutoLayout>
}
