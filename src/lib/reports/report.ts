import { formatPercent } from '@/lib/net-worth'
import { daysBetween, type Period } from './period'

/** Solo lo que el informe necesita de un movimiento. Los traspasos no son ingreso ni gasto y se excluyen. */
export interface ReportTx {
  type: 'income' | 'expense' | 'transfer'
  amountCents: number
  categoryId: string | null
}
export interface CategoryLite {
  id: string
  name: string
  color: string | null
  parent_id: string | null
}

export interface Totals {
  incomeCents: number
  expenseCents: number
  balanceCents: number
  /** balance / ingresos en %. null si no hay ingresos (no se puede calcular). */
  savingsRatePct: number | null
  count: number
}
export interface Delta {
  cur: number
  prev: number
  deltaCents: number
  /** null si el periodo anterior era 0. */
  deltaPct: number | null
}
export interface CategoryLine {
  key: string
  name: string
  color: string | null
  cents: number
  sharePct: number
  prevCents: number
  deltaCents: number
  deltaPct: number | null
}
export interface Report {
  period: Period
  previous: Period
  totals: Totals
  prevTotals: Totals
  incomeDelta: Delta
  expenseDelta: Delta
  balanceDelta: Delta
  expenseByCategory: CategoryLine[]
  incomeByCategory: CategoryLine[]
  days: number
  avgDailyExpenseCents: number
}

export function sumTotals(txs: ReportTx[]): Totals {
  let income = 0
  let expense = 0
  let count = 0
  for (const t of txs) {
    if (t.type === 'income') income += t.amountCents
    else if (t.type === 'expense') expense += t.amountCents
    else continue
    count++
  }
  const balance = income - expense
  return { incomeCents: income, expenseCents: expense, balanceCents: balance, savingsRatePct: income > 0 ? (balance / income) * 100 : null, count }
}

export function makeDelta(cur: number, prev: number): Delta {
  return { cur, prev, deltaCents: cur - prev, deltaPct: prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100 }
}

/** Categoría raíz (las subcategorías se agrupan bajo su categoría principal). */
export function rootOf(id: string, byId: Map<string, CategoryLite>): CategoryLite | null {
  let cur = byId.get(id) ?? null
  for (let i = 0; i < 6 && cur?.parent_id; i++) cur = byId.get(cur.parent_id) ?? cur
  return cur
}

function byCategory(txs: ReportTx[], type: 'income' | 'expense', prevTxs: ReportTx[], cats: CategoryLite[]): CategoryLine[] {
  const byId = new Map(cats.map((c) => [c.id, c]))
  const acc = (list: ReportTx[]) => {
    const m = new Map<string, { name: string; color: string | null; cents: number }>()
    for (const t of list) {
      if (t.type !== type) continue
      const root = t.categoryId ? rootOf(t.categoryId, byId) : null
      const key = root?.id ?? 'none'
      const cur = m.get(key) ?? { name: root?.name ?? 'Sin categoría', color: root?.color ?? null, cents: 0 }
      cur.cents += t.amountCents
      m.set(key, cur)
    }
    return m
  }
  const now = acc(txs)
  const before = acc(prevTxs)
  const total = [...now.values()].reduce((s, v) => s + v.cents, 0)
  const keys = new Set([...now.keys(), ...before.keys()])
  return [...keys]
    .map((key) => {
      const a = now.get(key)
      const b = before.get(key)
      const cents = a?.cents ?? 0
      const prevCents = b?.cents ?? 0
      return {
        key,
        name: (a ?? b)!.name,
        color: (a ?? b)!.color,
        cents,
        sharePct: total > 0 ? (cents / total) * 100 : 0,
        prevCents,
        deltaCents: cents - prevCents,
        deltaPct: prevCents === 0 ? null : ((cents - prevCents) / prevCents) * 100,
      }
    })
    .sort((x, y) => y.cents - x.cents || y.prevCents - x.prevCents || x.name.localeCompare(y.name, 'es'))
}

export function buildReport(period: Period, previous: Period, txs: ReportTx[], prevTxs: ReportTx[], categories: CategoryLite[]): Report {
  const totals = sumTotals(txs)
  const prevTotals = sumTotals(prevTxs)
  const days = daysBetween(period.from, period.to)
  return {
    period,
    previous,
    totals,
    prevTotals,
    incomeDelta: makeDelta(totals.incomeCents, prevTotals.incomeCents),
    expenseDelta: makeDelta(totals.expenseCents, prevTotals.expenseCents),
    balanceDelta: makeDelta(totals.balanceCents, prevTotals.balanceCents),
    expenseByCategory: byCategory(txs, 'expense', prevTxs, categories),
    incomeByCategory: byCategory(txs, 'income', prevTxs, categories),
    days,
    avgDailyExpenseCents: Math.round(totals.expenseCents / days),
  }
}

export const pct = (v: number | null, digits = 1) => (v === null ? '—' : `${formatPercent(v, digits)}`)
