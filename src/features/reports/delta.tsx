import { Amount } from '@/features/privacy/amount'
import { formatPercent } from '@/lib/net-worth'
import type { Delta } from '@/lib/reports/report'
import { cn } from '@/lib/utils'

/** Variación frente al periodo anterior. `goodWhenUp`: en gastos, subir es "malo". */
export function DeltaText({ d, goodWhenUp, prevLabel }: { d: Delta; goodWhenUp: boolean; prevLabel: string }) {
  if (d.prev === 0 && d.cur === 0) return <span className="text-xs text-muted" title={prevLabel}>Sin datos en el periodo anterior</span>
  const up = d.deltaCents > 0
  const flat = d.deltaCents === 0
  const good = flat ? null : up === goodWhenUp
  return (
    <span title={`Periodo anterior: ${prevLabel}`} className={cn('text-xs tabular-nums', flat ? 'text-muted' : good ? 'text-income' : 'text-expense')}>
      {flat ? 'Igual que el periodo anterior' : <>{up ? '▲ ' : '▼ '}<Amount cents={Math.abs(d.deltaCents)} />{d.deltaPct !== null ? ` (${formatPercent(Math.abs(d.deltaPct), 0)})` : ''} vs anterior</>}
    </span>
  )
}
