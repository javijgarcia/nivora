import Link from 'next/link'
import { ArrowDownRight, ArrowUpRight, ChevronRight, Minus, Plus } from 'lucide-react'
import { AccountTypeIcon, ACCOUNT_TYPE_LABEL } from '@/components/icons'
import { EmptyState } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice, SectionTitle } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { TransactionRow } from '@/features/transactions/transaction-row'
import type { AccountWithBalance, TransactionView } from '@/features/transactions/queries'
import { readableOn } from '@/lib/color'
import { formatPercent, monthLabel, type MonthPoint, type NetWorthSummary } from '@/lib/net-worth'
import { cn } from '@/lib/utils'
import { MonthlyBars, NetWorthChart } from './charts'

const MIGRATION_HINT = 'Si acabas de actualizar la app, aplica antes la migración 20261221000003_dashboard.sql en Supabase (ver docs/SETUP.md).'

export function NetWorthModule({ data, variant = 'full' }: { data: NetWorthSummary | null; variant?: 'compact' | 'full' }) {
  if (!data) {
    return (
      <Notice tone="error" className="mb-6">
        No se pudo calcular el patrimonio. {MIGRATION_HINT}
      </Notice>
    )
  }
  const { netCents, assetsCents, liabilitiesCents, changeCents, changePct, accountCount } = data
  const up = (changeCents ?? 0) > 0
  const down = (changeCents ?? 0) < 0
  const Trend = up ? ArrowUpRight : down ? ArrowDownRight : Minus
  const compact = variant === 'compact'

  return (
    <Card variant="hero" className={cn('mb-6', compact && 'py-8 text-center')} aria-labelledby="nw-title">
      <p id="nw-title" className="text-sm text-[#F4F7F5]/80">
        Patrimonio neto
      </p>
      <p className={cn('mt-1 font-bold tracking-tight text-white', compact ? 'text-5xl' : 'text-4xl')}>
        <Amount cents={netCents} />
      </p>
      <p className={cn('mt-2 flex flex-wrap items-center gap-x-1.5 text-sm text-[#F4F7F5]/80', compact && 'justify-center')}>
        {changeCents === null ? (
          <span>Aún no hay un mes anterior con el que comparar.</span>
        ) : (
          <>
            <Trend className={cn('size-4', up && 'text-[#67D6AD]', down && 'text-[#F2A0A0]')} aria-hidden="true" />
            <Amount cents={changeCents} signed className={cn('font-semibold', up && 'text-[#67D6AD]', down && 'text-[#F2A0A0]', !up && !down && 'text-white')} />
            {changePct !== null ? <span>({changePct > 0 ? '+' : ''}{formatPercent(changePct)})</span> : null}
            <span>respecto al mes anterior</span>
          </>
        )}
      </p>
      {compact ? null : (<>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3 text-sm">
        <div>
          <dt className="text-[#F4F7F5]/70">Activos</dt>
          <dd className="font-semibold text-white">
            <Amount cents={assetsCents} />
          </dd>
        </div>
        <div>
          <dt className="text-[#F4F7F5]/70">Pasivos</dt>
          <dd className="font-semibold text-white">
            <Amount cents={liabilitiesCents} />
          </dd>
        </div>
      </dl>
      <NetWorthChart points={data.series} />
      <p className="mt-2 text-xs text-[#F4F7F5]/60">
        {accountCount === 0
          ? 'Aún no hay cuentas incluidas en el cálculo.'
          : 'Activos = saldos positivos; pasivos = saldos negativos (p. ej. una tarjeta con deuda). Préstamos e inversiones se sumarán en la Fase 6.'}
      </p>
      </>)}
    </Card>
  )
}

export function AccountsModule({ accounts, consolidatedCents }: { accounts: AccountWithBalance[]; consolidatedCents: number }) {
  return (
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
      {accounts.length === 0 ? (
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
        <>
          <div className="snap-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
            {accounts.map((a) => (
              <Link
                key={a.id}
                href={`/accounts/${a.id}`}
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
            <Link href="/accounts/new" className="grid w-32 shrink-0 place-items-center rounded-card border border-dashed border-border text-sm font-medium text-muted">
              <span className="flex flex-col items-center gap-1">
                <Plus className="size-5" aria-hidden="true" /> Nueva
              </span>
            </Link>
          </div>
          <p className="mt-2 flex items-center justify-between px-1 text-sm text-muted">
            <span>Saldo consolidado</span>
            <Amount cents={consolidatedCents} className="font-semibold text-foreground" />
          </p>
        </>
      )}
    </section>
  )
}

export function MonthlySummaryModule({ months }: { months: MonthPoint[] | null }) {
  if (!months) {
    return (
      <Notice tone="error" className="mb-6">
        No se pudo calcular el resumen mensual. {MIGRATION_HINT}
      </Notice>
    )
  }
  const cur = months[months.length - 1]
  return (
    <section className="mb-6" aria-labelledby="summary-title">
      <SectionTitle>
        <span id="summary-title">Resumen de {cur ? monthLabel(cur.month, 'long').split(' de ')[0] : 'este mes'}</span>
      </SectionTitle>
      <Card>
        {cur ? (
          <>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div>
                <dt className="text-xs text-muted">Ingresos</dt>
                <dd className="font-bold text-income">
                  <Amount cents={cur.incomeCents} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Gastos</dt>
                <dd className="font-bold">
                  <Amount cents={cur.expenseCents} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Balance</dt>
                <dd className={cn('font-bold', cur.balanceCents > 0 && 'text-income', cur.balanceCents < 0 && 'text-expense')}>
                  <Amount cents={cur.balanceCents} signed />
                </dd>
              </div>
            </dl>
            <p className="mt-3 flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm">
              <span className="text-muted">Tasa de ahorro</span>
              <span className="font-semibold">
                {cur.savingsRate === null ? 'Sin ingresos este mes' : formatPercent(cur.savingsRate * 100)}
              </span>
            </p>
            <p className="mt-1 px-1 text-xs text-muted">Solo movimientos realizados; los traspasos no cuentan como ingreso ni gasto.</p>
            <div className="mt-4 border-t border-border pt-4">
              <MonthlyBars months={months} />
            </div>
          </>
        ) : null}
      </Card>
    </section>
  )
}

export function PlaceholderModule({ title, phase, description }: { title: string; phase: number; description: string }) {
  return (
    <section className="mb-6" aria-label={title}>
      <div className="flex items-center justify-between gap-3 rounded-card border border-dashed border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-sm text-muted">{description}</p>
        </div>
        <span className="shrink-0 rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted">Fase {phase}</span>
      </div>
    </section>
  )
}

export function RecentModule({ recent }: { recent: TransactionView[] }) {
  return (
    <section className="mb-6" aria-labelledby="recent-title">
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
        <EmptyState title="Todavía no hay movimientos" description="Registra tu primer gasto o ingreso con el botón +. Es cuestión de segundos." />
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
  )
}

/** «Gastado hoy»: gastos realizados hoy (los traspasos no cuentan). */
export function SpentTodayModule({ spent }: { spent: { cents: number; count: number } | null }) {
  return (
    <section className="mb-8 text-center" aria-labelledby="spent-title" data-testid="spent-today">
      <p id="spent-title" className="text-sm text-muted">Gastado hoy</p>
      {spent === null ? (
        <p className="mt-1 text-sm text-muted">No se pudo calcular.</p>
      ) : (
        <>
          <p className="mt-1 text-4xl font-bold tracking-tight" data-testid="spent-today-amount">
            <Amount cents={spent.cents} />
          </p>
          <p className="mt-1 text-xs text-muted">
            {spent.count === 0 ? 'Aún no has gastado nada hoy' : spent.count === 1 ? '1 gasto' : `${spent.count} gastos`}
          </p>
        </>
      )}
    </section>
  )
}
