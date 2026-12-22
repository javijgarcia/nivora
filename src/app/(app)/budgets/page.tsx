import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { loadBudgets } from '@/features/planning/queries'
import { Amount } from '@/features/privacy/amount'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { budgetProgress } from '@/lib/planning/budget'
import { TONE_BAR, TONE_TEXT } from '@/features/planning/tone'
import { addMonthsISO, startOfMonth } from '@/lib/planning/calendar'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Presupuestos' }

const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ month?: string; saved?: string; deleted?: string }> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? `${sp.month}-01` : startOfMonth(today)
  const [{ budgets, ok }, { categories }] = await Promise.all([loadBudgets(month), loadReference()])
  const cat = new Map(categories.map((c) => [c.id, c]))
  const name = (id: string) => {
    const c = cat.get(id)
    return c?.parent_id ? `${cat.get(c.parent_id)?.name ?? ''} › ${c.name}` : (c?.name ?? 'Categoría')
  }
  const prev = addMonthsISO(month, -1).slice(0, 7)
  const next = addMonthsISO(month, 1).slice(0, 7)

  return (
    <Page>
      <Link href="/calendar" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Calendario
      </Link>
      <PageHeader title="Presupuestos" subtitle="Cuánto te queda este mes por categoría" actions={<Link href="/budgets/new" className={buttonClasses('primary', 'sm')}><Plus className="size-4" aria-hidden="true" /> Nuevo</Link>} />
      <div className="space-y-4">
        {sp.saved ? <Notice tone="success">Presupuesto guardado.</Notice> : null}
        {sp.deleted ? <Notice tone="success">Presupuesto eliminado.</Notice> : null}
        {!ok ? <Notice tone="error">Falta aplicar la migración de la Fase 5 (<code>20261223000005_planning.sql</code>).</Notice> : null}
        <div className="flex items-center justify-between">
          <Link aria-label="Mes anterior" href={`/budgets?month=${prev}`} className="grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronLeft className="size-5" aria-hidden="true" /></Link>
          <p className="font-semibold first-letter:uppercase">{monthFmt.format(new Date(`${month}T00:00:00Z`))}</p>
          <Link aria-label="Mes siguiente" href={`/budgets?month=${next}`} className="grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronRight className="size-5" aria-hidden="true" /></Link>
        </div>
        {budgets.length === 0 ? (
          <EmptyState
            icon={<PiggyBank className="size-6" aria-hidden="true" />}
            title="Sin presupuestos"
            description="Fija un límite mensual para una categoría de gasto y verás cuánto llevas. Los traspasos entre tus cuentas no cuentan."
            action={<Link href="/budgets/new" className={buttonClasses('primary')}>Crear un presupuesto</Link>}
          />
        ) : (
          <ul className="space-y-2" data-testid="budget-list">
            {budgets.map((b) => {
              const p = budgetProgress(b.spentCents, b.amountCents, b.alert_thresholds)
              return (
                <li key={b.id}>
                  <Link href={`/budgets/${b.id}`}>
                    <Card className="space-y-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate font-semibold">{name(b.category_id)}</p>
                        <p className="shrink-0 text-sm font-semibold tabular-nums" data-testid="budget-percent">{Math.round(p.percent)} %</p>
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(p.percent))} aria-label={`${name(b.category_id)}: ${Math.round(p.percent)} % consumido`}>
                        <div className={cn('h-full rounded-full', TONE_BAR[p.tone])} style={{ width: `${Math.min(100, p.percent)}%` }} />
                      </div>
                      <p className="flex justify-between text-sm text-muted">
                        <span><Amount cents={b.spentCents} /> de <Amount cents={b.amountCents} /></span>
                        <span className={cn(p.tone === 'over' && 'font-semibold text-expense')}>
                          {p.remainingCents >= 0 ? <>Quedan <Amount cents={p.remainingCents} /></> : <>Excedido en <Amount cents={-p.remainingCents} /></>}
                        </span>
                      </p>
                      <p className={cn('text-xs font-medium', p.tone === 'over' ? 'text-expense' : 'text-muted')}>{TONE_TEXT[p.tone]}{p.alert !== null ? ` · alerta del ${p.alert} % alcanzada` : ''}</p>
                    </Card>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Page>
  )
}
