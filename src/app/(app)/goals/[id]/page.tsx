import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { deleteContributionAction, deleteGoalAction, setGoalArchivedAction } from '@/features/planning/actions'
import { ContributionForm } from '@/features/planning/contribution-form'
import { fmtDate, goalView, GoalSummary } from '@/features/planning/goal-card'
import { GoalForm } from '@/features/planning/goal-form'
import { GoalSimulator } from '@/features/planning/goal-simulator'
import { loadGoal } from '@/features/planning/queries'
import { Amount } from '@/features/privacy/amount'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { centsToInputString, decimalToCents } from '@/lib/money'
import { goalMetrics } from '@/lib/planning/goals'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Objetivo' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function GoalDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; added?: string; error?: string; edit?: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const [data, { accounts }] = await Promise.all([loadGoal(id), loadReference()])
  if (!data) notFound()
  const { goal, contributions } = data
  const { target, saved } = goalView(goal, today)
  const m = goalMetrics({
    targetCents: target, savedCents: saved, deadline: goal.deadline, today,
    contributions: contributions.map((c) => ({ occurredOn: c.occurred_on, cents: decimalToCents(c.amount) })),
  })
  const account = accounts.find((a) => a.id === goal.account_id)

  return (
    <Page>
      <Link href="/goals" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Objetivos
      </Link>
      <PageHeader title={goal.name} subtitle={goal.is_archived ? 'Archivado' : 'Objetivo de ahorro'} />
      <div className="space-y-5">
        {sp.saved ? <Notice tone="success">Objetivo guardado.</Notice> : null}
        {sp.added ? <Notice tone="success">Aportación añadida.</Notice> : null}
        {sp.error ? <Notice tone="error">No se pudo borrar el objetivo.</Notice> : null}

        <Card className="space-y-4">
          <GoalSummary goal={goal} today={today} />
          <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="goal-metrics">
            <div><dt className="text-muted">Te falta</dt><dd className="font-semibold tabular-nums" data-testid="goal-remaining"><Amount cents={m.remainingCents} /></dd></div>
            <div><dt className="text-muted">Ahorro mensual necesario</dt><dd className="font-semibold tabular-nums" data-testid="goal-monthly-needed">{m.done ? '—' : m.monthlyNeededCents !== null ? <Amount cents={m.monthlyNeededCents} /> : 'Sin fecha límite'}</dd></div>
            <div><dt className="text-muted">Ritmo de los últimos 3 meses</dt><dd className="font-semibold tabular-nums"><Amount cents={m.recentMonthlyCents} /> /mes</dd></div>
            <div><dt className="text-muted">Fecha estimada</dt><dd className="font-semibold" data-testid="goal-estimate">{m.done ? 'Conseguido' : m.estimatedDate ? fmtDate(m.estimatedDate) : 'Sin ritmo de ahorro aún'}</dd></div>
          </dl>
          {m.deadlinePassed ? <Notice tone="error">La fecha límite ya pasó y aún falta dinero. Puedes editar el objetivo para moverla.</Notice> : null}
          {account ? <p className="text-xs text-muted">Cuenta asociada: {account.name} (informativo; no suma ni resta saldo).</p> : null}
        </Card>

        <ContributionForm goalId={id} today={today} />
        <GoalSimulator remainingCents={m.remainingCents} today={today} />

        <section aria-labelledby="hist-title" className="space-y-2">
          <h2 id="hist-title" className="text-base font-semibold">Aportaciones</h2>
          {contributions.length === 0 ? (
            <p className="text-sm text-muted">Aún no hay aportaciones.</p>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border" data-testid="contribution-list">
              {contributions.map((c) => {
                const cents = decimalToCents(c.amount)
                return (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className={cn('font-semibold tabular-nums', cents < 0 ? 'text-expense' : 'text-income')}>{cents < 0 ? '−' : '+'}<Amount cents={Math.abs(cents)} /></p>
                      <p className="truncate text-xs text-muted">{fmtDate(c.occurred_on)}{c.note ? ` · ${c.note}` : ''}</p>
                    </div>
                    <form action={deleteContributionAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="goalId" value={id} />
                      <Button type="submit" variant="ghost" size="sm" aria-label="Borrar aportación">Borrar</Button>
                    </form>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <details open={Boolean(sp.edit)} className="rounded-2xl border border-border p-3">
          <summary className="min-h-11 cursor-pointer text-sm font-medium">Editar objetivo</summary>
          <div className="mt-3">
            <GoalForm
              accounts={accounts.filter((a) => !a.is_archived).map((a) => ({ id: a.id, name: a.name }))}
              initial={{ id, name: goal.name, target: centsToInputString(target), deadline: goal.deadline ?? '', accountId: goal.account_id ?? '', icon: goal.icon, color: goal.color }}
            />
          </div>
        </details>

        <form action={setGoalArchivedAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="archived" value={goal.is_archived ? 'false' : 'true'} />
          <Button type="submit" variant="secondary" className="w-full">{goal.is_archived ? 'Reactivar objetivo' : 'Archivar objetivo'}</Button>
        </form>
        <ConfirmAction action={deleteGoalAction} fields={{ id }} label="Eliminar objetivo" confirmText="¿Eliminar este objetivo y sus aportaciones? Tus movimientos no cambian." />
      </div>
    </Page>
  )
}
