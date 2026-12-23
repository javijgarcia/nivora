import { type QuoteProvider, type QuoteResult, positiveNumber, safeError, secondsToIso, timeoutSignal } from './types'

export const COINGECKO_BASE = 'https://api.coingecko.com/api/v3'

export const coingecko: QuoteProvider = {
  id: 'coingecko',
  async fetchQuotes(targets, ctx) {
    if (targets.length === 0) return []
    const base = (ctx.baseUrl ?? COINGECKO_BASE).replace(/\/$/, '')
    const ids = [...new Set(targets.map((t) => t.externalId.trim().toLowerCase()).filter(Boolean))]
    const qs = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'eur', include_last_updated_at: 'true' })
    const headers: Record<string, string> = {}
    if (ctx.apiKey) headers['x-cg-demo-api-key'] = ctx.apiKey
    try {
      const res = await ctx.fetch(`${base}/simple/price?${qs.toString()}`, { headers, signal: timeoutSignal(ctx.timeoutMs) })
      if (res.status === 429) return targets.map((t) => ({ id: t.id, ok: false as const, error: 'Límite de peticiones de CoinGecko alcanzado' }))
      if (!res.ok) return targets.map((t) => ({ id: t.id, ok: false as const, error: `CoinGecko respondió ${res.status}` }))
      const body = (await res.json()) as Record<string, { eur?: unknown; last_updated_at?: unknown }> | null
      return targets.map((t): QuoteResult => {
        const row = body && typeof body === 'object' ? body[t.externalId.trim().toLowerCase()] : undefined
        const price = positiveNumber(row?.eur)
        if (price == null) return { id: t.id, ok: false, error: 'CoinGecko no conoce este id o no devolvió precio' }
        const asOf = secondsToIso(row?.last_updated_at)
        if (!asOf) return { id: t.id, ok: false, error: 'CoinGecko no indicó la fecha de la cotización' }
        return { id: t.id, ok: true, price, asOf, currency: 'EUR' }
      })
    } catch (e) {
      const error = safeError(e)
      return targets.map((t) => ({ id: t.id, ok: false as const, error }))
    }
  },
}
