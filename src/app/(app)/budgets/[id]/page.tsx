import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Notice } from '@/components/ui/card'
import { deleteBudgetAction } from '@/features/planning/actions'
import { BudgetForm } from '@/features/planning/budget-form'
import { loadBudgets } from '@/features/planning/queries'
import { loadReference } from '@/features/transactions/queries'
import { centsToInputString } from '@/lib/money'

export const metadata: Metadata = { title: 'Presupuesto' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function BudgetDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [{ budgets }, { categories }] = await Promise.all([loadBudgets(new Date().toISOString().slice(0, 10)), loadReference()])
  const b = budgets.find((x) => x.id === id)
  if (!b) notFound()
  const cat = categories.find((c) => c.id === b.category_id)
  return (
    <Page>
      <Link href="/budgets" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Presupuestos
      </Link>
      <PageHeader title={cat?.name ?? 'Presupuesto'} subtitle="Editar presupuesto mensual" />
      <div className="space-y-5">
        {sp.error ? <Notice tone="error">No se pudo borrar el presupuesto.</Notice> : null}
        <BudgetForm categories={[{ id: b.category_id, label: cat?.name ?? '' }]} initial={{ id, categoryId: b.category_id, amount: centsToInputString(b.amountCents), thresholds: b.alert_thresholds.join(', ') }} />
        <ConfirmAction action={deleteBudgetAction} fields={{ id }} label="Eliminar presupuesto" confirmText="¿Eliminar este presupuesto? Tus movimientos no cambian." />
      </div>
    </Page>
  )
}
