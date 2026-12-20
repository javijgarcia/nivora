import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { ACCOUNT_TYPE_LABEL, AccountTypeIcon } from '@/components/icons'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { readableOn } from '@/lib/color'
import { loadAccountsWithBalances } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Cuentas' }

export default async function AccountsPage() {
  const accounts = await loadAccountsWithBalances()
  const active = accounts.filter((a) => !a.is_archived)
  const archived = accounts.filter((a) => a.is_archived)

  return (
    <Page>
      <PageHeader
        title="Cuentas"
        subtitle="Saldo = saldo inicial + movimientos realizados"
        actions={
          <Link href="/accounts/new" className={buttonClasses('primary', 'sm')}>
            <Plus className="size-4" aria-hidden="true" /> Nueva
          </Link>
        }
      />

      {active.length === 0 ? (
        <EmptyState
          title="No tienes cuentas todavía"
          description="Crea tu cuenta corriente, tu efectivo o tu tarjeta. El saldo inicial es lo que tienes hoy."
          action={
            <Link href="/accounts/new" className={buttonClasses('primary')}>
              Crear cuenta
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {active.map((a) => (
            <li key={a.id}>
              <Link href={`/accounts/${a.id}`} className="block">
              <Card className="flex items-center gap-3 transition active:scale-[0.99]">
                <span
                  className="grid size-12 shrink-0 place-items-center rounded-2xl"
                  style={{ backgroundColor: a.color, color: readableOn(a.color) }}
                >
                  <AccountTypeIcon type={a.type} className="size-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{a.name}</p>
                  <p className="truncate text-sm text-muted">
                    {ACCOUNT_TYPE_LABEL[a.type]}
                    {a.institution ? ` · ${a.institution}` : ''}
                    {!a.include_in_net_worth ? ' · No suma en el total' : ''}
                  </p>
                </div>
                <Amount cents={a.balanceCents} currency={a.currency} className="shrink-0 text-lg font-bold" />
              </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {archived.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-muted">Archivadas ({archived.length})</h2>
          <ul className="space-y-2">
            {archived.map((a) => (
              <li key={a.id}>
                <Link href={`/accounts/${a.id}`} className="flex min-h-12 items-center justify-between rounded-xl bg-surface-2 px-4 py-3 text-sm">
                  <span className="truncate">{a.name}</span>
                  <Amount cents={a.balanceCents} currency={a.currency} className="text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    </Page>
  )
}
