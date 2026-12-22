'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { FREQUENCIES, FREQUENCY_LABEL, TYPE_LABEL } from '@/lib/planning/labels'
import { cn } from '@/lib/utils'
import type { RecurrenceFrequency } from '@/types/db'
import { saveEventAction, saveRuleAction, type PlanFormState } from './actions'

export interface FormAccount {
  id: string
  name: string
}
export interface FormCategory {
  id: string
  name: string
  kind: 'income' | 'expense'
  parent_id: string | null
}

export interface ScheduleInitial {
  id?: string
  type: 'income' | 'expense' | 'transfer'
  amount: string
  description: string
  accountId: string
  toAccountId: string
  categoryId: string
  notes: string
  // evento
  scheduledOn?: string
  // regla
  frequency?: RecurrenceFrequency
  customDays?: string
  startDate?: string
  endDate?: string
  isActive?: boolean
}

function categoryOptions(categories: FormCategory[], kind: 'income' | 'expense') {
  const ofKind = categories.filter((c) => c.kind === kind)
  const out: { id: string; label: string }[] = []
  for (const t of ofKind.filter((c) => !c.parent_id)) {
    out.push({ id: t.id, label: t.name })
    for (const c of ofKind.filter((x) => x.parent_id === t.id)) out.push({ id: c.id, label: `— ${c.name}` })
  }
  return out
}

/** Formulario común: serie recurrente (mode="rule") o evento/ocurrencia única (mode="event"). */
export function ScheduleForm({
  mode,
  accounts,
  categories,
  initial,
  submitLabel,
}: {
  mode: 'rule' | 'event'
  accounts: FormAccount[]
  categories: FormCategory[]
  initial: ScheduleInitial
  submitLabel: string
}) {
  const [state, action, pending] = useActionState<PlanFormState, FormData>(mode === 'rule' ? saveRuleAction : saveEventAction, null)
  const [type, setType] = useState(initial.type)
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(initial.frequency ?? 'monthly')
  const fe = state?.fieldErrors ?? {}
  const cats = type === 'transfer' ? [] : categoryOptions(categories, type)

  return (
    <form action={action} className="space-y-5" noValidate>
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      <input type="hidden" name="type" value={type} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div role="radiogroup" aria-label="Tipo" className="grid grid-cols-3 gap-2">
        {(['expense', 'income', 'transfer'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => setType(t)}
            className={cn('min-h-12 rounded-xl border text-sm font-semibold', type === t ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-surface')}
          >
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>

      <Field label="Importe" htmlFor="amount" error={fe.amount}>
        <Input id="amount" name="amount" inputMode="decimal" defaultValue={initial.amount} placeholder="0,00" autoComplete="off" required />
      </Field>
      <Field label="Descripción" htmlFor="description" error={fe.description}>
        <Input id="description" name="description" defaultValue={initial.description} maxLength={200} placeholder="Ej. Alquiler, Netflix, Nómina…" autoComplete="off" />
      </Field>

      <Field label={type === 'transfer' ? 'Cuenta de origen' : 'Cuenta'} htmlFor="accountId" error={fe.accountId}>
        <Select id="accountId" name="accountId" defaultValue={initial.accountId}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      {type === 'transfer' ? (
        <Field label="Cuenta de destino" htmlFor="toAccountId" error={fe.toAccountId}>
          <Select id="toAccountId" name="toAccountId" defaultValue={initial.toAccountId}>
            <option value="">Elige una cuenta…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <Field label="Categoría" htmlFor="categoryId" error={fe.categoryId}>
          <Select id="categoryId" name="categoryId" defaultValue={initial.categoryId} key={type}>
            <option value="">Sin categoría</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {mode === 'event' ? (
        <Field label="Fecha" htmlFor="scheduledOn" error={fe.scheduledOn}>
          <Input id="scheduledOn" name="scheduledOn" type="date" defaultValue={initial.scheduledOn} required />
        </Field>
      ) : (
        <>
          <Field label="Periodicidad" htmlFor="frequency" error={fe.frequency}>
            <Select id="frequency" name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABEL[f]}
                </option>
              ))}
            </Select>
          </Field>
          {frequency === 'custom' ? (
            <Field label="Repetir cada (días)" htmlFor="customDays" error={fe.customDays}>
              <Input id="customDays" name="customDays" inputMode="numeric" defaultValue={initial.customDays} placeholder="Ej. 10" />
            </Field>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Primera fecha" htmlFor="startDate" error={fe.startDate}>
              <Input id="startDate" name="startDate" type="date" defaultValue={initial.startDate} required />
            </Field>
            <Field label="Fecha final (opcional)" htmlFor="endDate" error={fe.endDate}>
              <Input id="endDate" name="endDate" type="date" defaultValue={initial.endDate} />
            </Field>
          </div>
          <label className="flex min-h-12 items-center gap-3 text-sm">
            <input type="checkbox" name="isActive" className="size-5" defaultChecked={initial.isActive ?? true} />
            <span>
              <span className="block font-medium">Activa</span>
              <span className="block text-muted">Desmárcala para pausarla: no se generarán nuevas ocurrencias.</span>
            </span>
          </label>
        </>
      )}

      <Field label="Notas (opcional)" htmlFor="notes" error={fe.notes}>
        <Textarea id="notes" name="notes" defaultValue={initial.notes} maxLength={1000} />
      </Field>

      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Guardando…' : submitLabel}
      </Button>
    </form>
  )
}
