import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { supabase, loginConfigError } from '../lib/supabaseClient'
import AuthCard from '../components/auto/AuthCard'

export default function Login() {
  const router = useRouter()
  const [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [info, setInfo] = useState(''), [forgot, setForgot] = useState(false)
  const next = typeof router.query.next === 'string' && router.query.next.startsWith('/auto') ? router.query.next : '/auto'

  useEffect(() => {
    if (!router.isReady) return
    supabase.auth.getSession().then(({ data: { session } }) => { if (session) router.replace(next) })
  }, [router.isReady])

  const signIn = async (e) => {
    e.preventDefault()
    if (!email || !password) { setError('Please enter your email and password.'); return }
    setBusy(true); setError('')
    const { error: err } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (err) setError('Incorrect email or password. Please try again.')
    else router.replace(next)
  }
  const sendReset = async (e) => {
    e.preventDefault()
    if (!email) { setError('Please enter your email address first.'); return }
    setBusy(true); setError('')
    const { error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` })
    setBusy(false)
    if (err) setError('Could not send the reset email. Please try again.')
    else { setInfo(`If ${email} has an account, a reset link is on its way.`); setForgot(false) }
  }

  return (
    <AuthCard title={forgot ? 'Reset your password' : 'Sign in'}>
      {loginConfigError && <div className="ba-alert">Sign-in is not set up: {loginConfigError} Then redeploy.</div>}
      {error && <div className="ba-alert">{error}</div>}
      {info && <div className="ba-banner">{info}</div>}
      <form onSubmit={forgot ? sendReset : signIn}>
        <div className="ba-fld"><label htmlFor="em">Email address</label><input id="em" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        {!forgot && <div className="ba-fld"><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>}
        <button className="ba-btn pri" style={{ width: '100%' }} disabled={busy}>{busy ? 'Please wait…' : forgot ? 'Send reset link' : 'Sign in'}</button>
      </form>
      <button className="ba-btn" style={{ width: '100%', marginTop: 10, border: 0 }} onClick={() => { setForgot(!forgot); setError('') }}>{forgot ? 'Back to sign in' : 'Forgot your password?'}</button>
      <p className="ba-note" style={{ marginTop: 14 }}>For the Q-KON Bytes team and Bitsy Auto partners. Accounts are created by Q-KON Bytes.</p>
    </AuthCard>
  )
}
