import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, SearchX, Upload } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { ActivityFiltersForm } from '@/features/transactions/activity-filters-form'
import { PendingList } from '@/features/transactions/pending-list'
import { loadProfileAndPreferences, loadReference, searchTransactions, type TransactionView } from '@/features/transactions/queries'
import { TransactionRow } from '@/features/transactions/transaction-row'
import { activityHref, hasAnyFilter, PAGE_SIZE, parseFilters } from '@/lib/activity-filters'
import { formatDayLabel, todayISO } from '@/lib/dates'
import { getCurrentUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Actividad' }

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const filters = parseFilters(await searchParams)
  const user = await getCurrentUser()
  const [result, { accounts, categories }, { profile }] = await Promise.all([
    searchTransactions(filters),
    loadReference(),
    loadProfileAndPreferences(),
  ])
  const today = todayISO(profile.timezone)
  const filtered = hasAnyFilter(filters)
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE))

  const groups = new Map<string, TransactionView[]>()
  for (const t of result.rows) {
    const list = groups.get(t.occurredOn)
    if (list) list.push(t)
    else groups.set(t.occurredOn, [t])
  }

  return (
    <Page>
      <PageHeader
        title="Actividad"
        subtitle="Busca, filtra y edita tus movimientos"
        actions={
          <Link href="/imports/new" className={buttonClasses('secondary', 'sm')}>
            <Upload className="size-4" aria-hidden="true" /> Importar
          </Link>
        }
      />
      <PendingList userId={user?.id ?? null} timeZone={profile.timezone} />
      <ActivityFiltersForm filters={filters} accounts={accounts} categories={categories} today={today} />

      {result.rows.length === 0 ? (
        filters.page > 1 ? (
          <EmptyState
            title="Esta página no existe"
            description="Probablemente borraste movimientos desde que abriste la lista."
            action={
              <Link href={activityHref({ ...filters, page: 1 })} className={buttonClasses('primary')}>
                Volver a la primera página
              </Link>
            }
          />
        ) : filtered ? (
          <EmptyState
            icon={<SearchX className="size-6" aria-hidden="true" />}
            title="Sin resultados"
            description="Ningún movimiento coincide con la búsqueda y los filtros actuales."
            action={
              <Link href="/activity" className={buttonClasses('secondary')}>
                Quitar filtros
              </Link>
            }
          />
        ) : (
          <EmptyState
            title="Aún no hay movimientos"
            description="Cuando registres ingresos y gastos aparecerán aquí, agrupados por día."
            action={
              <Link href="/add" className={buttonClasses('primary')}>
                Añadir el primero
              </Link>
            }
          />
        )
      ) : (
        <div className="space-y-5">
          <Card className="grid grid-cols-3 gap-2 text-center" aria-label="Resumen del filtro actual">
            <div>
              <p className="text-xs text-muted">Movimientos</p>
              <p className="font-bold tabular-nums">{result.total}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Ingresos</p>
              <Amount cents={result.incomeCents} className="font-bold text-income" />
            </div>
            <div>
              <p className="text-xs text-muted">Gastos</p>
              <Amount cents={result.expenseCents} className="font-bold" />
            </div>
          </Card>
          <p className="-mt-3 text-center text-xs text-muted">
            Solo cuentan los movimientos realizados; los traspasos no son ingresos ni gastos.
          </p>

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

          {pages > 1 ? (
            <nav aria-label="Paginación" className="flex items-center justify-between gap-3 pb-2">
              {filters.page > 1 ? (
                <Link href={activityHref({ ...filters, page: filters.page - 1 })} rel="prev" className={buttonClasses('secondary', 'sm')}>
                  <ChevronLeft className="size-4" aria-hidden="true" /> Anterior
                </Link>
              ) : (
                <span />
              )}
              <span className="text-sm text-muted">
                Página {filters.page} de {pages}
              </span>
              {filters.page < pages ? (
                <Link href={activityHref({ ...filters, page: filters.page + 1 })} rel="next" className={buttonClasses('secondary', 'sm')}>
                  Siguiente <ChevronRight className="size-4" aria-hidden="true" />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </div>
      )}
    </Page>
  )
}
