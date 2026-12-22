import Link from 'next/link'
import { AlertCircle, CalendarClock, ChevronRight, Target } from 'lucide-react'
import { Notice } from '@/components/ui/card'
import { TYPE_COLOR } from '@/features/planning/entry-list'
import { GoalSummary } from '@/features/planning/goal-card'
import type { BudgetView, PlanningDashboard } from '@/features/planning/queries'
import { Amount } from '@/features/privacy/amount'
import { budgetProgress } from '@/lib/planning/budget'
import { TONE_BAR } from '@/features/planning/tone'
import { TYPE_LABEL } from '@/lib/planning/labels'
import { cn } from '@/lib/utils'

const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const fmt = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`))

export function UpcomingModule({ data, today, categoryName }: { data: PlanningDashboard; today: string; categoryName: (id: string) => string }) {
  const { overdue, upcoming, alerts } = data
  return (
    <section className="mb-6" aria-labelledby="upcoming-title" data-testid="upcoming-module">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="upcoming-title" className="text-base font-semibold">Próximos movimientos</h2>
        <Link href="/calendar" className="inline-flex min-h-11 items-center text-sm font-medium text-brand">Calendario <ChevronRight className="size-4" aria-hidden="true" /></Link>
      </div>
      {!data.ok ? (
        <Notice tone="error">No se pudo cargar la planificación. ¿Has aplicado la migración de la Fase 5?</Notice>
      ) : (
        <div className="space-y-3">
          {overdue.length > 0 ? (
            <Link href="/calendar" className="flex items-center gap-3 rounded-card border border-danger/40 bg-danger/10 px-4 py-3" data-testid="overdue-reminder">
              <AlertCircle className="size-5 shrink-0 text-danger" aria-hidden="true" />
              <p className="text-sm font-medium">{overdue.length === 1 ? '1 movimiento vencido sin confirmar' : `${overdue.length} movimientos vencidos sin confirmar`}</p>
            </Link>
          ) : null}
          {alerts.map((b) => <BudgetAlert key={b.id} b={b} name={categoryName(b.category_id)} />)}
          {upcoming.length === 0 && overdue.length === 0 && alerts.length === 0 ? (
            <Link href="/recurring/new" className="flex items-center gap-3 rounded-card border border-dashed border-border px-4 py-3 text-sm text-muted">
              <CalendarClock className="size-5 shrink-0" aria-hidden="true" />
              Nada previsto en los próximos 14 días. Programa tus recibos y nóminas.
            </Link>
          ) : null}
          {upcoming.length > 0 ? (
            <ul className="divide-y divide-border rounded-card border border-border" data-testid="upcoming-list">
              {upcoming.map((e) => (
                <li key={e.key}>
                  <Link href={`/calendar/${e.scheduledId}`} className="flex min-h-14 items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{e.description || TYPE_LABEL[e.type]}</p>
                      <p className="text-xs text-muted">{e.date === today ? 'Hoy' : fmt(e.date)}</p>
                    </div>
                    <p className={cn('shrink-0 font-semibold tabular-nums', TYPE_COLOR[e.type])}>
                      {e.type === 'income' ? '+' : e.type === 'expense' ? '−' : ''}<Amount cents={e.cents} />
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </section>
  )
}

function BudgetAlert({ b, name }: { b: BudgetView; name: string }) {
  const p = budgetProgress(b.spentCents, b.amountCents, b.alert_thresholds)
  return (
    <Link href="/budgets" className="block space-y-2 rounded-card border border-border px-4 py-3" data-testid="budget-alert">
      <p className="flex justify-between gap-2 text-sm"><span className="truncate font-medium">Presupuesto de {name}</span><span className="font-semibold tabular-nums">{Math.round(p.percent)} %</span></p>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><div className={cn('h-full rounded-full', TONE_BAR[p.tone])} style={{ width: `${Math.min(100, p.percent)}%` }} /></div>
      <p className="text-xs text-muted">{p.remainingCents >= 0 ? <>Te quedan <Amount cents={p.remainingCents} /> este mes</> : <>Superado en <Amount cents={-p.remainingCents} /></>}</p>
    </Link>
  )
}

export function GoalsModule({ data, today }: { data: PlanningDashboard; today: string }) {
  const goals = data.goals.filter((g) => !g.is_archived).slice(0, 3)
  return (
    <section className="mb-6" aria-labelledby="goals-title" data-testid="goals-module">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="goals-title" className="text-base font-semibold">Objetivos</h2>
        <Link href="/goals" className="inline-flex min-h-11 items-center text-sm font-medium text-brand">Ver todos <ChevronRight className="size-4" aria-hidden="true" /></Link>
      </div>
      {goals.length === 0 ? (
        <Link href="/goals/new" className="flex items-center gap-3 rounded-card border border-dashed border-border px-4 py-3 text-sm text-muted">
          <Target className="size-5 shrink-0" aria-hidden="true" />
          Crea un objetivo de ahorro y sigue tu progreso.
        </Link>
      ) : (
        <ul className="space-y-2">
          {goals.map((g) => (
            <li key={g.id}><Link href={`/goals/${g.id}`} className="block rounded-card border border-border bg-surface p-4"><GoalSummary goal={g} today={today} /></Link></li>
          ))}
        </ul>
      )}
    </section>
  )
}
