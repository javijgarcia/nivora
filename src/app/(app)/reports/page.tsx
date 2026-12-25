import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Download, FileText } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice, SectionTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { NetWorthChart } from '@/features/dashboard/charts'
import { Amount } from '@/features/privacy/amount'
import { DeltaText } from '@/features/reports/delta'
import { periodFromParams, periodHref, type ReportSearchParams } from '@/features/reports/params'
import { loadNetWorthUpTo, loadReport } from '@/features/reports/queries'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { monthLabel, formatPercent } from '@/lib/net-worth'
import { PERIOD_KINDS, PERIOD_LABELS, previousPeriod, shiftPeriod, isFuture } from '@/lib/reports/period'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Informes' }

export default async function ReportsPage({ searchParams }: { searchParams: Promise<ReportSearchParams> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const period = periodFromParams(sp, today)
  const [report, series] = await Promise.all([loadReport(period), loadNetWorthUpTo(period.to, today)])
  const prev = previousPeriod(period)
  const next = shiftPeriod(period, 1)
  const t = report.totals
  const empty = t.count === 0
  const exportQs = `period=${period.kind}&from=${period.from}&to=${period.to}`
  const monthForClose = period.kind === 'month' ? period.from : period.to.slice(0, 7) + '-01'

  return (
    <Page>
      <Link href="/settings" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Ajustes
      </Link>
      <PageHeader title="Informes" subtitle="Cuánto entra, cuánto sale y cómo evoluciona tu patrimonio" />
      <div className="space-y-4">
        <nav aria-label="Tipo de periodo" className="flex gap-1 overflow-x-auto rounded-2xl bg-surface-2 p-1">
          {PERIOD_KINDS.filter((k) => k !== 'custom').map((k) => (
            <Link key={k} href={`/reports?period=${k}&date=${period.kind === 'custom' ? period.to : period.from}`}
              aria-current={period.kind === k ? 'page' : undefined}
              className={cn('press min-h-11 flex-1 rounded-xl px-3 py-2.5 text-center text-sm font-medium', period.kind === k ? 'bg-surface shadow-card' : 'text-muted')}>
              {PERIOD_LABELS[k]}
            </Link>
          ))}
        </nav>

        <div className="flex items-center justify-between">
          <Link aria-label="Periodo anterior" href={periodHref(shiftPeriod(period, -1))} className="press grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronLeft className="size-5" aria-hidden="true" /></Link>
          <p className="text-center font-semibold" data-testid="report-period">{period.label}<span className="block text-xs font-normal text-muted">{period.from} → {period.to}</span></p>
          {isFuture(next, today) ? <span className="size-11" aria-hidden="true" /> :
            <Link aria-label="Periodo siguiente" href={periodHref(next)} className="press grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronRight className="size-5" aria-hidden="true" /></Link>}
        </div>

        <details className="rounded-2xl border border-border bg-surface px-4" open={period.kind === 'custom'}>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Rango personalizado</summary>
          <form action="/reports" className="grid grid-cols-2 gap-3 pb-4">
            <input type="hidden" name="period" value="custom" />
            <label className="text-sm">Desde<input type="date" name="from" defaultValue={period.from} required className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base" /></label>
            <label className="text-sm">Hasta<input type="date" name="to" defaultValue={period.to} required className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base" /></label>
            <button type="submit" className={cn(buttonClasses('secondary'), 'col-span-2')}>Ver informe</button>
          </form>
        </details>

        {empty ? (
          <EmptyState icon={<FileText className="size-6" aria-hidden="true" />} title="Sin movimientos en este periodo" description="Cuando registres ingresos o gastos en estas fechas, aquí verás el resumen." />
        ) : (
          <>
            <section aria-label="Resumen" className="grid grid-cols-2 gap-3" data-testid="report-summary">
              <Card className="space-y-1">
                <p className="text-sm text-muted">Ingresos</p>
                <p className="text-xl font-semibold text-income" data-testid="report-income"><Amount cents={t.incomeCents} /></p>
                <DeltaText d={report.incomeDelta} goodWhenUp prevLabel={prev.label} />
              </Card>
              <Card className="space-y-1">
                <p className="text-sm text-muted">Gastos</p>
                <p className="text-xl font-semibold text-expense" data-testid="report-expense"><Amount cents={t.expenseCents} /></p>
                <DeltaText d={report.expenseDelta} goodWhenUp={false} prevLabel={prev.label} />
              </Card>
              <Card className="space-y-1">
                <p className="text-sm text-muted">Balance</p>
                <p className="text-xl font-semibold" data-testid="report-balance"><Amount cents={t.balanceCents} signed /></p>
                <DeltaText d={report.balanceDelta} goodWhenUp prevLabel={prev.label} />
              </Card>
              <Card className="space-y-1">
                <p className="text-sm text-muted">Tasa de ahorro</p>
                <p className="text-xl font-semibold" data-testid="report-savings">{t.savingsRatePct === null ? '—' : formatPercent(t.savingsRatePct, 1)}</p>
                <p className="text-xs text-muted">{t.savingsRatePct === null ? 'Sin ingresos no se calcula' : 'Balance ÷ ingresos'}</p>
              </Card>
            </section>
            <p className="text-sm text-muted">Gasto medio: <Amount cents={report.avgDailyExpenseCents} /> al día · {report.days} días · traspasos entre cuentas excluidos.</p>

            <section aria-labelledby="exp-cat">
              <SectionTitle><span id="exp-cat">Gastos por categoría</span></SectionTitle>
              {report.expenseByCategory.filter((c) => c.cents > 0 || c.prevCents > 0).length === 0 ? <p className="text-sm text-muted">Sin gastos en el periodo.</p> : (
                <ul className="space-y-2" data-testid="report-expense-cats">
                  {report.expenseByCategory.filter((c) => c.cents > 0 || c.prevCents > 0).map((c) => (
                    <li key={c.key}>
                      <Card className="space-y-2">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate font-medium">{c.name}</p>
                          <p className="shrink-0 font-semibold tabular-nums"><Amount cents={c.cents} /></p>
                        </div>
                        <Progress value={c.sharePct} color={c.color ?? undefined} barClassName={c.color ? undefined : 'bg-primary'} />
                        <div className="flex justify-between text-xs text-muted">
                          <span>{formatPercent(c.sharePct, 0)} del gasto</span>
                          <span className="tabular-nums">{c.deltaCents === 0 ? 'Sin cambios' : <>{c.deltaCents > 0 ? '▲ ' : '▼ '}<Amount cents={Math.abs(c.deltaCents)} />{c.deltaPct !== null ? ` (${formatPercent(Math.abs(c.deltaPct), 0)})` : ' · nueva'}</>}</span>
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {report.incomeByCategory.some((c) => c.cents > 0) ? (
              <section aria-labelledby="inc-cat">
                <SectionTitle><span id="inc-cat">Ingresos por categoría</span></SectionTitle>
                <ul className="space-y-2">
                  {report.incomeByCategory.filter((c) => c.cents > 0).map((c) => (
                    <li key={c.key}><Card className="flex items-baseline justify-between gap-2"><p className="truncate">{c.name}</p><p className="font-semibold tabular-nums"><Amount cents={c.cents} /></p></Card></li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}

        <section aria-labelledby="evo">
          <SectionTitle><span id="evo">Evolución del patrimonio</span></SectionTitle>
          {series === null ? <Notice tone="error">No se pudo cargar la evolución del patrimonio.</Notice> : series.length < 2 ? <p className="text-sm text-muted">Aún no hay suficientes meses de historia.</p> : (
            <Card className="space-y-3" data-testid="report-evolution">
              <NetWorthChart points={series} />
              <table className="w-full text-left text-sm" data-testid="report-evolution-table">
                <caption className="sr-only">Patrimonio, inversiones y deudas por mes</caption>
                <thead><tr className="text-muted"><th scope="col" className="py-1 pr-2 font-medium">Mes</th><th scope="col" className="py-1 pr-2 font-medium">Inversiones</th><th scope="col" className="py-1 pr-2 font-medium">Deudas</th><th scope="col" className="py-1 text-right font-medium">Patrimonio</th></tr></thead>
                <tbody>
                  {[...series].reverse().map((p) => (
                    <tr key={p.month} className="border-t border-border tabular-nums">
                      <td className="py-1 pr-2">{monthLabel(p.month)}{p.isCurrent ? ' (hoy)' : ''}</td>
                      <td className="py-1 pr-2"><Amount cents={p.investmentsCents} /></td>
                      <td className="py-1 pr-2"><Amount cents={p.liabilitiesCents} /></td>
                      <td className="py-1 text-right font-medium"><Amount cents={p.netCents} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-muted">«Deudas» incluye préstamos y cualquier saldo negativo (p. ej. una tarjeta con deuda).</p>
            </Card>
          )}
        </section>

        <div className="grid grid-cols-2 gap-3">
          <Link href={`/reports/close?month=${monthForClose.slice(0, 7)}`} className={cn(buttonClasses('secondary'), 'gap-2')}><FileText className="size-4" aria-hidden="true" /> Cierre mensual</Link>
          <Link href={`/exports?kind=report&${exportQs}`} className={cn(buttonClasses('secondary'), 'gap-2')}><Download className="size-4" aria-hidden="true" /> Exportar</Link>
        </div>
      </div>
    </Page>
  )
}
