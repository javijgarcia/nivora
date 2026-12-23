import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, Landmark, Plus } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { DEBT_KIND_LABEL, fmtDay } from '@/features/wealth/labels'
import { loadDebts, summarizeDebts, type DebtView } from '@/features/wealth/queries'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'

export const metadata: Metadata = { title: 'Deudas' }

function Row({ d, today }: { d: DebtView; today: string }) {
  const overdue = d.debt.next_due_on && d.debt.next_due_on < today && d.outstandingCents > 0
  return (
    <Link href={`/debts/${d.debt.id}`}>
      <Card className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2"><Landmark className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{d.debt.creditor}</p>
          <p className="truncate text-xs text-muted">
            {DEBT_KIND_LABEL[d.debt.kind]}
            {d.outstandingCents === 0 ? ' · liquidada' : d.debt.next_due_on ? ` · próxima cuota ${fmtDay(d.debt.next_due_on)}${overdue ? ' (vencida)' : ''}` : ''}
          </p>
        </div>
        <p className="font-semibold tabular-nums"><Amount cents={d.outstandingCents} /></p>
      </Card>
    </Link>
  )
}

export default async function DebtsPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const debts = await loadDebts()
  const active = (debts ?? []).filter((d) => !d.debt.is_archived)
  const archived = (debts ?? []).filter((d) => d.debt.is_archived)
  const sum = summarizeDebts(debts ?? [])
  const upcoming = active.filter((d) => d.outstandingCents > 0 && d.debt.next_due_on).sort((a, b) => (a.debt.next_due_on ?? '').localeCompare(b.debt.next_due_on ?? '')).slice(0, 5)
  return (
    <Page>
      <Link href="/wealth" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Patrimonio
      </Link>
      <PageHeader title="Deudas" subtitle="Préstamos, hipotecas y otras deudas" actions={<Link href="/debts/new" className={buttonClasses('primary', 'sm')}><Plus className="size-4" aria-hidden="true" /> Nueva</Link>} />
      <div className="space-y-4">
        {sp.deleted ? <Notice tone="success">Deuda eliminada.</Notice> : null}
        {debts === null ? <Notice tone="error">Falta aplicar la migración de la Fase 6 (<code>20261224000006_wealth.sql</code>).</Notice> : null}
        {debts !== null && active.length === 0 ? (
          <EmptyState icon={<Landmark className="size-6" aria-hidden="true" />} title="Sin deudas" description="Registra un préstamo o hipoteca para ver lo que debes, tus próximos pagos y cuánto pagas en intereses. La deuda resta de tu patrimonio neto." action={<Link href="/debts/new" className={buttonClasses('primary')}>Añadir una deuda</Link>} />
        ) : null}
        {active.length > 0 ? (
          <>
            <Card data-testid="debts-total">
              <p className="text-sm text-muted">Total pendiente</p>
              <p className="mt-1 text-3xl font-bold tracking-tight"><Amount cents={sum.outstandingCents} /></p>
              <p className="mt-1 text-xs text-muted">{sum.count} {sum.count === 1 ? 'deuda activa' : 'deudas activas'}</p>
            </Card>
            {upcoming.length > 0 ? (
              <section aria-labelledby="up-title" className="space-y-2">
                <h2 id="up-title" className="text-base font-semibold">Próximos pagos</h2>
                <ul className="divide-y divide-border rounded-2xl border border-border" data-testid="debts-upcoming">
                  {upcoming.map((d) => (
                    <li key={d.debt.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="flex-1 truncate">{d.debt.creditor}</span>
                      <span className="text-muted">{fmtDay(d.debt.next_due_on)}</span>
                      <span className="font-semibold tabular-nums">{d.paymentCents ? <Amount cents={d.paymentCents} /> : '—'}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <ul className="space-y-2" data-testid="debt-list">
              {active.map((d) => <li key={d.debt.id}><Row d={d} today={today} /></li>)}
            </ul>
          </>
        ) : null}
        {archived.length > 0 ? (
          <details className="rounded-2xl border border-border p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">Liquidadas y archivadas ({archived.length})</summary>
            <ul className="mt-2 space-y-2">{archived.map((d) => <li key={d.debt.id}><Row d={d} today={today} /></li>)}</ul>
          </details>
        ) : null}
      </div>
    </Page>
  )
}
