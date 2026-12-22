import { addMonthsISO, daysBetween } from './calendar'

export interface GoalInput {
  targetCents: number
  savedCents: number
  deadline: string | null
  today: string
  /** Aportaciones netas (con signo) en céntimos, con su fecha. */
  contributions: { occurredOn: string; cents: number }[]
}

export interface GoalMetrics {
  percent: number
  remainingCents: number
  done: boolean
  /** Meses que quedan hasta la fecha límite (≥ 1 mientras falte dinero). null sin fecha límite. */
  monthsLeft: number | null
  deadlinePassed: boolean
  /** Ahorro mensual necesario para llegar a la fecha límite. null sin fecha límite o ya cumplido. */
  monthlyNeededCents: number | null
  /** Ritmo medio de los últimos 90 días (céntimos/mes). */
  recentMonthlyCents: number
  /** Fecha estimada si se mantiene el ritmo de los últimos 90 días. null si no hay ritmo positivo. */
  estimatedDate: string | null
}

const MAX_MONTHS = 1200

export function monthsLeft(today: string, deadline: string): number {
  return Math.max(1, Math.ceil(daysBetween(today, deadline) / 30.4375))
}

export function goalMetrics(i: GoalInput): GoalMetrics {
  const remaining = Math.max(0, i.targetCents - i.savedCents)
  const done = remaining === 0
  const percent = i.targetCents > 0 ? Math.min(100, Math.max(0, (i.savedCents * 100) / i.targetCents)) : 0
  const passed = i.deadline !== null && i.deadline < i.today
  const ml = i.deadline === null ? null : passed ? 1 : monthsLeft(i.today, i.deadline)

  const since = addMonthsISO(i.today, -3)
  const net = i.contributions.filter((c) => c.occurredOn > since && c.occurredOn <= i.today).reduce((a, c) => a + c.cents, 0)
  const recent = Math.round(net / 3)

  let estimatedDate: string | null = null
  if (!done && recent > 0) {
    const months = Math.ceil(remaining / recent)
    if (months <= MAX_MONTHS) estimatedDate = addMonthsISO(i.today, months)
  }
  return {
    percent,
    remainingCents: remaining,
    done,
    monthsLeft: ml,
    deadlinePassed: passed && !done,
    monthlyNeededCents: done || ml === null ? null : Math.ceil(remaining / ml),
    recentMonthlyCents: recent,
    estimatedDate,
  }
}

/** Simulador: «si ahorro X al mes, ¿cuándo llego?» */
export function simulateMonthly(remainingCents: number, monthlyCents: number, today: string): { months: number; date: string } | null {
  if (remainingCents <= 0) return { months: 0, date: today }
  if (!Number.isFinite(monthlyCents) || monthlyCents <= 0) return null
  const months = Math.ceil(remainingCents / monthlyCents)
  if (months > MAX_MONTHS) return null
  return { months, date: addMonthsISO(today, months) }
}

/** Simulador: «si quiero llegar en N meses, ¿cuánto al mes?» */
export function simulateMonths(remainingCents: number, months: number): number | null {
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) return null
  return Math.ceil(Math.max(0, remainingCents) / months)
}
