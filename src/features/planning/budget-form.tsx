'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { saveBudgetAction, type PlanFormState } from './actions'

export function BudgetForm({
  categories,
  initial,
}: {
  categories: { id: string; label: string }[]
  initial: { id?: string; categoryId: string; amount: string; thresholds: string }
}) {
  const [state, action, pending] = useActionState<PlanFormState, FormData>(saveBudgetAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-5" noValidate>
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Categoría de gasto" htmlFor="categoryId" error={fe.categoryId} hint={initial.id ? 'La categoría no se puede cambiar; crea otro presupuesto si hace falta.' : 'Un presupuesto de categoría principal incluye sus subcategorías.'}>
        {initial.id ? <input type="hidden" name="categoryId" value={initial.categoryId} /> : null}
        <Select id="categoryId" name={initial.id ? undefined : 'categoryId'} defaultValue={initial.categoryId} disabled={Boolean(initial.id)}>
          <option value="">Elige una categoría…</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </Select>
      </Field>
      <Field label="Presupuesto mensual" htmlFor="amount" error={fe.amount}>
        <Input id="amount" name="amount" inputMode="decimal" defaultValue={initial.amount} placeholder="0,00" autoComplete="off" required />
      </Field>
      <Field label="Avisarme al llegar a (%)" htmlFor="thresholds" error={fe.thresholds} hint="Hasta 5 porcentajes separados por comas.">
        <Input id="thresholds" name="thresholds" defaultValue={initial.thresholds} placeholder="50, 80, 100" autoComplete="off" />
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Guardar presupuesto'}</Button>
    </form>
  )
}
