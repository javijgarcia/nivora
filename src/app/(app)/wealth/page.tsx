import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronRight, Plus, Wallet } from 'lucide-react'
import { ACCOUNT_TYPE_LABEL, AccountTypeIcon } from '@/components/icons'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Card, SectionTitle } from '@/components/ui/card'
import { AddMenu } from '@/features/accounts/add-menu'
import { NetWorthModule } from '@/features/dashboard/modules'
import { Amount } from '@/features/privacy/amount'
import { InvestmentsModule } from '@/features/dashboard/wealth-modules'
import { loadDebts, loadInvestments, summarizeDebts } from '@/features/wealth/queries'
import { loadAccountsWithBalances, loadNetWorth, loadProfileAndPreferences } from '@/features/transactions/queries'
import { readableOn } from '@/lib/color'
import { todayISO } from '@/lib/dates'

export const metadata: Metadata = { title: 'Patrimonio' }

export default async function WealthPage() {
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const [accounts, netWorth, investments, debts] = await Promise.all([loadAccountsWithBalances(), loadNetWorth(today), loadInvestments().catch(() => null), loadDebts().catch(() => null)])
  const debtSum = summarizeDebts(debts ?? [])
  const active = accounts.filter((a) => !a.is_archived)
  const counted = active.filter((a) => a.include_in_net_worth && a.currency === 'EUR')
  const total = counted.reduce((s, a) => s + a.balanceCents, 0)

  return (
    <Page>
      <PageHeader title="Patrimonio" subtitle="Lo que tienes y lo que debes" actions={<AddMenu />} />

      <section aria-label="Saldo total y cuentas" className="mb-6" data-testid="wealth-carousel">
        <div className="snap-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
          <div className="w-64 shrink-0 rounded-card bg-primary p-4 text-primary-foreground shadow-card" data-testid="wealth-total">
            <Wallet className="size-6" aria-hidden="true" />
            <p className="mt-4 text-sm opacity-90">Saldo total</p>
            <p className="mt-1 text-3xl font-bold tracking-tight"><Amount cents={total} /></p>
            <p className="mt-2 text-xs opacity-80">
              {counted.length === 0 ? 'Sin cuentas en el total' : `${counted.length} ${counted.length === 1 ? 'cuenta' : 'cuentas'} · desliza para verlas`}
            </p>
          </div>
          {active.map((a) => (
            <Link
              key={a.id}
              href={`/accounts/${a.id}`}
              className="w-44 shrink-0 rounded-card p-4 shadow-card transition active:scale-[0.98]"
              style={{ backgroundColor: a.color, color: readableOn(a.color) }}
            >
              <AccountTypeIcon type={a.type} className="size-6" />
              <p className="mt-4 truncate font-semibold">{a.name}</p>
              <p className="truncate text-xs opacity-90">{ACCOUNT_TYPE_LABEL[a.type]}</p>
              <p className="mt-2 text-xl font-bold"><Amount cents={a.balanceCents} currency={a.currency} /></p>
            </Link>
          ))}
          <Link href="/accounts/new" className="grid w-32 shrink-0 place-items-center rounded-card border border-dashed border-border text-sm font-medium text-muted">
            <span className="flex flex-col items-center gap-1"><Plus className="size-5" aria-hidden="true" /> Nueva</span>
          </Link>
        </div>
        <Link href="/accounts" className="mt-2 flex min-h-11 items-center justify-end gap-1 px-1 text-sm font-medium text-brand">
          Gestionar cuentas <ChevronRight className="size-4" aria-hidden="true" />
        </Link>
      </section>

      <NetWorthModule data={netWorth} variant="full" />

      <InvestmentsModule data={investments} />

      <section className="mb-6" aria-labelledby="debts-mod-title" data-testid="mod-debts">
        <SectionTitle action={<Link href="/debts" className="flex items-center text-sm font-medium text-brand">Ver todo <ChevronRight className="size-4" aria-hidden="true" /></Link>}>
          <span id="debts-mod-title">Deudas</span>
        </SectionTitle>
        <Card>
          {debts === null ? (
            <p className="text-sm text-muted">Aplica la migración de la Fase 6 para usar deudas.</p>
          ) : debtSum.count === 0 ? (
            <p className="text-sm text-muted">Sin deudas. <Link href="/debts/new" className="font-medium text-brand underline">Añadir una</Link>.</p>
          ) : (
            <>
              <p className="text-2xl font-bold tracking-tight"><Amount cents={debtSum.outstandingCents} /></p>
              <p className="text-sm text-muted">pendiente en {debtSum.count} {debtSum.count === 1 ? 'deuda' : 'deudas'}</p>
            </>
          )}
        </Card>
      </section>
    </Page>
  )
}
