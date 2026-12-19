import type { Metadata } from 'next'
import Link from 'next/link'
import { Page, PageHeader, EmptyState } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PendingList } from '@/features/transactions/pending-list'
import { TransactionRow } from '@/features/transactions/transaction-row'
import { loadProfileAndPreferences, loadTransactions, type TransactionView } from '@/features/transactions/queries'
import { formatDayLabel, todayISO } from '@/lib/dates'
import { getCurrentUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Actividad' }

const LIMIT = 100

export default async function ActivityPage() {
  const user = await getCurrentUser()
  const [transactions, { profile }] = await Promise.all([loadTransactions(LIMIT), loadProfileAndPreferences()])
  const today = todayISO(profile.timezone)

  const groups = new Map<string, TransactionView[]>()
  for (const t of transactions) {
    const list = groups.get(t.occurredOn)
    if (list) list.push(t)
    else groups.set(t.occurredOn, [t])
  }

  return (
    <Page>
      <PageHeader title="Actividad" subtitle="Tus movimientos más recientes" />
      <PendingList userId={user?.id ?? null} timeZone={profile.timezone} />

      {transactions.length === 0 ? (
        <EmptyState
          title="Aún no hay movimientos"
          description="Cuando registres ingresos y gastos aparecerán aquí, agrupados por día."
          action={
            <Link href="/add" className={buttonClasses('primary')}>
              Añadir el primero
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          {[...groups.entries()].map(([day, list]) => (
            <section key={day} aria-label={formatDayLabel(day, today)}>
              <h2 className="mb-1 px-1 text-sm font-semibold text-muted">{formatDayLabel(day, today)}</h2>
              <Card className="px-4 py-1">
                <ul className="divide-y divide-border">
                  {list.map((t) => (
                    <TransactionRow key={t.id} t={t} />
                  ))}
                </ul>
              </Card>
            </section>
          ))}
          {transactions.length === LIMIT ? (
            <p className="text-center text-sm text-muted">
              Mostrando los últimos {LIMIT}. Búsqueda, filtros y paginación llegan en la Fase 2.
            </p>
          ) : null}
        </div>
      )}
    </Page>
  )
}
