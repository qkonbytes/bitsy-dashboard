// Light / dark theme, chosen per person and kept in this browser.
import { useEffect, useState } from 'react'

const KEY = 'bitsy.theme'
export const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match system']]

export function storedTheme() {
  try { const v = localStorage.getItem(KEY); return ['light', 'dark', 'system'].includes(v) ? v : 'system' } catch { return 'system' }
}
const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
export const resolve = (mode) => (mode === 'dark' || (mode === 'system' && systemDark()) ? 'dark' : 'light')
export function applyTheme(mode) {
  document.documentElement.dataset.theme = resolve(mode)
  window.dispatchEvent(new Event('bitsy-theme'))
}

// Current choice and the theme actually shown; setMode saves and applies it.
export function useTheme() {
  const [mode, setModeState] = useState('system')
  const [shown, setShown] = useState('light')
  useEffect(() => {
    const m = storedTheme(); setModeState(m); setShown(resolve(m))
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const onSystem = () => { if (storedTheme() === 'system') applyTheme('system') }
    const onApplied = () => setShown(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
    mq?.addEventListener?.('change', onSystem)
    window.addEventListener('bitsy-theme', onApplied)
    return () => { mq?.removeEventListener?.('change', onSystem); window.removeEventListener('bitsy-theme', onApplied) }
  }, [])
  const setMode = (m) => {
    try { localStorage.setItem(KEY, m) } catch { /* private mode: still applies for this visit */ }
    setModeState(m); applyTheme(m)
  }
  return { mode, setMode, shown }
}
