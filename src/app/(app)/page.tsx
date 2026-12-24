import Link from 'next/link'
import { Settings, SlidersHorizontal } from 'lucide-react'
import { Page } from '@/components/layout/page-header'
import { AccountsModule, MonthlySummaryModule, NetWorthModule, RecentModule, SpentTodayModule } from '@/features/dashboard/modules'
import { GoalsModule, UpcomingModule } from '@/features/dashboard/planning-modules'
import { InvestmentsModule } from '@/features/dashboard/wealth-modules'
import { loadInvestments } from '@/features/wealth/queries'
import { loadPlanningDashboard } from '@/features/planning/queries'
import { HideBalancesButton } from '@/features/privacy/amount'
import {
  loadAccountsWithBalances,
  loadDashboardLayout,
  loadMonthlySummary,
  loadNetWorth,
  loadProfileAndPreferences,
  loadReference,
  loadSpentToday,
  loadTransactions,
} from '@/features/transactions/queries'
import { formatLongDate, greeting, todayISO } from '@/lib/dates'

export default async function HomePage() {
  const now = new Date()
  const [layout, { profile }] = await Promise.all([loadDashboardLayout(), loadProfileAndPreferences()])
  const today = todayISO(profile.timezone)
  const on = (id: string) => layout.some((m) => m.id === id && m.visible)

  // Solo se calcula lo que se va a mostrar
  const [accounts, netWorth, monthly, recent, planning, reference, spentToday, investments] = await Promise.all([
    on('accounts') ? loadAccountsWithBalances() : Promise.resolve([]),
    on('net_worth') ? loadNetWorth(today) : Promise.resolve(null),
    on('monthly_summary') ? loadMonthlySummary(today, 6) : Promise.resolve(null),
    on('recent_transactions') ? loadTransactions(5) : Promise.resolve([]),
    loadPlanningDashboard(today, { upcoming: on('upcoming'), goals: on('goals') }),
    on('upcoming') ? loadReference() : Promise.resolve(null),
    on('spent_today') ? loadSpentToday(today) : Promise.resolve(null),
    on('investments') ? loadInvestments().catch(() => null) : Promise.resolve(null),
  ])
  const catById = new Map((reference?.categories ?? []).map((c) => [c.id, c.name]))
  const active = accounts.filter((a) => !a.is_archived)
  const counted = active.filter((a) => a.include_in_net_worth && a.currency === 'EUR')
  const consolidated = counted.reduce((s, a) => s + a.balanceCents, 0)
  const name = profile.display_name?.split(' ')[0]

  return (
    <Page>
      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted">{formatLongDate(now, profile.timezone)}</p>
          <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">
            {greeting(now, profile.timezone)}
            {name ? `, ${name}` : ''}
          </h1>
        </div>
        <div className="flex shrink-0 items-center">
          <HideBalancesButton />
          <Link href="/customize" aria-label="Personalizar el inicio" className="grid size-11 place-items-center rounded-full press hover:bg-surface-2">
            <SlidersHorizontal className="size-5" aria-hidden="true" />
          </Link>
          <Link href="/settings" aria-label="Configuración y perfil" className="grid size-11 place-items-center rounded-full press hover:bg-surface-2">
            <Settings className="size-5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {layout
        .filter((m) => m.visible)
        .map((m, idx) => (
          <div key={m.id} className="reveal" style={{ '--i': idx } as React.CSSProperties}>
            {(() => {
          switch (m.id) {
            case 'net_worth':
              return <NetWorthModule data={netWorth} variant="compact" />
            case 'spent_today':
              return <SpentTodayModule spent={spentToday} />
            case 'accounts':
              return <AccountsModule accounts={active} consolidatedCents={consolidated} />
            case 'monthly_summary':
              return <MonthlySummaryModule months={monthly} />
            case 'investments':
              return <InvestmentsModule data={investments} />
            case 'upcoming':
              return <UpcomingModule data={planning} today={today} categoryName={(id) => catById.get(id) ?? 'categoría'} />
            case 'goals':
              return <GoalsModule data={planning} today={today} />
            case 'recent_transactions':
              return <RecentModule recent={recent} />
          }
            })()}
          </div>
        ))}

      {layout.every((m) => !m.visible) ? (
        <p className="rounded-card border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
          Has ocultado todos los módulos. Actívalos desde{' '}
          <Link href="/customize" className="font-medium text-brand underline">
            Personalizar
          </Link>
          .
        </p>
      ) : null}
    </Page>
  )
}
