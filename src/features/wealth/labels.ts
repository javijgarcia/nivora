import type { DebtFrequencyDb, DebtKind, InstrumentKind, QuoteProviderId } from '@/types/db'

export const DEBT_KIND_LABEL: Record<DebtKind, string> = {
  personal_loan: 'Préstamo personal',
  mortgage: 'Hipoteca',
  private: 'Deuda con una persona',
  financing: 'Financiación',
  card: 'Tarjeta pendiente',
  other: 'Otra deuda',
}
export const FREQ_LABEL: Record<DebtFrequencyDb, string> = {
  weekly: 'Semanal', biweekly: 'Quincenal', monthly: 'Mensual', bimonthly: 'Bimestral', quarterly: 'Trimestral', semiannual: 'Semestral', yearly: 'Anual',
}
export const KIND_LABEL: Record<InstrumentKind, string> = { stock: 'Acción', crypto: 'Cripto', fund: 'Fondo' }
export const PROVIDER_LABEL: Record<QuoteProviderId, string> = { manual: 'Manual', twelvedata: 'Twelve Data', coingecko: 'CoinGecko' }

export function fmtDateTime(iso: string | null): string {
  if (!iso) return 'sin datos'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'sin datos'
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }).format(d)
}
export function fmtDay(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d)
}
export function fmtQty(q: string): string {
  const [i = '0', f] = q.split('.')
  return `${Number(i).toLocaleString('es-ES')}${f ? ',' + f : ''}`
}
export function fmtPct(p: number | null): string {
  if (p == null) return '—'
  return `${p > 0 ? '+' : ''}${p.toFixed(2).replace('.', ',')} %`
}
