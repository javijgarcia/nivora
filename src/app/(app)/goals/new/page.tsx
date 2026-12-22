import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { GoalForm } from '@/features/planning/goal-form'
import { GOAL_COLORS } from '@/schemas/planning'
import { loadReference } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Nuevo objetivo' }

export default async function NewGoalPage() {
  const { accounts } = await loadReference()
  return (
    <Page>
      <Link href="/goals" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Objetivos
      </Link>
      <PageHeader title="Nuevo objetivo" subtitle="¿Para qué quieres ahorrar?" />
      <GoalForm accounts={accounts.filter((a) => !a.is_archived).map((a) => ({ id: a.id, name: a.name }))} initial={{ name: '', target: '', deadline: '', accountId: '', icon: 'piggy-bank', color: GOAL_COLORS[0] ?? '#3B82F6' }} />
    </Page>
  )
}
