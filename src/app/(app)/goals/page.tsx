import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, Plus, Target } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { GoalSummary } from '@/features/planning/goal-card'
import { loadGoals } from '@/features/planning/queries'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'

export const metadata: Metadata = { title: 'Objetivos' }

export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ deleted?: string; archived?: string; all?: string }> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const goals = await loadGoals()
  const active = (goals ?? []).filter((g) => !g.is_archived)
  const archived = (goals ?? []).filter((g) => g.is_archived)
  return (
    <Page>
      <Link href="/calendar" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Calendario
      </Link>
      <PageHeader title="Objetivos" subtitle="Ahorra para lo que importa" actions={<Link href="/goals/new" className={buttonClasses('primary', 'sm')}><Plus className="size-4" aria-hidden="true" /> Nuevo</Link>} />
      <div className="space-y-4">
        {sp.deleted ? <Notice tone="success">Objetivo eliminado.</Notice> : null}
        {sp.archived ? <Notice tone="success">Objetivo archivado.</Notice> : null}
        {goals === null ? <Notice tone="error">Falta aplicar la migración de la Fase 5 (<code>20261223000005_planning.sql</code>).</Notice> : null}
        {goals !== null && active.length === 0 ? (
          <EmptyState icon={<Target className="size-6" aria-hidden="true" />} title="Sin objetivos" description="Crea un objetivo, anota tus aportaciones y mira cuánto te falta y cuándo llegarás. Los objetivos no mueven dinero ni suman a tu patrimonio." action={<Link href="/goals/new" className={buttonClasses('primary')}>Crear un objetivo</Link>} />
        ) : (
          <ul className="space-y-2" data-testid="goal-list">
            {active.map((g) => (
              <li key={g.id}>
                <Link href={`/goals/${g.id}`}><Card><GoalSummary goal={g} today={today} /></Card></Link>
              </li>
            ))}
          </ul>
        )}
        {archived.length > 0 ? (
          <details className="rounded-2xl border border-border p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">Archivados ({archived.length})</summary>
            <ul className="mt-2 space-y-2">
              {archived.map((g) => (
                <li key={g.id}><Link href={`/goals/${g.id}`}><Card><GoalSummary goal={g} today={today} /></Card></Link></li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Page>
  )
}
