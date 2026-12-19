import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { getSupabaseEnv } from './env'

/** Cliente de Supabase para Server Components, Server Actions y Route Handlers. */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies()
  const { url, key } = getSupabaseEnv()
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Llamado desde un Server Component (solo lectura): el proxy ya refresca la sesión.
        }
      },
    },
  })
}

/** Usuario verificado contra el servidor de Auth (no se confía en la cookie sin validar). Deduplicado por petición. */
export const getCurrentUser = cache(async () => {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return null
  return data.user
})
