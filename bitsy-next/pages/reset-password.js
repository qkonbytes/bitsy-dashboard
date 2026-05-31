import { useState, useEffect } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'

export default function ResetPassword() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    // Supabase puts the token in the URL hash — the client handles it automatically
    supabase.auth.onAuthStateChange(async (event) => {
      if (event === 'PASSWORD_RECOVERY') {
        // User is now in recovery mode, they can set a new password
      }
    })
  }, [])

  const handleReset = async () => {
    if (!password || password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }

    setLoading(true)
    setError('')

    const { error } = await supabase.auth.updateUser({ password })

    setLoading(false)
    if (error) {
      setError(error.message)
    } else {
      setSuccess(true)
      setTimeout(() => router.replace('/login'), 3000)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-bg" />
      <div className="login-card">
        <div className="login-logo">bitsy<span>.</span></div>
        <div className="login-tagline">Set a new password</div>

        {error && <div className="login-error">{error}</div>}

        {success ? (
          <div className="login-info">Password updated. Redirecting to login...</div>
        ) : (
          <>
            <label className="login-label">New Password</label>
            <input className="login-input" type="password" placeholder="Min 8 characters" value={password} onChange={e => setPassword(e.target.value)} />
            <label className="login-label">Confirm Password</label>
            <input className="login-input" type="password" placeholder="Repeat password" value={confirm} onChange={e => setConfirm(e.target.value)} />
            <button className="login-btn" onClick={handleReset} disabled={loading}>
              {loading ? 'Updating...' : 'Set new password'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
