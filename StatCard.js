export function fmt(value, format) {
  if (format === 'currency') return 'R ' + Number(value).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (format === 'multiplier') return Number(value).toFixed(2) + 'x'
  if (format === 'percentage') return Number(value).toFixed(2) + '%'
  if (format === 'number') return Number(value).toLocaleString('en-ZA')
  return value
}

export default function StatCard({ label, value, format, change, changeDirection }) {
  const arrow = changeDirection === 'up' ? '↑' : '↓'
  return (
    <div className="kpi-card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{fmt(value, format)}</div>
      {change !== undefined && (
        <span className={`kpi-change ${changeDirection}`}>
          {arrow} {Math.abs(change)}%
        </span>
      )}
    </div>
  )
}
