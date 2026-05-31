import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) router.replace('/dashboard/overview')
      else router.replace('/login')
    })
  }, [])

  return (
    <div className="loading-screen">
      <div className="spinner" />
    </div>
  )
}
