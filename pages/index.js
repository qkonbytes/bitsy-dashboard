import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'

export default function Home() {
  const router = useRouter()
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => router.replace(session ? '/auto' : '/login'))
  }, [])
  return <div className="ba ba-center"><div className="ba-spin" /></div>
}
