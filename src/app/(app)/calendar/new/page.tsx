import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { ScheduleForm } from '@/features/planning/schedule-form'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { isValidISODate, todayISO } from '@/lib/dates'

export const metadata: Metadata = { title: 'Nuevo evento' }

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams
  const [{ accounts, categories }, { profile }] = await Promise.all([loadReference(), loadProfileAndPreferences()])
  const active = accounts.filter((a) => !a.is_archived)
  const date = sp.date && isValidISODate(sp.date) ? sp.date : todayISO(profile.timezone)
  return (
    <Page>
      <Link href="/calendar" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Calendario
      </Link>
      <PageHeader title="Nuevo evento" subtitle="Un pago o ingreso previsto, una sola vez" />
      <ScheduleForm
        mode="event"
        submitLabel="Crear evento"
        accounts={active.map((a) => ({ id: a.id, name: a.name }))}
        categories={categories.filter((c) => !c.is_archived)}
        initial={{ type: 'expense', amount: '', description: '', accountId: active[0]?.id ?? '', toAccountId: '', categoryId: '', notes: '', scheduledOn: date }}
      />
    </Page>
  )
}
