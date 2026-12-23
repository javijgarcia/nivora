'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { recordTradeAction, type WealthFormState } from './actions'

export function TradeForm({
  instrumentId, tradeId, today, currency, accounts, suggestedFx,
}: {
  instrumentId: string
  tradeId: string
  today: string
  currency: string
  accounts: { id: string; name: string }[]
  suggestedFx: string
}) {
  const [state, action, pending] = useActionState<WealthFormState, FormData>(recordTradeAction, null)
  const [side, setSide] = useState('buy')
  const fe = state?.fieldErrors ?? {}
  const foreign = currency !== 'EUR'
  return (
    <Card aria-labelledby="trade-title">
      <form action={action} className="space-y-4" noValidate>
        <h2 id="trade-title" className="text-base font-semibold">Registrar operación</h2>
        <input type="hidden" name="id" value={tradeId} />
        <input type="hidden" name="instrumentId" value={instrumentId} />
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        <Field label="Operación" htmlFor="t-side">
          <Select id="t-side" name="side" value={side} onChange={(e) => setSide(e.target.value)}>
            <option value="buy">Compra</option>
            <option value="sell">Venta</option>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cantidad" htmlFor="t-qty" error={fe.quantity}>
            <Input id="t-qty" name="quantity" inputMode="decimal" placeholder="0" autoComplete="off" required />
          </Field>
          <Field label={`Precio unitario (${currency})`} htmlFor="t-price" error={fe.unitPrice}>
            <Input id="t-price" name="unitPrice" inputMode="decimal" placeholder="0,00" autoComplete="off" required />
          </Field>
        </div>
        <Field label="Comisión (EUR)" htmlFor="t-fee" error={fe.fee}>
          <Input id="t-fee" name="fee" inputMode="decimal" placeholder="0,00" autoComplete="off" />
        </Field>
        {foreign ? (
          <Field label={`Cambio: EUR por 1 ${currency}`} htmlFor="t-fx" error={fe.fxToEur} hint="Ej. 0,92 si 1 USD = 0,92 EUR. Se sugiere el último cambio guardado.">
            <Input id="t-fx" name="fxToEur" inputMode="decimal" defaultValue={suggestedFx} autoComplete="off" required />
          </Field>
        ) : (
          <input type="hidden" name="fxToEur" value="1" />
        )}
        <Field label="Fecha" htmlFor="t-date" error={fe.tradedOn}>
          <Input id="t-date" name="tradedOn" type="date" defaultValue={today} required />
        </Field>
        <Field label="Cuenta de efectivo (opcional)" htmlFor="t-account" error={fe.accountId} hint={side === 'buy' ? 'Si eliges una, se descuenta de ahí el importe + comisión.' : 'Si eliges una, se ingresa ahí el importe − comisión.'}>
          <Select id="t-account" name="accountId" defaultValue="">
            <option value="">Ninguna (solo seguimiento)</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Nota (opcional)" htmlFor="t-notes">
          <Input id="t-notes" name="notes" maxLength={120} autoComplete="off" />
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : side === 'buy' ? 'Registrar compra' : 'Registrar venta'}</Button>
        <p className="text-xs text-muted">Óbolos solo lleva el registro: no compra ni vende nada en ningún broker.</p>
      </form>
    </Card>
  )
}
