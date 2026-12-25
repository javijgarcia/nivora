import { isValidISODate } from '@/lib/dates'
import { PERIOD_KINDS, resolvePeriod, type Period, type PeriodKind } from '@/lib/reports/period'

export interface ReportSearchParams { period?: string; date?: string; from?: string; to?: string }

/** Parámetros de la URL → periodo, con valores por defecto seguros (nunca lanza). */
export function periodFromParams(sp: ReportSearchParams, today: string): Period {
  const kind: PeriodKind = (PERIOD_KINDS as string[]).includes(sp.period ?? '') ? (sp.period as PeriodKind) : 'month'
  const anchor = sp.date && isValidISODate(sp.date) ? sp.date : today
  const custom = sp.from && sp.to && isValidISODate(sp.from) && isValidISODate(sp.to) ? { from: sp.from, to: sp.to } : null
  return resolvePeriod(kind === 'custom' && !custom ? 'month' : kind, anchor, custom)
}

export function periodHref(p: Period, base = '/reports'): string {
  return p.kind === 'custom' ? `${base}?period=custom&from=${p.from}&to=${p.to}` : `${base}?period=${p.kind}&date=${p.from}`
}
