import { type FetchLike, positiveNumber, safeError, timeoutSignal } from './types'

export const FX_BASE = 'https://api.frankfurter.dev'

export interface FxOk { currency: string; ok: true; eurPerUnit: number; asOf: string }
export interface FxErr { currency: string; ok: false; error: string }
export type FxResult = FxOk | FxErr

/**
 * Frankfurter (BCE, sin clave) devuelve "unidades de divisa por 1 EUR". NIVORA guarda EUR por 1 unidad.
 * ⚠ El formato v2 no está verificado contra la API real: el parser es tolerante y acepta
 *   (a) v1: { date, rates: { USD: 1.08 } }  (b) v2: [{ date, base, quote, rate }] o { rates: {...} }.
 */
export function parseFrankfurter(body: unknown, currencies: string[]): Map<string, { perEur: number; date: string | null }> {
  const out = new Map<string, { perEur: number; date: string | null }>()
  const put = (cur: unknown, rate: unknown, date: unknown) => {
    const c = typeof cur === 'string' ? cur.toUpperCase() : ''
    const r = positiveNumber(rate)
    if (c && r != null && currencies.includes(c)) out.set(c, { perEur: r, date: typeof date === 'string' ? date : null })
  }
  if (Array.isArray(body)) {
    for (const row of body) {
      if (row && typeof row === 'object') {
        const r = row as Record<string, unknown>
        if (r.base === undefined || String(r.base).toUpperCase() === 'EUR') put(r.quote, r.rate, r.date)
      }
    }
  } else if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    const rates = b.rates
    if (rates && typeof rates === 'object' && !Array.isArray(rates)) {
      for (const [k, v] of Object.entries(rates as Record<string, unknown>)) put(k, v, b.date)
    } else if (Array.isArray(rates)) {
      for (const row of rates) if (row && typeof row === 'object') put((row as Record<string, unknown>).quote, (row as Record<string, unknown>).rate, (row as Record<string, unknown>).date ?? b.date)
    }
  }
  return out
}

export async function fetchFxRates(currencies: string[], opts: { fetch: FetchLike; baseUrl?: string; timeoutMs?: number }): Promise<FxResult[]> {
  const list = [...new Set(currencies.map((c) => c.toUpperCase()).filter((c) => c && c !== 'EUR'))]
  if (list.length === 0) return []
  const base = (opts.baseUrl ?? FX_BASE).replace(/\/$/, '')
  const urls = [`${base}/v2/rates?base=EUR&quotes=${list.join(',')}`, `${base}/v1/latest?base=EUR&symbols=${list.join(',')}`]
  let lastError = 'No se pudo obtener el tipo de cambio'
  for (const url of urls) {
    try {
      const res = await opts.fetch(url, { signal: timeoutSignal(opts.timeoutMs) })
      if (!res.ok) { lastError = `Frankfurter respondió ${res.status}`; continue }
      const parsed = parseFrankfurter(await res.json(), list)
      if (parsed.size === 0) { lastError = 'Respuesta de Frankfurter no reconocida'; continue }
      return list.map((currency): FxResult => {
        const p = parsed.get(currency)
        if (!p) return { currency, ok: false, error: `Sin tipo de cambio para ${currency}` }
        const asOf = p.date && !Number.isNaN(Date.parse(p.date)) ? new Date(`${p.date.slice(0, 10)}T00:00:00Z`).toISOString() : null
        if (!asOf) return { currency, ok: false, error: 'Frankfurter no indicó la fecha' }
        return { currency, ok: true, eurPerUnit: Math.round((1 / p.perEur) * 1e8) / 1e8, asOf }
      })
    } catch (e) {
      lastError = safeError(e)
    }
  }
  return list.map((currency) => ({ currency, ok: false as const, error: lastError }))
}
