'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { addPriceAction, type WealthFormState } from './actions'

export function PriceForm({ instrumentId, today, currency }: { instrumentId: string; today: string; currency: string }) {
  const [state, action, pending] = useActionState<WealthFormState, FormData>(addPriceAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <Card aria-labelledby="price-title">
      <form action={action} className="space-y-4" noValidate>
        <h2 id="price-title" className="text-base font-semibold">Anotar precio / valor liquidativo</h2>
        <input type="hidden" name="instrumentId" value={instrumentId} />
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Precio (${currency})`} htmlFor="pr-price" error={fe.price}>
            <Input id="pr-price" name="price" inputMode="decimal" placeholder="0,00" autoComplete="off" required />
          </Field>
          <Field label="Fecha del precio" htmlFor="pr-date" error={fe.asOf}>
            <Input id="pr-date" name="asOf" type="date" defaultValue={today} required />
          </Field>
        </div>
        <Button type="submit" variant="secondary" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Guardar precio'}</Button>
      </form>
    </Card>
  )
}
