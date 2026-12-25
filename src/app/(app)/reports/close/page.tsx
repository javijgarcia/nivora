import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { MaskedText } from '@/features/privacy/masked-text'
import { loadClose } from '@/features/reports/queries'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { resolvePeriod, shiftPeriod } from '@/lib/reports/period'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Cierre mensual' }

const TONE = { good: 'border-l-income', warn: 'border-l-expense', neutral: 'border-l-border' } as const

export default async function ClosePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const anchor = sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? `${sp.month}-01` : today
  const period = resolvePeriod('month', anchor)
  const data = await loadClose(period.from, today)
  const prev = shiftPeriod(period, -1)
  const next = shiftPeriod(period, 1)
  const t = data.report.totals

  return (
    <Page>
      <Link href={`/reports?period=month&date=${period.from}`} className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Informes
      </Link>
      <PageHeader title="Cierre mensual" subtitle="Qué ha pasado este mes, con tus datos reales" />
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link aria-label="Mes anterior" href={`/reports/close?month=${prev.from.slice(0, 7)}`} className="press grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronLeft className="size-5" aria-hidden="true" /></Link>
          <p className="font-semibold" data-testid="close-month">{period.label}</p>
          {next.from > today ? <span className="size-11" aria-hidden="true" /> :
            <Link aria-label="Mes siguiente" href={`/reports/close?month=${next.from.slice(0, 7)}`} className="press grid size-11 place-items-center rounded-xl bg-surface-2"><ChevronRight className="size-5" aria-hidden="true" /></Link>}
        </div>
        {data.isCurrent ? <Notice tone="warning">Mes en curso: las cifras son provisionales hasta que termine.</Notice> : null}

        <Card className="grid grid-cols-3 gap-2 text-center">
          <div><p className="text-xs text-muted">Ingresos</p><p className="font-semibold text-income tabular-nums"><Amount cents={t.incomeCents} /></p></div>
          <div><p className="text-xs text-muted">Gastos</p><p className="font-semibold text-expense tabular-nums"><Amount cents={t.expenseCents} /></p></div>
          <div><p className="text-xs text-muted">Ahorro</p><p className="font-semibold tabular-nums"><Amount cents={t.balanceCents} signed /></p></div>
        </Card>

        <ul className="space-y-2" data-testid="close-highlights">
          {data.highlights.map((h) => (
            <li key={h.id}><Card className={cn('border-l-4 text-sm leading-relaxed', TONE[h.tone])} data-testid={`close-${h.id}`}><MaskedText text={h.text} /></Card></li>
          ))}
        </ul>
        <p className="text-xs text-muted">Todo lo que ves aquí sale de cálculos sobre tus movimientos, tu patrimonio y tus aportaciones a objetivos. No hay estimaciones ni consejos.</p>
        <Link href={`/exports?kind=report&period=month&from=${period.from}&to=${period.to}`} className={buttonClasses('secondary')}>Exportar este mes</Link>
      </div>
    </Page>
  )
}
