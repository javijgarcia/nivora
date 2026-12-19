import 'server-only'
import { headers } from 'next/headers'

/**
 * URL pública de la app para los enlaces de los emails de Supabase.
 * Define NEXT_PUBLIC_SITE_URL en producción. Supabase solo acepta redirecciones
 * que estén en su lista de URLs permitidas, así que un Host manipulado no sirve.
 */
export async function getSiteUrl(): Promise<string> {
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL
  if (fromEnv) return fromEnv.replace(/\/$/, '')
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}
