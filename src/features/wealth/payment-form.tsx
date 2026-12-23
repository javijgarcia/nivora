'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { recordDebtPaymentAction, type WealthFormState } from './actions'

export function DebtPaymentForm({
  debtId, paymentId, today, accounts, defaultAccountId, suggestedInterest, paymentHint, outstandingText,
}: {
  debtId: string
  paymentId: string
  today: string
  accounts: { id: string; name: string }[]
  defaultAccountId: string
  /** Interés del periodo calculado con el tipo (texto "12,34") o ''. */
  suggestedInterest: string
  paymentHint: string
  outstandingText: string
}) {
  const [state, action, pending] = useActionState<WealthFormState, FormData>(recordDebtPaymentAction, null)
  const [kind, setKind] = useState<'regular' | 'extra'>('regular')
  const fe = state?.fieldErrors ?? {}
  return (
    <Card aria-labelledby="pay-title">
      <form action={action} className="space-y-4" noValidate>
        <h2 id="pay-title" className="text-base font-semibold">Registrar pago</h2>
        <input type="hidden" name="id" value={paymentId} />
        <input type="hidden" name="debtId" value={debtId} />
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        <Field label="Tipo de pago" htmlFor="p-kind">
          <Select id="p-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as 'regular' | 'extra')}>
            <option value="regular">Cuota regular</option>
            <option value="extra">Amortización extraordinaria</option>
          </Select>
        </Field>
        <Field label="Capital amortizado" htmlFor="p-principal" error={fe.principal} hint={`Pendiente: ${outstandingText}. ${paymentHint}`}>
          <Input id="p-principal" name="principal" inputMode="decimal" placeholder="0,00" autoComplete="off" />
        </Field>
        <Field label="Intereses" htmlFor="p-interest" error={fe.interest} hint={suggestedInterest && kind === 'regular' ? `Sugerido por el tipo: ${suggestedInterest} €` : 'Los intereses se anotan como gasto.'}>
          <Input id="p-interest" name="interest" inputMode="decimal" placeholder="0,00" defaultValue={kind === 'regular' ? suggestedInterest : ''} key={kind} autoComplete="off" />
        </Field>
        <Field label="Fecha" htmlFor="p-date" error={fe.paidOn}>
          <Input id="p-date" name="paidOn" type="date" defaultValue={today} required />
        </Field>
        <Field label="Pagado desde" htmlFor="p-account" error={fe.fromAccountId}>
          <Select id="p-account" name="fromAccountId" defaultValue={defaultAccountId} required>
            <option value="">Elige una cuenta</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Nota (opcional)" htmlFor="p-notes">
          <Input id="p-notes" name="notes" maxLength={120} autoComplete="off" />
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Registrar pago'}</Button>
        <p className="text-xs text-muted">El capital es un traspaso a la deuda (no es un gasto); los intereses sí cuentan como gasto.</p>
      </form>
    </Card>
  )
}
