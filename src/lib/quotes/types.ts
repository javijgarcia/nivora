/** Capa de proveedores de cotizaciones: ningún código de la app depende de un proveedor concreto. */

export type QuoteProviderId = 'manual' | 'twelvedata' | 'coingecko'

export interface QuoteTarget {
  /** id del instrumento en Óbolos (para casar resultados). */
  id: string
  symbol: string
  /** Identificador del proveedor: "AAPL:NASDAQ" (Twelve Data) o "bitcoin" (CoinGecko). */
  externalId: string
  currency: string
}

export interface QuoteOk {
  id: string
  ok: true
  price: number
  /** Momento real de la cotización según el proveedor (ISO 8601 UTC). */
  asOf: string
  currency?: string
}

export interface QuoteErr {
  id: string
  ok: false
  /** Mensaje seguro para mostrar (nunca contiene claves). */
  error: string
}

export type QuoteResult = QuoteOk | QuoteErr

export type FetchLike = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

export interface ProviderContext {
  fetch: FetchLike
  /** Clave del proveedor (si hace falta). */
  apiKey?: string
  baseUrl?: string
  timeoutMs?: number
}

export interface QuoteProvider {
  id: Exclude<QuoteProviderId, 'manual'>
  /** Devuelve un resultado por objetivo, sin lanzar (los errores van en QuoteErr). */
  fetchQuotes(targets: QuoteTarget[], ctx: ProviderContext): Promise<QuoteResult[]>
}

export const DEFAULT_TIMEOUT_MS = 10_000

export function positiveNumber(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

export function secondsToIso(v: unknown): string | null {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  if (!Number.isFinite(n) || n <= 0) return null
  const d = new Date(n * 1000)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function timeoutSignal(ms?: number): AbortSignal {
  return AbortSignal.timeout(ms ?? DEFAULT_TIMEOUT_MS)
}

/** Mensaje de error sin filtrar URL ni cabeceras. */
export function safeError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'El proveedor no respondió a tiempo'
    return 'No se pudo contactar con el proveedor'
  }
  return 'Error desconocido del proveedor'
}
