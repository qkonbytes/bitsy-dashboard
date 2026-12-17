import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { supabase } from './supabaseClient'
import { homeFor } from './auto/client'

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'dieter@qkonbytes.com'

export function useAuth() {
  const [user, setUser] = useState(null)
  const [client, setClient] = useState(null)
  const [loading, setLoading] = useState(true)
  const router = useRouter()

  useEffect(() => {
    // Get current session
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) {
        router.replace('/login')
        return
      }

      setUser(session.user)

      // Fetch matching client row
      const { data, error } = await supabase
        .from('Clients')
        .select('*')
        .eq('id', session.user.id)
        .single()

      if (error || !data) {
        // If no client row, still allow admin
        if (session.user.email === ADMIN_EMAIL) {
          setClient({ full_name: 'Dieter', company_name: 'Bitsy', email: ADMIN_EMAIL, role: 'admin' })
        } else {
          router.replace((await homeFor()) === '/auto' ? '/auto' : '/login')
          return
        }
      } else {
        setClient({ ...data, role: session.user.email === ADMIN_EMAIL ? 'admin' : 'client' })
      }

      setLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace('/login')
    })

    return () => subscription.unsubscribe()
  }, [])

  const signOut = async () => {
    await supabase.auth.signOut()
    router.replace('/login')
  }

  return { user, client, loading, signOut, isAdmin: user?.email === ADMIN_EMAIL }
}
