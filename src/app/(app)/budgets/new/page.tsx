import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { BudgetForm } from '@/features/planning/budget-form'
import { loadReference } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Nuevo presupuesto' }

export default async function NewBudgetPage() {
  const { categories } = await loadReference()
  const exp = categories.filter((c) => c.kind === 'expense' && !c.is_archived)
  const options: { id: string; label: string }[] = []
  for (const t of exp.filter((c) => !c.parent_id)) {
    options.push({ id: t.id, label: t.name })
    for (const c of exp.filter((x) => x.parent_id === t.id)) options.push({ id: c.id, label: `— ${c.name}` })
  }
  return (
    <Page>
      <Link href="/budgets" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Presupuestos
      </Link>
      <PageHeader title="Nuevo presupuesto" subtitle="Límite mensual por categoría" />
      <BudgetForm categories={options} initial={{ categoryId: '', amount: '', thresholds: '50, 80, 100' }} />
    </Page>
  )
}
