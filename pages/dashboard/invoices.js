import Layout from '../../components/Layout'
import { fmt } from '../../components/StatCard'
import { useAuth } from '../../lib/withAuth'

const mockInvoices = {
  summary: { outstanding: 8420, overdue: 2100, paidThisMonth: 6800 },
  invoices: [
    { id:'INV-00041', date:'2025-05-01', due:'2025-06-01', description:'Retainer — May 2025',                amount:4200, status:'sent'    },
    { id:'INV-00040', date:'2025-05-01', due:'2025-06-01', description:'Google Ads Management — May 2025', amount:2220, status:'sent'    },
    { id:'INV-00038', date:'2025-04-01', due:'2025-05-01', description:'Meta Ads Management — April 2025', amount:2100, status:'overdue' },
    { id:'INV-00036', date:'2025-04-01', due:'2025-04-28', description:'Retainer — April 2025',            amount:4200, status:'paid'    },
    { id:'INV-00034', date:'2025-04-01', due:'2025-04-28', description:'Google Ads Management — April',    amount:2600, status:'paid'    },
    { id:'INV-00031', date:'2025-03-01', due:'2025-03-29', description:'Retainer — March 2025',            amount:4200, status:'paid'    },
    { id:'INV-00029', date:'2025-03-01', due:'2025-03-29', description:'Meta Ads Management — March',      amount:1980, status:'paid'    },
  ],
}

export default function Invoices() {
  const { client, loading, signOut } = useAuth()

  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  const { summary, invoices } = mockInvoices

  return (
    <Layout client={client} signOut={signOut}>
      <div className="invoice-summary">
        <div className="chart-card">
          <div className="inv-sum-label">Outstanding</div>
          <div className="inv-sum-value">{fmt(summary.outstanding, 'currency')}</div>
        </div>
        <div className="chart-card">
          <div className="inv-sum-label">Overdue</div>
          <div className="inv-sum-value red">{fmt(summary.overdue, 'currency')}</div>
        </div>
        <div className="chart-card">
          <div className="inv-sum-label">Paid This Month</div>
          <div className="inv-sum-value green">{fmt(summary.paidThisMonth, 'currency')}</div>
        </div>
      </div>

      <div className="chart-card">
        <div className="card-title">Invoice History</div>
        <table className="data-table">
          <thead>
            <tr><th>Invoice</th><th>Description</th><th>Date</th><th>Due / Paid</th><th>Amount</th><th>Status</th></tr>
          </thead>
          <tbody>
            {invoices.map(inv => (
              <tr key={inv.id}>
                <td style={{ fontWeight: 600, color: 'var(--accent)' }}>{inv.id}</td>
                <td>{inv.description}</td>
                <td style={{ color: 'var(--text-muted)' }}>{inv.date}</td>
                <td style={{ color: 'var(--text-muted)' }}>{inv.due}</td>
                <td style={{ fontWeight: 500 }}>{fmt(inv.amount, 'currency')}</td>
                <td><span className={`badge badge-${inv.status}`}>{inv.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  )
}
