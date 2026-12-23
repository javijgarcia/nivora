'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { DEBT_FREQUENCIES, DEBT_KINDS } from '@/schemas/wealth'
import { saveDebtAction, type WealthFormState } from './actions'
import { DEBT_KIND_LABEL, FREQ_LABEL } from './labels'

export interface DebtFormInitial {
  id: string
  isEdit: boolean
  creditor: string
  kind: string
  initialPrincipal: string
  outstanding: string
  openingDate: string
  interestRate: string
  paymentAmount: string
  frequency: string
  startDate: string
  dueDate: string
  nextDueOn: string
  paymentAccountId: string
  notes: string
}

export function DebtForm({ accounts, initial }: { accounts: { id: string; name: string }[]; initial: DebtFormInitial }) {
  const [state, action, pending] = useActionState<WealthFormState, FormData>(saveDebtAction, null)
  const fe = state?.fieldErrors ?? {}
  const edit = initial.isEdit
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="id" value={initial.id} />
      <input type="hidden" name="isEdit" value={edit ? '1' : '0'} />
      <input type="hidden" name="openingDate" value={initial.openingDate} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Acreedor" htmlFor="creditor" error={fe.creditor} hint="Banco, persona o empresa a la que debes el dinero.">
        <Input id="creditor" name="creditor" defaultValue={initial.creditor} maxLength={80} placeholder="Ej. BBVA, Hipoteca casa, Pedro" autoComplete="off" required />
      </Field>
      <Field label="Tipo" htmlFor="kind" error={fe.kind}>
        <Select id="kind" name="kind" defaultValue={initial.kind}>
          {DEBT_KINDS.map((k) => <option key={k} value={k}>{DEBT_KIND_LABEL[k]}</option>)}
        </Select>
      </Field>
      <Field label="Capital inicial" htmlFor="initialPrincipal" error={fe.initialPrincipal} hint="Lo que te prestaron al principio.">
        <Input id="initialPrincipal" name="initialPrincipal" inputMode="decimal" defaultValue={initial.initialPrincipal} placeholder="0,00" autoComplete="off" required />
      </Field>
      {edit ? (
        <p className="text-sm text-muted">El capital pendiente cambia registrando pagos, no desde aquí.</p>
      ) : (
        <Field label="Capital pendiente hoy" htmlFor="outstanding" error={fe.outstanding} hint="Lo que aún debes. Se resta de tu patrimonio.">
          <Input id="outstanding" name="outstanding" inputMode="decimal" defaultValue={initial.outstanding} placeholder="0,00" autoComplete="off" required />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Interés anual (%)" htmlFor="interestRate" error={fe.interestRate}>
          <Input id="interestRate" name="interestRate" inputMode="decimal" defaultValue={initial.interestRate} placeholder="Ej. 3,5" autoComplete="off" />
        </Field>
        <Field label="Cuota" htmlFor="paymentAmount" error={fe.paymentAmount}>
          <Input id="paymentAmount" name="paymentAmount" inputMode="decimal" defaultValue={initial.paymentAmount} placeholder="0,00" autoComplete="off" />
        </Field>
      </div>
      <Field label="Periodicidad" htmlFor="frequency" error={fe.frequency}>
        <Select id="frequency" name="frequency" defaultValue={initial.frequency}>
          {DEBT_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQ_LABEL[f]}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fecha de inicio" htmlFor="startDate" error={fe.startDate}>
          <Input id="startDate" name="startDate" type="date" defaultValue={initial.startDate} required />
        </Field>
        <Field label="Vencimiento final" htmlFor="dueDate" error={fe.dueDate}>
          <Input id="dueDate" name="dueDate" type="date" defaultValue={initial.dueDate} />
        </Field>
      </div>
      <Field label="Próxima cuota" htmlFor="nextDueOn" error={fe.nextDueOn} hint="Avanza sola al registrar una cuota regular.">
        <Input id="nextDueOn" name="nextDueOn" type="date" defaultValue={initial.nextDueOn} />
      </Field>
      <Field label="Cuenta desde la que pagas (opcional)" htmlFor="paymentAccountId" error={fe.paymentAccountId}>
        <Select id="paymentAccountId" name="paymentAccountId" defaultValue={initial.paymentAccountId}>
          <option value="">Ninguna</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Field>
      <Field label="Notas (opcional)" htmlFor="notes" error={fe.notes}>
        <Textarea id="notes" name="notes" defaultValue={initial.notes} maxLength={1000} />
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Guardar deuda'}</Button>
    </form>
  )
}
