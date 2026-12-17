import AutoLayout, { BRIDGE_URL } from '../components/auto/AutoLayout'

// The Bridge tab shows the live Bitsy Bridge app (its own Vercel project and sign-in), unchanged.
export default function BridgePage() {
  return (
    <AutoLayout title="Bridge" product="bridge">
      <iframe className="ba-frame" src={BRIDGE_URL} title="Bitsy Bridge" allow="clipboard-write" />
    </AutoLayout>
  )
}
