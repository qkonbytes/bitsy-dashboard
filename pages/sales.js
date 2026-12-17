import AutoLayout from '../components/auto/AutoLayout'

// The Sales tab shows the live Bitsy Sales app (its own Vercel project, sign-in, cron and webhooks), unchanged.
// Set NEXT_PUBLIC_SALES_APP_URL in Vercel to point it somewhere else.
const SALES_URL = (process.env.NEXT_PUBLIC_SALES_APP_URL || 'https://bitsy-sales.com').trim()

export default function SalesPage() {
  return (
    <AutoLayout title="Sales" product="sales">
      <iframe className="ba-frame" src={SALES_URL} title="Bitsy Sales" allow="clipboard-write; payment" />
    </AutoLayout>
  )
}
