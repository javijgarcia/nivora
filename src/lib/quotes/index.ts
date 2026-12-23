import 'server-only'
import { coingecko } from './coingecko'
import { fetchFxRates } from './fx'
import { twelvedata } from './twelvedata'
import type { FetchLike, QuoteProvider, QuoteProviderId } from './types'

export * from './types'

const providers: Record<Exclude<QuoteProviderId, 'manual'>, QuoteProvider> = { twelvedata, coingecko }

export interface ProviderStatus { id: QuoteProviderId; configured: boolean; needsKey: boolean }

/** Claves y URLs SOLO desde variables de entorno del servidor (nunca NEXT_PUBLIC_). */
export function providerConfig(id: Exclude<QuoteProviderId, 'manual'>) {
  if (id === 'twelvedata') return { apiKey: process.env.TWELVEDATA_API_KEY || undefined, baseUrl: process.env.TWELVEDATA_BASE_URL || undefined }
  return { apiKey: process.env.COINGECKO_API_KEY || undefined, baseUrl: process.env.COINGECKO_BASE_URL || undefined }
}

export function providerStatuses(): ProviderStatus[] {
  return [
    { id: 'manual', configured: true, needsKey: false },
    { id: 'twelvedata', configured: !!providerConfig('twelvedata').apiKey, needsKey: true },
    { id: 'coingecko', configured: true, needsKey: false }, // funciona sin clave (límites bajos)
  ]
}

export function getProvider(id: Exclude<QuoteProviderId, 'manual'>): QuoteProvider {
  return providers[id]
}

export const realFetch: FetchLike = (input, init) => fetch(input, { ...init, cache: 'no-store' })

export function fxConfig() {
  return { baseUrl: process.env.FX_BASE_URL || undefined }
}
export { fetchFxRates }
