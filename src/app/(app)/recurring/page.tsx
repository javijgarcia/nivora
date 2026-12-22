import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Plus, Repeat } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { TYPE_COLOR } from '@/features/planning/entry-list'
import { loadRules } from '@/features/planning/queries'
import { Amount } from '@/features/privacy/amount'
import { loadReference } from '@/features/transactions/queries'
import { decimalToCents } from '@/lib/money'
import { frequencyText, TYPE_LABEL } from '@/lib/planning/labels'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Recurrentes' }

export default async function RecurringPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const sp = await searchParams
  const [rules, { accounts }] = await Promise.all([loadRules().catch(() => null), loadReference()])
  const name = new Map(accounts.map((a) => [a.id, a.name]))
  return (
    <Page>
      <Link href="/calendar" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Calendario
      </Link>
      <PageHeader
        title="Recurrentes"
        subtitle="Nómina, alquiler, suscripciones…"
        actions={<Link href="/recurring/new" className={buttonClasses('primary', 'sm')}><Plus className="size-4" aria-hidden="true" /> Nueva</Link>}
      />
      {sp.deleted ? <Notice tone="success" className="mb-4">Recurrencia eliminada.</Notice> : null}
      {rules === null ? (
        <Notice tone="error">Falta aplicar la migración de la Fase 5 (<code>20261223000005_planning.sql</code>).</Notice>
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<Repeat className="size-6" aria-hidden="true" />}
          title="Aún no tienes recurrencias"
          description="Crea una para que sus pagos e ingresos aparezcan previstos en el calendario y en la previsión de saldo. Tú los confirmas cuando ocurren."
          action={<Link href="/recurring/new" className={buttonClasses('primary')}>Crear la primera</Link>}
        />
      ) : (
        <ul className="space-y-2" data-testid="rule-list">
          {rules.map((r) => (
            <li key={r.id}>
              <Link href={`/recurring/${r.id}`}>
                <Card className={cn('flex items-center gap-3', !r.is_active && 'opacity-60')}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.description || TYPE_LABEL[r.type]}</p>
                    <p className="truncate text-sm text-muted">
                      {frequencyText(r.frequency, r.custom_days)} · {name.get(r.account_id) ?? ''}
                      {r.is_active ? '' : ' · Pausada'}
                    </p>
                  </div>
                  <Amount cents={(r.type === 'expense' ? -1 : r.type === 'income' ? 1 : 0) * decimalToCents(r.amount)} signed={r.type !== 'transfer'} className={cn('font-semibold', TYPE_COLOR[r.type])} />
                  <ChevronRight className="size-5 text-muted" aria-hidden="true" />
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
