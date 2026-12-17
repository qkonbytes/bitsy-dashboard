import { useEffect, useRef, useState } from 'react'
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip } from 'chart.js'
import { Bar } from 'react-chartjs-2'
import { kf, fmt, pc } from '../../lib/auto/client'
import { useTheme } from '../../lib/theme'

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip)

export function Kpis({ items }) {
  return <div className="ba-kpis">{items.filter(Boolean).map(([l, v, s], i) => <div key={i}><span>{l}</span><b>{v}</b>{s ? <small>{s}</small> : null}</div>)}</div>
}

export function Bars({ rows, total, numbered }) {
  if (!rows?.length) return <p className="ba-empty">No data yet.</p>
  const max = Math.max(1, ...rows.map((r) => Number(r[1])))
  return (
    <ol className="ba-bars">
      {rows.map(([name, v], i) => (
        <li key={name + i}>
          <span className="bn" title={name}>{numbered ? <em>{i + 1}</em> : null}{name}</span>
          <span className="bt"><i style={{ width: `${(Number(v) / max) * 100}%` }} /></span>
          <span className="bv">{kf(v)}{total ? <small> {pc(Number(v) / total)}</small> : null}</span>
        </li>
      ))}
    </ol>
  )
}

// Bar chart; `ghost` adds dashed "projected" bars stacked on top.
export function CallsChart({ labels, actual, ghost, height = 240, unit = 'calls', titles }) {
  const dark = useTheme().shown === 'dark'
  const tick = dark ? '#97a3bd' : '#6b7280', grid = dark ? '#22304d' : '#e9ecf2', bar = dark ? '#3d7bff' : '#0055FF'
  const data = {
    labels,
    datasets: [
      { label: 'Actual', data: actual, backgroundColor: bar, borderRadius: 3, stack: 's' },
      ...(ghost ? [{ label: 'Projected', data: ghost, backgroundColor: dark ? 'rgba(61,123,255,.18)' : 'rgba(0,85,255,.12)', borderColor: bar, borderWidth: 1, borderDash: [3, 2], borderRadius: 3, stack: 's' }] : []),
    ],
  }
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false,
    plugins: { legend: { display: false }, tooltip: { callbacks: { title: (it) => titles ? titles[it[0].dataIndex] : it[0].label, label: (it) => `${it.dataset.label}: ${fmt(it.raw)} ${unit}` } } },
    scales: { x: { stacked: true, grid: { display: false }, ticks: { autoSkip: true, maxRotation: 0, color: tick } },
              y: { stacked: true, beginAtZero: true, ticks: { callback: (v) => kf(v), color: tick }, grid: { color: grid } } },
  }
  return <div style={{ height }}><Bar key={dark ? 'd' : 'l'} data={data} options={options} /></div>
}

export function Legend({ projected = true }) {
  return <div className="ba-legend"><span><i />Actual</span>{projected && <span><i className="o" />Projected</span>}</div>
}

export function Pill({ status }) {
  const s = String(status || '')
  return <span className={`ba-pill ${s}`}>{s ? s[0].toUpperCase() + s.slice(1) : '—'}</span>
}

export function Code({ code }) {
  return <span className={`ba-pill ${code >= 500 ? 'e5' : 'e4'}`}>{code ?? '—'}</span>
}

export function Meter({ value, max }) {
  const q = max ? value / max : 0
  return <div className="ba-q"><div className="bt"><i className={q > 1 ? 'over' : ''} style={{ width: `${Math.min(100, q * 100)}%` }} /></div><span className={q > 1 ? 'dn' : ''}>{max ? pc(q, 0) : '—'}</span></div>
}

export function useToast() {
  const [msg, setMsg] = useState(null)
  const t = useRef()
  useEffect(() => () => clearTimeout(t.current), [])
  const show = (m) => { setMsg(m); clearTimeout(t.current); t.current = setTimeout(() => setMsg(null), 3000) }
  return [show, msg ? <div className="ba-toast" role="status">{msg}</div> : null]
}

export function Loading() { return <div className="ba-center" style={{ minHeight: 300 }}><div className="ba-spin" /></div> }
export function ErrorBox({ error, onRetry }) {
  return <div className="ba-alert"><b>Couldn&apos;t load this.</b> {error} {onRetry && <button className="ba-btn sm" onClick={onRetry}>Try again</button>}</div>
}
