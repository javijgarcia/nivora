'use client'

import { useActionState, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { ACCOUNT_TYPE_LABEL } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { todayISO } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ACCOUNT_COLORS, ACCOUNT_TYPES } from '@/schemas/account'
import { createAccountAction, type AccountFormState } from './actions'

export function AccountForm({ timeZone }: { timeZone: string }) {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(createAccountAction, null)
  const [color, setColor] = useState<string>(state?.values?.color || ACCOUNT_COLORS[0])
  const [date, setDate] = useState(state?.values?.initialBalanceDate ?? '')

  // La fecha de hoy se calcula en el cliente para no desajustar la hidratación
  useEffect(() => {
    if (!date) setDate(todayISO(timeZone))
  }, [date, timeZone])

  const fe = state?.fieldErrors ?? {}
  const v = state?.values ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}

      <Field label="Nombre" htmlFor="name" error={fe.name}>
        <Input id="name" name="name" defaultValue={v.name} maxLength={60} required autoComplete="off" placeholder="Ej. Cuenta nómina" />
      </Field>

      <Field label="Tipo" htmlFor="type">
        <Select id="type" name="type" defaultValue={v.type || 'checking'}>
          {ACCOUNT_TYPES.map((t) => (
            <option key={t} value={t}>
              {ACCOUNT_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Entidad (opcional)" htmlFor="institution" error={fe.institution}>
        <Input id="institution" name="institution" defaultValue={v.institution} maxLength={60} autoComplete="off" placeholder="Ej. BBVA" />
      </Field>

      <Field
        label="Saldo inicial"
        htmlFor="initialBalance"
        error={fe.initialBalance}
        hint="Lo que tienes hoy en la cuenta. En una tarjeta de crédito con deuda, ponlo en negativo."
      >
        <Input
          id="initialBalance"
          name="initialBalance"
          defaultValue={v.initialBalance}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
        />
      </Field>

      <Field
        label="Fecha del saldo inicial"
        htmlFor="initialBalanceDate"
        error={fe.initialBalanceDate}
        hint="Los movimientos desde esta fecha (incluida) se suman a este saldo."
      >
        <Input
          id="initialBalanceDate"
          name="initialBalanceDate"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="appearance-none"
          required
        />
      </Field>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Color</legend>
        <input type="hidden" name="color" value={color} />
        <div className="flex flex-wrap gap-3">
          {ACCOUNT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Color ${c}`}
              aria-pressed={color === c}
              className={cn(
                'grid size-11 place-items-center rounded-full text-white ring-offset-2 ring-offset-background transition',
                color === c && 'ring-2 ring-foreground',
              )}
              style={{ backgroundColor: c }}
            >
              {color === c ? <Check className="size-5" strokeWidth={3} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
        {fe.color ? <p role="alert" className="mt-1 text-sm font-medium text-danger">{fe.color}</p> : null}
      </fieldset>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Creando…' : 'Crear cuenta'}
      </Button>
    </form>
  )
}
