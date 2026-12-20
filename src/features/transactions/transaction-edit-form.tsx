'use client'

import { useActionState, useState } from 'react'
import { CategoryPicker, type PickerCategory } from '@/components/category-picker'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { centsToInputString } from '@/lib/money'
import { tagsToText } from '@/lib/tags'
import { cn } from '@/lib/utils'
import { updateTransactionAction, updateTransferAction, type TxFormState } from './actions'

export interface EditAccount {
  id: string
  name: string
  is_archived: boolean
}

export function TransactionEditForm({
  tx,
  accounts,
  categories,
}: {
  tx: {
    id: string
    type: 'income' | 'expense'
    status: 'posted' | 'pending'
    amountCents: number
    accountId: string
    categoryId: string | null
    description: string
    notes: string | null
    tags: string[]
    occurredOn: string
  }
  accounts: EditAccount[]
  categories: PickerCategory[]
}) {
  const [state, action, pending] = useActionState<TxFormState, FormData>(updateTransactionAction, null)
  const [type, setType] = useState(tx.type)
  const [categoryId, setCategoryId] = useState<string | null>(tx.categoryId)
  const fe = state?.fieldErrors ?? {}

  function changeType(next: 'income' | 'expense') {
    if (next === type) return
    setType(next)
    setCategoryId(null) // la categoría de un tipo no vale para el otro
  }

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="id" value={tx.id} />
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="categoryId" value={categoryId ?? ''} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div role="radiogroup" aria-label="Tipo de movimiento" className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1">
        {(
          [
            ['expense', 'Gasto'],
            ['income', 'Ingreso'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={type === value}
            onClick={() => changeType(value)}
            className={cn('min-h-11 rounded-xl text-base font-semibold transition', type === value ? 'bg-surface text-foreground shadow-card' : 'text-muted')}
          >
            {label}
          </button>
        ))}
      </div>

      <Field label="Importe (€)" htmlFor="amount" error={fe.amount}>
        <Input id="amount" name="amount" inputMode="decimal" autoComplete="off" defaultValue={centsToInputString(tx.amountCents)} />
      </Field>

      <Field label="Cuenta" htmlFor="accountId" error={fe.accountId}>
        <Select id="accountId" name="accountId" defaultValue={tx.accountId}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.is_archived ? ' (archivada)' : ''}
            </option>
          ))}
        </Select>
      </Field>

      <CategoryPicker categories={categories} kind={type} value={categoryId} onChange={setCategoryId} />
      {fe.categoryId ? <p role="alert" className="text-sm font-medium text-danger">{fe.categoryId}</p> : null}

      <Field label="Descripción" htmlFor="description" error={fe.description}>
        <Input id="description" name="description" defaultValue={tx.description} maxLength={200} autoComplete="off" />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Fecha" htmlFor="occurredOn" error={fe.occurredOn}>
          <Input id="occurredOn" name="occurredOn" type="date" defaultValue={tx.occurredOn} className="appearance-none" />
        </Field>
        <Field label="Estado" htmlFor="status">
          <Select id="status" name="status" defaultValue={tx.status}>
            <option value="posted">Realizado</option>
            <option value="pending">Pendiente</option>
          </Select>
        </Field>
      </div>
      {fe.occurredOn ? null : (
        <p className="-mt-3 text-xs text-muted">Los pendientes no cuentan en el saldo hasta que los marques como realizados.</p>
      )}

      <Field label="Etiquetas" htmlFor="tags" hint="Separadas por espacios o comas. Máx. 10." error={fe.tags}>
        <Input id="tags" name="tags" defaultValue={tagsToText(tx.tags)} autoComplete="off" placeholder="#viaje #trabajo" />
      </Field>

      <Field label="Notas" htmlFor="notes" error={fe.notes}>
        <Textarea id="notes" name="notes" defaultValue={tx.notes ?? ''} maxLength={1000} />
      </Field>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Guardando…' : 'Guardar cambios'}
      </Button>
    </form>
  )
}

export function TransferEditForm({
  transfer,
  accounts,
}: {
  transfer: {
    id: string
    fromAccountId: string
    toAccountId: string
    amountCents: number
    occurredOn: string
    description: string
    notes: string | null
  }
  accounts: EditAccount[]
}) {
  const [state, action, pending] = useActionState<TxFormState, FormData>(updateTransferAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="transferId" value={transfer.id} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}

      <Field label="Importe (€)" htmlFor="amount" error={fe.amount}>
        <Input id="amount" name="amount" inputMode="decimal" autoComplete="off" defaultValue={centsToInputString(transfer.amountCents)} />
      </Field>
      <Field label="Desde" htmlFor="fromAccountId" error={fe.fromAccountId}>
        <Select id="fromAccountId" name="fromAccountId" defaultValue={transfer.fromAccountId}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.is_archived ? ' (archivada)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Hacia" htmlFor="toAccountId" error={fe.toAccountId}>
        <Select id="toAccountId" name="toAccountId" defaultValue={transfer.toAccountId}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.is_archived ? ' (archivada)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Descripción" htmlFor="description" error={fe.description}>
        <Input id="description" name="description" defaultValue={transfer.description} maxLength={200} autoComplete="off" />
      </Field>
      <Field label="Fecha" htmlFor="occurredOn" error={fe.occurredOn}>
        <Input id="occurredOn" name="occurredOn" type="date" defaultValue={transfer.occurredOn} className="appearance-none" />
      </Field>
      <Field label="Notas" htmlFor="notes" error={fe.notes}>
        <Textarea id="notes" name="notes" defaultValue={transfer.notes ?? ''} maxLength={500} />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Guardando…' : 'Guardar cambios'}
      </Button>
    </form>
  )
}
