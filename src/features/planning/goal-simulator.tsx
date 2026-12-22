'use client'

import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { Amount } from '@/features/privacy/amount'
import { parseAmountToCents } from '@/lib/money'
import { simulateMonthly, simulateMonths } from '@/lib/planning/goals'

const dateFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Simulador: «¿cuánto al mes?» ↔ «¿cuándo llego?». Cálculo local sobre lo que falta; no guarda nada. */
export function GoalSimulator({ remainingCents, today }: { remainingCents: number; today: string }) {
  const [monthly, setMonthly] = useState('')
  const [months, setMonths] = useState('')
  const m = monthly.trim() ? parseAmountToCents(monthly) : null
  const byMonthly = m && m > 0 ? simulateMonthly(remainingCents, m, today) : null
  const n = months.trim() ? Number(months) : null
  const byMonths = n !== null ? simulateMonths(remainingCents, n) : null

  return (
    <Card className="space-y-4" aria-labelledby="sim-title">
      <div>
        <h2 id="sim-title" className="text-base font-semibold">Simulador</h2>
        <p className="text-xs text-muted">Es una estimación sobre lo que te falta; no cambia tu objetivo.</p>
      </div>
      {remainingCents <= 0 ? (
        <p className="text-sm">¡Objetivo cumplido! No queda nada por ahorrar.</p>
      ) : (
        <>
          <Field label="Si ahorro cada mes…" htmlFor="sim-monthly">
            <Input id="sim-monthly" inputMode="decimal" placeholder="0,00 €" value={monthly} onChange={(e) => setMonthly(e.target.value)} autoComplete="off" />
          </Field>
          <p className="min-h-5 text-sm" aria-live="polite" data-testid="sim-result-monthly">
            {byMonthly ? <>Llegarías en <strong>{byMonthly.months} {byMonthly.months === 1 ? 'mes' : 'meses'}</strong> (hacia {dateFmt.format(new Date(`${byMonthly.date}T00:00:00Z`))}).</> : monthly.trim() ? <span className="text-muted">Indica un importe mensual válido.</span> : null}
          </p>
          <Field label="Si quiero llegar en (meses)…" htmlFor="sim-months">
            <Input id="sim-months" inputMode="numeric" placeholder="12" value={months} onChange={(e) => setMonths(e.target.value)} autoComplete="off" />
          </Field>
          <p className="min-h-5 text-sm" aria-live="polite" data-testid="sim-result-months">
            {byMonths !== null ? <>Tendrías que ahorrar <strong><Amount cents={byMonths} /></strong> al mes.</> : months.trim() ? <span className="text-muted">Indica un número de meses entero (1–1200).</span> : null}
          </p>
        </>
      )}
    </Card>
  )
}
