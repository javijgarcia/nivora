import { Card } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import type { ForecastRow } from '@/types/db'

/** Previsión de saldo. Siempre rotulada como previsión (no son operaciones reales). */
export function ForecastCard({ rows, currentCents }: { rows: ForecastRow[]; currentCents: number }) {
  const by = new Map(rows.map((r) => [r.horizon, r]))
  const overdue = by.get(0)
  return (
    <Card className="space-y-3" aria-labelledby="forecast-title">
      <div>
        <h2 id="forecast-title" className="text-base font-semibold">Previsión de saldo</h2>
        <p className="text-xs text-muted">Estimación con los movimientos previstos; no son operaciones realizadas.</p>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center" data-testid="forecast">
        {[7, 30, 90].map((h) => {
          const r = by.get(h)
          return (
            <div key={h} className="rounded-xl bg-surface-2 p-2.5">
              <dt className="text-xs text-muted">A {h} días</dt>
              <dd className="mt-0.5 text-sm font-bold">{r ? <Amount cents={r.projected} /> : '—'}</dd>
              {r ? (
                <dd className="mt-0.5 text-[11px] text-muted">
                  <Amount cents={r.planned_income - r.planned_expense} signed /> previsto
                </dd>
              ) : null}
            </div>
          )
        })}
      </dl>
      <p className="text-xs text-muted">
        Saldo actual de las cuentas que cuentan en tu patrimonio: <Amount cents={currentCents} className="font-medium text-foreground" />.
        {overdue && overdue.planned_count > 0 ? ` Incluye ${overdue.planned_count} previsto${overdue.planned_count === 1 ? '' : 's'} vencido${overdue.planned_count === 1 ? '' : 's'} sin confirmar.` : ''}
      </p>
    </Card>
  )
}
