/**
 * Cálculo de deudas: periodicidad, intereses sugeridos y cuadro de amortización estimado.
 * Todo en céntimos enteros. El tipo es un TIN nominal anual en % (p. ej. 3.6).
 */
import type { Cents } from '@/lib/money'

export type DebtFrequency = 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly'

export function periodsPerYear(f: DebtFrequency): number {
  switch (f) {
    case 'weekly': return 52
    case 'biweekly': return 26
    case 'monthly': return 12
    case 'bimonthly': return 6
    case 'quarterly': return 4
    case 'semiannual': return 2
    case 'yearly': return 1
  }
}

/** Interés de un periodo sobre el capital pendiente (redondeado a céntimos). */
export function suggestInterest(outstandingCents: Cents, ratePct: number | null, f: DebtFrequency): Cents {
  if (!ratePct || ratePct <= 0 || outstandingCents <= 0) return 0
  return Math.round((outstandingCents * (ratePct / 100)) / periodsPerYear(f))
}

export interface ScheduleRow {
  n: number
  principalCents: Cents
  interestCents: Cents
  paymentCents: Cents
  balanceCents: Cents
}

export interface Schedule {
  rows: ScheduleRow[]
  totalInterestCents: Cents
  /** false si la cuota no cubre ni los intereses (la deuda nunca bajaría) o se alcanzó el tope de filas. */
  completes: boolean
}

export const MAX_SCHEDULE_ROWS = 1200

/** Cuadro estimado con cuota constante; la última cuota se ajusta para liquidar. */
export function buildSchedule(outstandingCents: Cents, ratePct: number | null, paymentCents: Cents | null, f: DebtFrequency): Schedule {
  const rows: ScheduleRow[] = []
  if (!paymentCents || paymentCents <= 0 || outstandingCents <= 0) return { rows, totalInterestCents: 0, completes: outstandingCents <= 0 }
  let bal = outstandingCents
  let totalInterest = 0
  while (bal > 0 && rows.length < MAX_SCHEDULE_ROWS) {
    const interest = suggestInterest(bal, ratePct, f)
    if (paymentCents <= interest) return { rows, totalInterestCents: totalInterest, completes: false }
    const principal = Math.min(bal, paymentCents - interest)
    bal -= principal
    totalInterest += interest
    rows.push({ n: rows.length + 1, principalCents: principal, interestCents: interest, paymentCents: principal + interest, balanceCents: bal })
  }
  return { rows, totalInterestCents: totalInterest, completes: bal === 0 }
}

/** Fecha (YYYY-MM-DD) sumando un periodo; días fuera de mes se recortan al último día del mes. */
export function addPeriod(date: string, f: DebtFrequency): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d))
  const days = f === 'weekly' ? 7 : f === 'biweekly' ? 14 : 0
  if (days) {
    dt.setUTCDate(dt.getUTCDate() + days)
    return dt.toISOString().slice(0, 10)
  }
  const months = f === 'monthly' ? 1 : f === 'bimonthly' ? 2 : f === 'quarterly' ? 3 : f === 'semiannual' ? 6 : 12
  const total = (m - 1) + months
  const ny = y + Math.floor(total / 12)
  const nm = total % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return new Date(Date.UTC(ny, nm, Math.min(d, last))).toISOString().slice(0, 10)
}

/** Fecha estimada de liquidación a partir de la próxima cuota. */
export function estimatedPayoffDate(nextDue: string | null, schedule: Schedule, f: DebtFrequency): string | null {
  if (!nextDue || !schedule.completes || schedule.rows.length === 0) return null
  let d = nextDue
  for (let i = 1; i < schedule.rows.length; i++) d = addPeriod(d, f)
  return d
}
