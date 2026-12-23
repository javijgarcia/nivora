import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { archiveInstrumentAction, deleteInstrumentAction, deleteTradeAction } from '@/features/wealth/actions'
import { InstrumentForm } from '@/features/wealth/instrument-form'
import { KIND_LABEL, PROVIDER_LABEL, fmtDateTime, fmtDay, fmtPct, fmtQty } from '@/features/wealth/labels'
import { StaleBadge } from '@/features/wealth/position-row'
import { PriceForm } from '@/features/wealth/price-form'
import { loadInstrumentDetail, loadLatestFx } from '@/features/wealth/queries'
import { TradeForm } from '@/features/wealth/trade-form'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { todayISO } from '@/lib/dates'
import { decimalToCents } from '@/lib/money'
import { providerStatuses } from '@/lib/quotes'
import { cn, newId } from '@/lib/utils'

export const metadata: Metadata = { title: 'Activo' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MSG: Record<string, string> = {
  saved: 'Activo guardado.', traded: 'Operación registrada.', trade_deleted: 'Operación eliminada.', priced: 'Precio guardado.', archived: 'Activo archivado.', restored: 'Activo reactivado.',
}

export default async function InstrumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const [detail, { accounts }, fx] = await Promise.all([loadInstrumentDetail(id), loadReference(), loadLatestFx()])
  if (!detail) notFound()
  const { view, trades, prices } = detail
  const { instrument: ins, position: pos, metrics: m } = view
  const open = pos.quantityScaled > 0n
  const eur = accounts.filter((a) => !a.is_archived && a.currency === 'EUR').map((a) => ({ id: a.id, name: a.name }))
  const providers = providerStatuses().map((p) => ({ id: p.id, configured: p.configured }))
  const okMsg = Object.keys(MSG).find((k) => sp[k])
  const tradeErr = sp.error

  return (
    <Page>
      <Link href="/investments" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Inversiones
      </Link>
      <PageHeader title={ins.name} subtitle={`${KIND_LABEL[ins.kind]} · ${ins.symbol}${ins.is_archived ? ' · archivado' : ''}`} />
      <div className="space-y-5">
        {okMsg ? <Notice tone="success">{MSG[okMsg]}</Notice> : null}
        {tradeErr ? <Notice tone="error">No se pudo completar la acción{tradeErr === 'trade' ? ' (¿quedarían ventas sin unidades suficientes?)' : ''}.</Notice> : null}

        <Card className="space-y-4" data-testid="position-card">
          <div>
            <p className="text-sm text-muted">Valor actual</p>
            <p className="text-3xl font-bold tracking-tight" data-testid="pos-value">{open ? (m.valueCents != null ? <Amount cents={m.valueCents} /> : '—') : 'Posición cerrada'}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted" data-testid="pos-price-info">
              {view.price != null ? <>Último precio: {view.price.toLocaleString('es-ES', { maximumFractionDigits: 8 })} {ins.currency} · {fmtDateTime(view.priceAsOf)} · {view.priceSource === 'trade' ? 'precio de tu última operación' : PROVIDER_LABEL[(view.priceSource ?? 'manual') as keyof typeof PROVIDER_LABEL] ?? view.priceSource}</> : 'Sin precio todavía'}
              <StaleBadge stale={view.stale} noPrice={open && view.price == null} />
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted">Unidades</dt><dd className="font-semibold tabular-nums" data-testid="pos-qty">{fmtQty(pos.quantity)}</dd></div>
            <div><dt className="text-muted">Precio medio (FIFO)</dt><dd className="font-semibold tabular-nums">{pos.avgPriceEur != null ? `${pos.avgPriceEur.toLocaleString('es-ES', { maximumFractionDigits: 4 })} €` : '—'}</dd></div>
            <div><dt className="text-muted">Capital invertido</dt><dd className="font-semibold tabular-nums" data-testid="pos-cost"><Amount cents={pos.costBasisCents} /></dd></div>
            <div>
              <dt className="text-muted">Rentabilidad latente</dt>
              <dd className={cn('font-semibold tabular-nums', (m.unrealizedCents ?? 0) < 0 ? 'text-expense' : 'text-income')} data-testid="pos-unrealized">
                {m.unrealizedCents == null ? '—' : <>{m.unrealizedCents >= 0 ? '+' : '−'}<Amount cents={Math.abs(m.unrealizedCents)} /> ({fmtPct(m.unrealizedPct)})</>}
              </dd>
            </div>
            <div><dt className="text-muted">Ganancia realizada</dt><dd className="font-semibold tabular-nums" data-testid="pos-realized">{pos.realizedCents < 0 ? '−' : ''}<Amount cents={Math.abs(pos.realizedCents)} /></dd></div>
            <div><dt className="text-muted">Comisiones</dt><dd className="font-semibold tabular-nums"><Amount cents={pos.feesCents} /></dd></div>
          </dl>
          <p className="text-xs text-muted">Coste por FIFO. Es un cálculo informativo, no asesoramiento fiscal.</p>
        </Card>

        <TradeForm instrumentId={id} tradeId={newId()} today={today} currency={ins.currency} accounts={eur} suggestedFx={fx[ins.currency] ? String(fx[ins.currency]!.rate).replace('.', ',') : ''} />
        <PriceForm instrumentId={id} today={today} currency={ins.currency} />

        <section aria-labelledby="trades-title" className="space-y-2">
          <h2 id="trades-title" className="text-base font-semibold">Operaciones</h2>
          {trades.length === 0 ? <p className="text-sm text-muted">Aún no hay operaciones.</p> : (
            <ul className="divide-y divide-border rounded-2xl border border-border" data-testid="trade-list">
              {trades.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{t.side === 'buy' ? 'Compra' : 'Venta'} · {fmtQty(String(t.quantity))} × {Number(t.unit_price).toLocaleString('es-ES', { maximumFractionDigits: 8 })} {ins.currency}</p>
                    <p className="truncate text-xs text-muted">{fmtDay(t.traded_on)}{decimalToCents(t.fee) > 0 ? ` · comisión ${(decimalToCents(t.fee) / 100).toLocaleString('es-ES', { minimumFractionDigits: 2 })} €` : ''}{t.account_id ? ' · con cuenta' : ''}{t.notes ? ` · ${t.notes}` : ''}</p>
                  </div>
                  <form action={deleteTradeAction}>
                    <input type="hidden" name="id" value={t.id} />
                    <input type="hidden" name="instrumentId" value={id} />
                    <Button type="submit" variant="ghost" size="sm" aria-label="Borrar operación">Borrar</Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="prices-title" className="space-y-2">
          <h2 id="prices-title" className="text-base font-semibold">Historial de precios</h2>
          {prices.length === 0 ? <p className="text-sm text-muted">Sin precios guardados.</p> : (
            <ul className="divide-y divide-border rounded-2xl border border-border text-sm" data-testid="price-list">
              {prices.slice(0, 15).map((p) => (
                <li key={p.id} className="flex justify-between px-3 py-2">
                  <span className="text-muted">{fmtDateTime(p.as_of)} · {p.source === 'trade' ? 'operación' : PROVIDER_LABEL[p.source as keyof typeof PROVIDER_LABEL] ?? p.source}</span>
                  <span className="font-semibold tabular-nums">{Number(p.price).toLocaleString('es-ES', { maximumFractionDigits: 8 })} {ins.currency}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <details open={Boolean(sp.edit)} className="rounded-2xl border border-border p-3">
          <summary className="min-h-11 cursor-pointer text-sm font-medium">Editar activo</summary>
          <div className="mt-3">
            <InstrumentForm providers={providers} initial={{ id, kind: ins.kind, name: ins.name, symbol: ins.symbol, isin: ins.isin ?? '', currency: ins.currency, provider: ins.provider, externalId: ins.external_id ?? '' }} />
          </div>
        </details>

        <form action={archiveInstrumentAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="archived" value={ins.is_archived ? '0' : '1'} />
          <Button type="submit" variant="secondary" className="w-full">{ins.is_archived ? 'Reactivar activo' : 'Archivar activo'}</Button>
          {!ins.is_archived && open ? <p className="mt-1 text-xs text-muted">Un activo archivado con unidades sigue contando en tu patrimonio.</p> : null}
        </form>
        <ConfirmAction action={deleteInstrumentAction} fields={{ id }} label="Eliminar activo" confirmText="¿Eliminar el activo con todas sus operaciones y precios? Si alguna operación usó una cuenta de efectivo, esa cuenta recupera su saldo anterior." />
      </div>
    </Page>
  )
}
