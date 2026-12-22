export type BudgetTone = 'ok' | 'mid' | 'high' | 'over'

export interface BudgetProgress {
  percent: number
  remainingCents: number
  tone: BudgetTone
  /** Umbrales personalizados ya alcanzados (ascendente). */
  reached: number[]
  /** Mayor umbral alcanzado, para el aviso. */
  alert: number | null
}

/** Bandas visuales fijas (50 / 80 / 100 %) y alertas con los umbrales de la persona. Enteros: sin coma flotante en el dinero. */
export function budgetProgress(spentCents: number, amountCents: number, thresholds: number[]): BudgetProgress {
  const percent = amountCents > 0 ? (spentCents * 100) / amountCents : 0
  const reached = [...thresholds].sort((a, b) => a - b).filter((t) => percent >= t)
  const tone: BudgetTone = percent >= 100 ? 'over' : percent >= 80 ? 'high' : percent >= 50 ? 'mid' : 'ok'
  return { percent, remainingCents: amountCents - spentCents, tone, reached, alert: reached.at(-1) ?? null }
}
