import AutoLayout from '../components/auto/AutoLayout'

// Bitsy Sales runs unchanged (public/sales-app/index.html with its own sign-in) inside the dashboard frame.
// Its server functions keep their original addresses under /api (see sales-api/).
export default function SalesPage() {
  return (
    <AutoLayout title="Sales" product="sales">
      <iframe className="ba-frame" src="/sales-app/index.html" title="Bitsy Sales" />
    </AutoLayout>
  )
}
