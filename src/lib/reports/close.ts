import { formatCents } from '@/lib/money'
import { formatPercent } from '@/lib/net-worth'
import type { Report } from './report'

/** Una categoría "sube" si el gasto crece al menos 20 € Y al menos un 10 % (o no existía antes). */
export const RISE_MIN_CENTS = 2000
export const RISE_MIN_PCT = 10

export interface Highlight {
  id: string
  tone: 'good' | 'neutral' | 'warn'
  text: string
}
export interface CloseInput {
  report: Report
  /** Etiqueta del mes anterior, p. ej. "noviembre". */
  prevLabel: string
  /** Patrimonio al cierre del mes anterior y al cierre de este (null si no hay datos). */
  netWorth: { startCents: number | null; endCents: number | null }
  /** Aportaciones netas por objetivo en el mes. */
  goals: { name: string; contributedCents: number }[]
}

const eur = (c: number) => formatCents(c)
const signed = (c: number) => formatCents(c, { signed: true })
const pctText = (v: number) => `${formatPercent(Math.abs(v), 0)}`

/**
 * Cierre mensual. REGLA: cada frase sale de un cálculo real sobre los datos del mes.
 * Sin consejos ni valoraciones inventadas; el "tono" solo marca si la cifra es favorable.
 */
export function buildClose({ report, prevLabel, netWorth, goals }: CloseInput): Highlight[] {
  const out: Highlight[] = []
  const { totals, prevTotals } = report
  const hasPrev = prevTotals.count > 0

  if (totals.count === 0) {
    out.push({ id: 'empty', tone: 'neutral', text: 'No hay ingresos ni gastos registrados en este mes.' })
  } else {
    out.push({
      id: 'income',
      tone: 'neutral',
      text: `Han entrado ${eur(totals.incomeCents)}${hasPrev && prevTotals.incomeCents > 0 ? ` (en ${prevLabel}: ${eur(prevTotals.incomeCents)})` : ''}.`,
    })
    const d = report.expenseDelta
    const cmp =
      hasPrev && d.deltaPct !== null && d.deltaCents !== 0
        ? `, un ${pctText(d.deltaPct)} ${d.deltaCents > 0 ? 'más' : 'menos'} que en ${prevLabel}`
        : ''
    out.push({ id: 'expense', tone: d.deltaCents > 0 && hasPrev ? 'warn' : 'neutral', text: `Has gastado ${eur(totals.expenseCents)}${cmp}.` })

    if (totals.balanceCents >= 0) {
      out.push({
        id: 'saved',
        tone: 'good',
        text:
          totals.savingsRatePct !== null
            ? `Has ahorrado ${eur(totals.balanceCents)}: el ${formatPercent(totals.savingsRatePct, 0)} de tus ingresos.`
            : `El balance del mes es ${eur(totals.balanceCents)} (sin ingresos no se calcula la tasa de ahorro).`,
      })
    } else {
      out.push({ id: 'deficit', tone: 'warn', text: `Has gastado ${eur(-totals.balanceCents)} más de lo que has ingresado.` })
    }

    const top = report.expenseByCategory[0]
    if (top && top.cents > 0) {
      out.push({ id: 'top', tone: 'neutral', text: `Tu mayor gasto fue ${top.name}: ${eur(top.cents)} (${formatPercent(top.sharePct, 0)} del total).` })
    }
  }

  if (hasPrev || prevTotals.expenseCents > 0) {
    const risers = report.expenseByCategory
      .filter((c) => c.deltaCents >= RISE_MIN_CENTS && (c.deltaPct === null || c.deltaPct >= RISE_MIN_PCT))
      .sort((a, b) => b.deltaCents - a.deltaCents)
      .slice(0, 3)
    if (risers.length) {
      out.push({
        id: 'risers',
        tone: 'warn',
        text: `Han subido: ${risers.map((c) => `${c.name} (${signed(c.deltaCents)}${c.deltaPct === null ? ', nueva' : `, +${pctText(c.deltaPct)}`})`).join(' · ')}.`,
      })
    } else {
      out.push({ id: 'risers', tone: 'good', text: `Ninguna categoría ha subido de forma relevante respecto a ${prevLabel} (menos de 20 € o de un 10 %).` })
    }
  }

  const { startCents, endCents } = netWorth
  if (startCents !== null && endCents !== null) {
    const ch = endCents - startCents
    out.push({
      id: 'networth',
      tone: ch > 0 ? 'good' : ch < 0 ? 'warn' : 'neutral',
      text: `Tu patrimonio ha pasado de ${eur(startCents)} a ${eur(endCents)} (${signed(ch)}).`,
    })
  } else if (endCents !== null) {
    out.push({ id: 'networth', tone: 'neutral', text: `Patrimonio al cierre del mes: ${eur(endCents)}.` })
  }

  const moved = goals.filter((g) => g.contributedCents !== 0)
  if (moved.length) {
    out.push({
      id: 'goals',
      tone: moved.some((g) => g.contributedCents > 0) ? 'good' : 'neutral',
      text: `Objetivos: ${moved.map((g) => `${g.name} ${signed(g.contributedCents)}`).join(' · ')}.`,
    })
  } else if (goals.length) {
    out.push({ id: 'goals', tone: 'neutral', text: 'No has registrado aportaciones a tus objetivos este mes.' })
  }
  return out
}
