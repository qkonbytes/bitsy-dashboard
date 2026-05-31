import Layout from '../../components/Layout'
import { useAuth } from '../../lib/withAuth'

export default function RevShare() {
  const { client, loading, signOut } = useAuth()
  if (loading) return <div className="loading-screen"><div className="spinner" /></div>

  return (
    <Layout client={client} signOut={signOut}>
      <div className="coming-soon">
        <div className="coming-soon-icon">💰</div>
        <h2>Rev Share</h2>
        <p>Rev Share reporting is being configured for your account. Your account manager will be in touch shortly.</p>
      </div>
    </Layout>
  )
}
