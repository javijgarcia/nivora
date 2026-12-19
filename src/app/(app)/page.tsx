import Link from 'next/link'
import { ChevronRight, Plus, Settings } from 'lucide-react'
import { AccountTypeIcon, ACCOUNT_TYPE_LABEL } from '@/components/icons'
import { EmptyState, Page } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, SectionTitle } from '@/components/ui/card'
import { Amount, HideBalancesButton } from '@/features/privacy/amount'
import { TransactionRow } from '@/features/transactions/transaction-row'
import { loadAccountsWithBalances, loadProfileAndPreferences, loadTransactions } from '@/features/transactions/queries'
import { readableOn } from '@/lib/color'
import { formatLongDate, greeting } from '@/lib/dates'

export default async function HomePage() {
  const now = new Date()
  const [accounts, recent, { profile }] = await Promise.all([
    loadAccountsWithBalances(),
    loadTransactions(5),
    loadProfileAndPreferences(),
  ])
  const active = accounts.filter((a) => !a.is_archived)
  const counted = active.filter((a) => a.include_in_net_worth && a.currency === 'EUR')
  const totalCents = counted.reduce((sum, a) => sum + a.balanceCents, 0)
  const name = profile.display_name?.split(' ')[0]

  return (
    <Page>
      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted">{formatLongDate(now, profile.timezone)}</p>
          <h1 className="truncate text-2xl font-bold tracking-tight">
            {greeting(now, profile.timezone)}
            {name ? `, ${name}` : ''}
          </h1>
        </div>
        <div className="flex shrink-0 items-center">
          <HideBalancesButton />
          <Link
            href="/settings"
            aria-label="Configuración y perfil"
            className="grid size-11 place-items-center rounded-full transition hover:bg-surface-2 active:scale-95"
          >
            <Settings className="size-5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {/* Saldo total */}
      <Card variant="hero" className="mb-6">
        <p className="text-sm text-[#F4F7F5]/80">Saldo total de tus cuentas</p>
        <p className="mt-1 text-4xl font-bold tracking-tight text-white">
          <Amount cents={totalCents} />
        </p>
        <p className="mt-2 text-xs text-[#F4F7F5]/70">
          {counted.length === 0
            ? 'Aún no hay cuentas incluidas en el cálculo.'
            : `${counted.length} ${counted.length === 1 ? 'cuenta' : 'cuentas'} · el patrimonio neto (con inversiones y deudas) llega en la Fase 3`}
        </p>
      </Card>

      {/* Mis cuentas */}
      <section className="mb-6" aria-labelledby="accounts-title">
        <SectionTitle
          action={
            <Link href="/accounts" className="flex items-center text-sm font-medium text-brand">
              Ver todas <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          }
        >
          <span id="accounts-title">Mis cuentas</span>
        </SectionTitle>
        {active.length === 0 ? (
          <EmptyState
            title="Crea tu primera cuenta"
            description="Empieza con la cuenta donde cobras o con tu efectivo. Podrás añadir las demás cuando quieras."
            action={
              <Link href="/accounts/new" className={buttonClasses('primary')}>
                <Plus className="size-5" aria-hidden="true" /> Nueva cuenta
              </Link>
            }
          />
        ) : (
          <div className="snap-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
            {active.map((a) => (
              <Link
                key={a.id}
                href="/accounts"
                className="w-44 shrink-0 rounded-card p-4 shadow-card transition active:scale-[0.98]"
                style={{ backgroundColor: a.color, color: readableOn(a.color) }}
              >
                <AccountTypeIcon type={a.type} className="size-6" />
                <p className="mt-4 truncate font-semibold">{a.name}</p>
                <p className="truncate text-xs opacity-90">{ACCOUNT_TYPE_LABEL[a.type]}</p>
                <p className="mt-2 text-xl font-bold">
                  <Amount cents={a.balanceCents} currency={a.currency} />
                </p>
              </Link>
            ))}
            <Link
              href="/accounts/new"
              className="grid w-32 shrink-0 place-items-center rounded-card border border-dashed border-border text-sm font-medium text-muted"
            >
              <span className="flex flex-col items-center gap-1">
                <Plus className="size-5" aria-hidden="true" /> Nueva
              </span>
            </Link>
          </div>
        )}
      </section>

      {/* Últimos movimientos */}
      <section aria-labelledby="recent-title">
        <SectionTitle
          action={
            <Link href="/activity" className="flex items-center text-sm font-medium text-brand">
              Historial <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          }
        >
          <span id="recent-title">Últimos movimientos</span>
        </SectionTitle>
        {recent.length === 0 ? (
          <EmptyState
            title="Todavía no hay movimientos"
            description="Registra tu primer gasto o ingreso con el botón +. Es cuestión de segundos."
          />
        ) : (
          <Card className="px-4 py-1">
            <ul className="divide-y divide-border">
              {recent.map((t) => (
                <TransactionRow key={t.id} t={t} />
              ))}
            </ul>
          </Card>
        )}
      </section>
    </Page>
  )
}
