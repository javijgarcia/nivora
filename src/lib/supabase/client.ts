import { createBrowserClient } from '@supabase/ssr'
import { getSupabaseEnv } from './env'

let client: ReturnType<typeof createBrowserClient> | undefined

/** Cliente de Supabase para el navegador (singleton). Usa solo la clave pública; RLS protege los datos. */
export function getBrowserSupabase() {
  if (!client) {
    const { url, key } = getSupabaseEnv()
    client = createBrowserClient(url, key)
  }
  return client
}
