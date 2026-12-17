import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'
import { homeFor } from '../lib/auto/client'

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session) router.replace(await homeFor())
      else router.replace('/login')
    })
  }, [])

  return (
    <div className="loading-screen">
      <div className="spinner" />
    </div>
  )
}
