import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, LineChart, Plus } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { KIND_LABEL, PROVIDER_LABEL, fmtDateTime, fmtPct } from '@/features/wealth/labels'
import { PositionRow } from '@/features/wealth/position-row'
import { QuotesRefresh } from '@/features/wealth/quotes-refresh'
import { loadInvestments } from '@/features/wealth/queries'
import { providerStatuses } from '@/lib/quotes'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Inversiones' }

export default async function InvestmentsPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const sp = await searchParams
  const ov = await loadInvestments()
  const positions = ov?.positions ?? []
  const open = positions.filter((p) => !p.instrument.is_archived && p.position.quantityScaled > 0n)
  const closed = positions.filter((p) => p.position.quantityScaled <= 0n || p.instrument.is_archived)
  const t = ov?.totals
  const hasAutomatic = positions.some((p) => !p.instrument.is_archived && p.instrument.provider !== 'manual')
  const totalValue = t?.valueCents ?? 0
  return (
    <Page>
      <Link href="/wealth" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Patrimonio
      </Link>
      <PageHeader title="Inversiones" subtitle="Acciones, cripto y fondos" actions={<Link href="/investments/new" className={buttonClasses('primary', 'sm')}><Plus className="size-4" aria-hidden="true" /> Nuevo</Link>} />
      <div className="space-y-4">
        {sp.deleted ? <Notice tone="success">Activo eliminado.</Notice> : null}
        {ov === null ? <Notice tone="error">Falta aplicar la migración de la Fase 6 (<code>20261224000006_wealth.sql</code>).</Notice> : null}
        {ov !== null && positions.length === 0 ? (
          <EmptyState icon={<LineChart className="size-6" aria-hidden="true" />} title="Sin inversiones" description="Añade un activo y registra tus compras y ventas para ver su valor, rentabilidad y distribución. Óbolos solo lleva el registro: no opera por ti." action={<Link href="/investments/new" className={buttonClasses('primary')}>Añadir un activo</Link>} />
        ) : null}
        {ov !== null && positions.length > 0 && t ? (
          <>
            <Card className="space-y-3" data-testid="inv-summary">
              <div>
                <p className="text-sm text-muted">Valor actual</p>
                <p className="text-3xl font-bold tracking-tight" data-testid="inv-value"><Amount cents={t.valueCents} /></p>
                {ov.oldestPriceAsOf ? <p className="mt-1 text-xs text-muted">Cotización más antigua: {fmtDateTime(ov.oldestPriceAsOf)}</p> : null}
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-muted">Capital invertido</dt><dd className="font-semibold tabular-nums" data-testid="inv-invested"><Amount cents={t.investedCents} /></dd></div>
                <div>
                  <dt className="text-muted">Rentabilidad latente</dt>
                  <dd className={cn('font-semibold tabular-nums', t.unrealizedCents < 0 ? 'text-expense' : 'text-income')} data-testid="inv-unrealized">
                    {t.unrealizedCents >= 0 ? '+' : '−'}<Amount cents={Math.abs(t.unrealizedCents)} /> <span className="font-normal">({fmtPct(t.unrealizedPct)})</span>
                  </dd>
                </div>
                <div><dt className="text-muted">Ganancia realizada</dt><dd className={cn('font-semibold tabular-nums', t.realizedCents < 0 ? 'text-expense' : '')} data-testid="inv-realized">{t.realizedCents >= 0 ? '' : '−'}<Amount cents={Math.abs(t.realizedCents)} /></dd></div>
              </dl>
              {t.unpriced > 0 ? <Notice tone="warning">{t.unpriced} {t.unpriced === 1 ? 'activo no tiene' : 'activos no tienen'} precio todavía: no se incluye en el valor (no se inventa ninguno).</Notice> : null}
              {ov.anyStale ? <Notice tone="warning">Hay cotizaciones desactualizadas. Se usa el último precio conocido, con su fecha.</Notice> : null}
            </Card>

            {ov.byKind.length > 0 && totalValue > 0 ? (
              <section aria-labelledby="dist-title" className="space-y-2">
                <h2 id="dist-title" className="text-base font-semibold">Distribución</h2>
                <ul className="space-y-2" data-testid="inv-distribution">
                  {ov.byKind.map((k) => {
                    const pct = (k.valueCents / totalValue) * 100
                    return (
                      <li key={k.kind}>
                        <div className="flex justify-between text-sm"><span>{KIND_LABEL[k.kind]}</span><span className="tabular-nums">{pct.toFixed(1).replace('.', ',')} %</span></div>
                        <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ) : null}

            <QuotesRefresh autoWhenStale={ov.anyStale} hasAutomatic={hasAutomatic} />

            <ul className="space-y-2" data-testid="position-list">
              {open.map((p) => <li key={p.instrument.id}><PositionRow p={p} /></li>)}
            </ul>
            {closed.length > 0 ? (
              <details className="rounded-2xl border border-border p-3">
                <summary className="min-h-11 cursor-pointer text-sm font-medium">Cerradas y archivadas ({closed.length})</summary>
                <ul className="mt-2 space-y-2">{closed.map((p) => <li key={p.instrument.id}><PositionRow p={p} /></li>)}</ul>
              </details>
            ) : null}
          </>
        ) : null}
        <section aria-labelledby="prov-title" className="space-y-1 text-xs text-muted">
          <h2 id="prov-title" className="text-sm font-semibold text-foreground">Proveedores de cotización</h2>
          <ul data-testid="provider-status">
            {providerStatuses().map((s) => (
              <li key={s.id}>{PROVIDER_LABEL[s.id]}: {s.id === 'manual' ? 'siempre disponible' : s.configured ? (s.needsKey ? 'clave configurada' : 'activo (sin clave)') : 'sin configurar (ver SETUP.md)'}</li>
            ))}
          </ul>
          <p>Las cotizaciones se piden al abrir esta pantalla o con el botón; no hay actualización en segundo plano. Datos de tipos de cambio: BCE vía Frankfurter. Precios cripto: CoinGecko.</p>
        </section>
      </div>
    </Page>
  )
}
