import type { BudgetTone } from '@/lib/planning/budget'

export const TONE_BAR: Record<BudgetTone, string> = { ok: 'bg-income', mid: 'bg-brand', high: 'bg-accent', over: 'bg-expense' }
export const TONE_TEXT: Record<BudgetTone, string> = { ok: 'Dentro del presupuesto', mid: 'Has gastado la mitad', high: 'Cerca del límite', over: 'Presupuesto superado' }
