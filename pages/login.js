import { useState, useEffect } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'
import { homeFor } from '../lib/auto/client'

// After sign-in: a requested /auto page, else Bitsy Auto for team and partners, else the client portal.
async function destination(router) {
  const next = typeof router.query.next === 'string' && router.query.next.startsWith('/auto') ? router.query.next : null
  const home = await homeFor()
  return home === '/auto' && next ? next : home
}

export default function Login() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [forgotMode, setForgotMode] = useState(false)

  useEffect(() => {
    if (!router.isReady) return
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session) router.replace(await destination(router))
    })
  }, [router.isReady])

  const handleLogin = async (e) => {
    e?.preventDefault()
    if (!email || !password) { setError('Please enter your email and password.'); return }
    setLoading(true)
    setError('')

    const { error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      setError('Incorrect email or password. Please try again.')
      setLoading(false)
    } else {
      router.replace(await destination(router))
    }
  }

  const handleForgot = async (e) => {
    e?.preventDefault()
    if (!email) { setError('Please enter your email address first.'); return }
    setLoading(true)
    setError('')

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    })

    setLoading(false)
    if (error) {
      setError('Could not send reset email. Please try again.')
    } else {
      setInfo(`Password reset link sent to ${email}. Check your inbox.`)
      setForgotMode(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-bg" />
      <div className="login-card">
        <div className="login-logo">bitsy<span>.</span></div>
        <div className="login-tagline">Client reporting portal</div>

        {error && <div className="login-error">{error}</div>}
        {info && <div className="login-info">{info}</div>}

        {!forgotMode ? (
          <>
            <label className="login-label">Email address</label>
            <input
              className="login-input"
              type="email"
              placeholder="you@yourstore.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleLogin()}
              autoComplete="email"
            />
            <label className="login-label">Password</label>
            <input
              className="login-input"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={e => setPassword(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleLogin()}
              autoComplete="current-password"
            />
            <button className="login-btn" onClick={handleLogin} disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
            <button className="login-forgot" onClick={() => { setForgotMode(true); setError('') }}>
              Forgot your password?
            </button>
          </>
        ) : (
          <>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20 }}>
              Enter your email and we&apos;ll send you a reset link.
            </p>
            <label className="login-label">Email address</label>
            <input
              className="login-input"
              type="email"
              placeholder="you@yourstore.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="email"
            />
            <button className="login-btn" onClick={handleForgot} disabled={loading}>
              {loading ? 'Sending...' : 'Send reset link'}
            </button>
            <button className="login-forgot" onClick={() => { setForgotMode(false); setError('') }}>
              Back to sign in
            </button>
          </>
        )}
      </div>
    </div>
  )
}
