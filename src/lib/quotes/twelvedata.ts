import { type QuoteProvider, type QuoteResult, type QuoteTarget, type ProviderContext, positiveNumber, safeError, secondsToIso, timeoutSignal } from './types'

export const TWELVEDATA_BASE = 'https://api.twelvedata.com'

/** externalId "AAPL:NASDAQ" → símbolo + bolsa (la bolsa es opcional: "AAPL"). */
export function splitExternalId(externalId: string): { symbol: string; exchange: string | null } {
  const [symbol, exchange] = externalId.split(':')
  return { symbol: (symbol ?? '').trim(), exchange: exchange?.trim() || null }
}

async function one(t: QuoteTarget, ctx: ProviderContext): Promise<QuoteResult> {
  if (!ctx.apiKey) return { id: t.id, ok: false, error: 'Falta TWELVEDATA_API_KEY en el servidor' }
  const { symbol, exchange } = splitExternalId(t.externalId)
  if (!symbol) return { id: t.id, ok: false, error: 'Identificador de Twelve Data vacío' }
  const base = (ctx.baseUrl ?? TWELVEDATA_BASE).replace(/\/$/, '')
  const qs = new URLSearchParams({ symbol })
  if (exchange) qs.set('exchange', exchange)
  try {
    const res = await ctx.fetch(`${base}/quote?${qs.toString()}`, {
      headers: { Authorization: `apikey ${ctx.apiKey}` },
      signal: timeoutSignal(ctx.timeoutMs),
    })
    if (res.status === 429) return { id: t.id, ok: false, error: 'Límite de peticiones de Twelve Data alcanzado' }
    const body = (await res.json()) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return { id: t.id, ok: false, error: 'Respuesta no válida de Twelve Data' }
    if (body.status === 'error' || body.code != null) {
      const code = Number(body.code)
      if (code === 429) return { id: t.id, ok: false, error: 'Límite de peticiones de Twelve Data alcanzado' }
      if (code === 401 || code === 403) return { id: t.id, ok: false, error: 'Twelve Data rechazó la clave o el plan no cubre este valor' }
      if (code === 404) return { id: t.id, ok: false, error: 'Valor no encontrado en Twelve Data' }
      return { id: t.id, ok: false, error: 'Twelve Data no devolvió cotización para este valor' }
    }
    if (!res.ok) return { id: t.id, ok: false, error: `Twelve Data respondió ${res.status}` }
    const price = positiveNumber(body.close) ?? positiveNumber(body.price)
    if (price == null) return { id: t.id, ok: false, error: 'Twelve Data no devolvió un precio válido' }
    const asOf = secondsToIso(body.timestamp) ?? (typeof body.datetime === 'string' && !Number.isNaN(Date.parse(body.datetime)) ? new Date(body.datetime).toISOString() : null)
    if (!asOf) return { id: t.id, ok: false, error: 'Twelve Data no indicó la fecha de la cotización' } // nunca inventamos la hora
    const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : undefined
    if (currency && currency !== t.currency.toUpperCase()) {
      return { id: t.id, ok: false, error: `La divisa del proveedor (${currency}) no coincide con la del valor (${t.currency})` }
    }
    return { id: t.id, ok: true, price, asOf, currency }
  } catch (e) {
    return { id: t.id, ok: false, error: safeError(e) }
  }
}

export const twelvedata: QuoteProvider = {
  id: 'twelvedata',
  async fetchQuotes(targets, ctx) {
    // Secuencial: el plan gratuito limita a 8 créditos/minuto.
    const out: QuoteResult[] = []
    for (const t of targets) out.push(await one(t, ctx))
    return out
  },
}
