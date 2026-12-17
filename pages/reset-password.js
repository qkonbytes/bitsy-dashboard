import { useState } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'
import AuthCard from '../components/auto/AuthCard'

// Used by password-reset and invite emails: Supabase signs the person in from the link, then they set a password.
export default function ResetPassword() {
  const router = useRouter()
  const [password, setPassword] = useState(''), [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false)
  const save = async (e) => {
    e.preventDefault()
    if (password.length < 8) { setError('Use at least 8 characters.'); return }
    if (password !== confirm) { setError('The passwords do not match.'); return }
    setBusy(true); setError('')
    const { error: err } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (err) setError(err.message)
    else { setDone(true); setTimeout(() => router.replace('/auto'), 2000) }
  }
  return (
    <AuthCard title="Set your password">
      {error && <div className="ba-alert">{error}</div>}
      {done ? <div className="ba-banner">Password saved. Taking you to the dashboard…</div> : (
        <form onSubmit={save}>
          <div className="ba-fld"><label htmlFor="p1">New password</label><input id="p1" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><small>At least 8 characters</small></div>
          <div className="ba-fld"><label htmlFor="p2">Confirm password</label><input id="p2" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
          <button className="ba-btn pri" style={{ width: '100%' }} disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        </form>
      )}
    </AuthCard>
  )
}
