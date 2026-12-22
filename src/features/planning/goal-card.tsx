import { CategoryIcon } from '@/components/icons'
import { Amount } from '@/features/privacy/amount'
import { readableOn } from '@/lib/color'
import { decimalToCents } from '@/lib/money'
import { goalMetrics } from '@/lib/planning/goals'
import type { GoalRow } from '@/types/db'

const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const fmtDate = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00Z`))

export function goalView(g: GoalRow, today: string) {
  const target = decimalToCents(g.target_amount)
  const saved = decimalToCents(g.saved)
  return { target, saved, m: goalMetrics({ targetCents: target, savedCents: saved, deadline: g.deadline, today, contributions: [] }) }
}

/** Tarjeta compacta de objetivo (lista y panel). */
export function GoalSummary({ goal, today }: { goal: GoalRow; today: string }) {
  const { target, saved, m } = goalView(goal, today)
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: goal.color, color: readableOn(goal.color) }}>
          <CategoryIcon name={goal.icon} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{goal.name}</p>
          <p className="text-xs text-muted">{goal.deadline ? `Hasta el ${fmtDate(goal.deadline)}` : 'Sin fecha límite'}</p>
        </div>
        <p className="shrink-0 text-sm font-semibold tabular-nums" data-testid="goal-percent">{Math.floor(m.percent)} %</p>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(m.percent)} aria-label={`${goal.name}: ${Math.floor(m.percent)} % conseguido`}>
        <div className="h-full rounded-full" style={{ width: `${m.percent}%`, backgroundColor: goal.color }} />
      </div>
      <p className="flex justify-between text-sm text-muted">
        <span><Amount cents={saved} /> de <Amount cents={target} /></span>
        <span>{m.done ? '¡Conseguido!' : <>Faltan <Amount cents={m.remainingCents} /></>}</span>
      </p>
    </div>
  )
}
