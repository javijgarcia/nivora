import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Card, Notice, SectionTitle } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { fmtDateTime, fmtPct } from '@/features/wealth/labels'
import { StaleBadge } from '@/features/wealth/position-row'
import type { InvestmentsOverview } from '@/features/wealth/queries'
import { cn } from '@/lib/utils'

export function InvestmentsModule({ data }: { data: InvestmentsOverview | null }) {
  const link = (
    <Link href="/investments" className="flex items-center text-sm font-medium text-brand">
      Ver todo <ChevronRight className="size-4" aria-hidden="true" />
    </Link>
  )
  if (!data) {
    return (
      <section className="mb-6" aria-labelledby="inv-mod-title">
        <SectionTitle action={link}><span id="inv-mod-title">Inversiones</span></SectionTitle>
        <Notice tone="error">No se pudieron cargar las inversiones. Aplica la migración 20261224000006_wealth.sql (ver docs/SETUP.md).</Notice>
      </section>
    )
  }
  const t = data.totals
  const empty = data.positions.length === 0
  return (
    <section className="mb-6" aria-labelledby="inv-mod-title" data-testid="mod-investments">
      <SectionTitle action={link}><span id="inv-mod-title">Inversiones</span></SectionTitle>
      <Card>
        {empty ? (
          <p className="text-sm text-muted">Aún no tienes inversiones. <Link href="/investments/new" className="font-medium text-brand underline">Añade la primera</Link>.</p>
        ) : (
          <>
            <p className="text-2xl font-bold tracking-tight"><Amount cents={t.valueCents} /></p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Invertido <Amount cents={t.investedCents} /></span>
              <span className={cn('font-semibold tabular-nums', t.unrealizedCents < 0 ? 'text-expense' : 'text-income')}>
                {t.unrealizedCents >= 0 ? '+' : '−'}<Amount cents={Math.abs(t.unrealizedCents)} /> ({fmtPct(t.unrealizedPct)})
              </span>
              <StaleBadge stale={data.anyStale} />
            </p>
            {data.oldestPriceAsOf ? <p className="mt-1 text-xs text-muted">Cotización más antigua: {fmtDateTime(data.oldestPriceAsOf)}</p> : null}
          </>
        )}
      </Card>
    </section>
  )
}
