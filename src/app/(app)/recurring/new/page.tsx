import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { ScheduleForm } from '@/features/planning/schedule-form'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { newId } from '@/lib/utils'
import { todayISO } from '@/lib/dates'

export const metadata: Metadata = { title: 'Nueva recurrencia' }

export default async function NewRulePage() {
  const [{ accounts, categories }, { profile }] = await Promise.all([loadReference(), loadProfileAndPreferences()])
  const active = accounts.filter((a) => !a.is_archived)
  return (
    <Page>
      <Link href="/recurring" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Recurrentes
      </Link>
      <PageHeader title="Nueva recurrencia" subtitle="Se prevé en el calendario; tú confirmas cuando ocurre" />
      <ScheduleForm
        mode="rule"
        submitLabel="Crear recurrencia"
        accounts={active.map((a) => ({ id: a.id, name: a.name }))}
        categories={categories.filter((c) => !c.is_archived)}
        initial={{ id: newId(), type: 'expense', amount: '', description: '', accountId: active[0]?.id ?? '', toAccountId: '', categoryId: '', notes: '', frequency: 'monthly', customDays: '', startDate: todayISO(profile.timezone), endDate: '', isActive: true }}
      />
    </Page>
  )
}
