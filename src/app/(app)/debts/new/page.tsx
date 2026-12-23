import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { DebtForm } from '@/features/wealth/debt-form'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { newId } from '@/lib/utils'

export const metadata: Metadata = { title: 'Nueva deuda' }

export default async function NewDebtPage() {
  const [{ accounts }, { profile }] = await Promise.all([loadReference(), loadProfileAndPreferences()])
  const today = todayISO(profile.timezone)
  return (
    <Page>
      <Link href="/debts" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Deudas
      </Link>
      <PageHeader title="Nueva deuda" subtitle="Hipoteca, préstamo, financiación…" />
      <DebtForm
        accounts={accounts.filter((a) => !a.is_archived && a.currency === 'EUR').map((a) => ({ id: a.id, name: a.name }))}
        initial={{ id: newId(), isEdit: false, creditor: '', kind: 'personal_loan', initialPrincipal: '', outstanding: '', openingDate: today, interestRate: '', paymentAmount: '', frequency: 'monthly', startDate: today, dueDate: '', nextDueOn: '', paymentAccountId: '', notes: '' }}
      />
    </Page>
  )
}
