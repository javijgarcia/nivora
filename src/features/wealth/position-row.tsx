import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { cn } from '@/lib/utils'
import { KIND_LABEL, fmtDateTime, fmtPct, fmtQty } from './labels'
import type { PositionView } from './queries'

export function StaleBadge({ stale, noPrice }: { stale: boolean; noPrice?: boolean }) {
  if (noPrice) return <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted" data-testid="no-price">sin precio</span>
  if (!stale) return null
  return <span className="rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger" data-testid="stale-badge">desactualizado</span>
}

export function PositionRow({ p }: { p: PositionView }) {
  const open = p.position.quantityScaled > 0n
  const m = p.metrics
  return (
    <Link href={`/investments/${p.instrument.id}`}>
      <Card className="space-y-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate font-semibold">{p.instrument.name} <span className="font-normal text-muted">· {p.instrument.symbol}</span></p>
          <p className="font-semibold tabular-nums">{open ? (m.valueCents != null ? <Amount cents={m.valueCents} /> : '—') : 'Cerrada'}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span>{KIND_LABEL[p.instrument.kind]}{open ? ` · ${fmtQty(p.position.quantity)} uds` : ''}</span>
          <StaleBadge stale={p.stale} noPrice={open && p.price == null} />
          <span className="flex-1" />
          {open && m.unrealizedCents != null ? (
            <span className={cn('font-medium tabular-nums', m.unrealizedCents < 0 ? 'text-expense' : 'text-income')}>
              {m.unrealizedCents >= 0 ? '+' : '−'}<Amount cents={Math.abs(m.unrealizedCents)} /> ({fmtPct(m.unrealizedPct)})
            </span>
          ) : null}
        </div>
        {open && p.priceAsOf ? <p className="text-xs text-muted">Precio del {fmtDateTime(p.priceAsOf)}</p> : null}
      </Card>
    </Link>
  )
}
