/**
 * Periodos de informe. Todo en fechas ISO (AAAA-MM-DD) calculadas en UTC: son fechas de calendario,
 * sin hora, así que no dependen de la zona horaria del servidor.
 */
export type PeriodKind = 'week' | 'month' | 'quarter' | 'year' | 'custom'
export const PERIOD_KINDS: PeriodKind[] = ['week', 'month', 'quarter', 'year', 'custom']
export const PERIOD_LABELS: Record<PeriodKind, string> = { week: 'Semana', month: 'Mes', quarter: 'Trimestre', year: 'Año', custom: 'Personalizado' }
/** Rango personalizado máximo (≈ 5 años). */
export const MAX_CUSTOM_DAYS = 1830

export interface Period {
  kind: PeriodKind
  /** Primer día (incluido). */
  from: string
  /** Último día (incluido). */
  to: string
  label: string
}

const DAY = 86_400_000
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

export function parseISO(iso: string): Date {
  const m = ISO.exec(iso)
  if (!m) throw new Error(`Fecha no válida: ${iso}`)
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))
  if (d.toISOString().slice(0, 10) !== iso) throw new Error(`Fecha no válida: ${iso}`)
  return d
}
const toISO = (d: Date) => d.toISOString().slice(0, 10)
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))
export const isoAddDays = (iso: string, n: number) => toISO(new Date(parseISO(iso).getTime() + n * DAY))
export const daysBetween = (from: string, to: string) => Math.round((parseISO(to).getTime() - parseISO(from).getTime()) / DAY) + 1

const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', ...opts }).format(d)

function labelFor(kind: PeriodKind, from: string, to: string): string {
  const a = parseISO(from)
  const b = parseISO(to)
  switch (kind) {
    case 'month': {
      const s = fmt(a, { month: 'long', year: 'numeric' })
      return s.charAt(0).toUpperCase() + s.slice(1)
    }
    case 'quarter': return `T${Math.floor(a.getUTCMonth() / 3) + 1} ${a.getUTCFullYear()}`
    case 'year': return String(a.getUTCFullYear())
    default: {
      const sameYear = a.getUTCFullYear() === b.getUTCFullYear()
      const left = fmt(a, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
      return `${left} – ${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`
    }
  }
}

function calendarPeriod(kind: Exclude<PeriodKind, 'custom'>, anchor: string): Period {
  const d = parseISO(anchor)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth()
  let from: Date
  let to: Date
  if (kind === 'week') {
    const dow = (d.getUTCDay() + 6) % 7 // lunes = 0
    from = new Date(d.getTime() - dow * DAY)
    to = new Date(from.getTime() + 6 * DAY)
  } else if (kind === 'month') {
    from = utc(y, m, 1)
    to = utc(y, m + 1, 0)
  } else if (kind === 'quarter') {
    const q = Math.floor(m / 3) * 3
    from = utc(y, q, 1)
    to = utc(y, q + 3, 0)
  } else {
    from = utc(y, 0, 1)
    to = utc(y, 12, 0)
  }
  return { kind, from: toISO(from), to: toISO(to), label: labelFor(kind, toISO(from), toISO(to)) }
}

/** Normaliza un rango personalizado: ordena los extremos y lo acota a MAX_CUSTOM_DAYS. */
export function customPeriod(from: string, to: string): Period {
  let a = from
  let b = to
  if (a > b) [a, b] = [b, a]
  if (daysBetween(a, b) > MAX_CUSTOM_DAYS) a = isoAddDays(b, -(MAX_CUSTOM_DAYS - 1))
  return { kind: 'custom', from: a, to: b, label: labelFor('custom', a, b) }
}

export function resolvePeriod(kind: PeriodKind, anchor: string, custom?: { from: string; to: string } | null): Period {
  if (kind === 'custom') return custom ? customPeriod(custom.from, custom.to) : calendarPeriod('month', anchor)
  return calendarPeriod(kind, anchor)
}

/** Periodo anterior (dir = -1) o siguiente (+1) del mismo tipo. El personalizado se desplaza su propia duración. */
export function shiftPeriod(p: Period, dir: -1 | 1): Period {
  if (p.kind === 'custom') {
    const len = daysBetween(p.from, p.to)
    return customPeriod(isoAddDays(p.from, dir * len), isoAddDays(p.to, dir * len))
  }
  const d = parseISO(p.from)
  const step = { week: 7 * DAY, month: 0, quarter: 0, year: 0 }[p.kind]
  if (p.kind === 'week') return calendarPeriod('week', toISO(new Date(d.getTime() + dir * step)))
  const months = p.kind === 'month' ? 1 : p.kind === 'quarter' ? 3 : 12
  return calendarPeriod(p.kind, toISO(utc(d.getUTCFullYear(), d.getUTCMonth() + dir * months, 1)))
}

export const previousPeriod = (p: Period) => shiftPeriod(p, -1)

/** ¿El periodo ya ha empezado? (no se navega a periodos futuros enteros). */
export const isFuture = (p: Period, today: string) => p.from > today
