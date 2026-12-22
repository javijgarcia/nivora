'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { addContributionAction, type PlanFormState } from './actions'

export function ContributionForm({ goalId, today }: { goalId: string; today: string }) {
  const [state, action, pending] = useActionState<PlanFormState, FormData>(addContributionAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <Card aria-labelledby="contrib-title">
      <form action={action} className="space-y-4" noValidate>
        <h2 id="contrib-title" className="text-base font-semibold">Añadir aportación</h2>
        <input type="hidden" name="goalId" value={goalId} />
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        <Field label="Importe" htmlFor="c-amount" error={fe.amount} hint="Usa un importe negativo (−50) para retirar dinero del objetivo.">
          <Input id="c-amount" name="amount" inputMode="decimal" placeholder="0,00" autoComplete="off" required />
        </Field>
        <Field label="Fecha" htmlFor="c-date" error={fe.occurredOn}>
          <Input id="c-date" name="occurredOn" type="date" defaultValue={today} required />
        </Field>
        <Field label="Nota (opcional)" htmlFor="c-note" error={fe.note}>
          <Input id="c-note" name="note" maxLength={120} autoComplete="off" />
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Añadir aportación'}</Button>
        <p className="text-xs text-muted">Solo lleva la cuenta del objetivo: no crea ningún movimiento ni cambia tu patrimonio.</p>
      </form>
    </Card>
  )
}
