'use client'

import { useActionState, useState } from 'react'
import { Check } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { readableOn } from '@/lib/color'
import { cn } from '@/lib/utils'
import { GOAL_COLORS } from '@/schemas/planning'
import { saveGoalAction, type PlanFormState } from './actions'

const ICONS = ['piggy-bank', 'plane', 'car', 'home', 'gift', 'graduation-cap', 'briefcase', 'gem', 'umbrella', 'heart-pulse', 'laptop', 'bike']

export function GoalForm({
  accounts,
  initial,
}: {
  accounts: { id: string; name: string }[]
  initial: { id?: string; name: string; target: string; deadline: string; accountId: string; icon: string; color: string }
}) {
  const [state, action, pending] = useActionState<PlanFormState, FormData>(saveGoalAction, null)
  const [color, setColor] = useState(initial.color)
  const [icon, setIcon] = useState(initial.icon)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-5" noValidate>
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      <input type="hidden" name="color" value={color} />
      <input type="hidden" name="icon" value={icon} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Nombre" htmlFor="name" error={fe.name}>
        <Input id="name" name="name" defaultValue={initial.name} maxLength={60} placeholder="Ej. Fondo de emergencia, Viaje a Japón" autoComplete="off" required />
      </Field>
      <Field label="Importe objetivo" htmlFor="target" error={fe.target}>
        <Input id="target" name="target" inputMode="decimal" defaultValue={initial.target} placeholder="0,00" autoComplete="off" required />
      </Field>
      <Field label="Fecha límite (opcional)" htmlFor="deadline" error={fe.deadline}>
        <Input id="deadline" name="deadline" type="date" defaultValue={initial.deadline} />
      </Field>
      <Field label="Cuenta donde lo guardas (opcional)" htmlFor="accountId" hint="Solo informativo: el objetivo no mueve dinero ni suma nada a tu patrimonio.">
        <Select id="accountId" name="accountId" defaultValue={initial.accountId}>
          <option value="">Ninguna</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </Select>
      </Field>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Icono</legend>
        <div className="flex flex-wrap gap-2">
          {ICONS.map((i) => (
            <button key={i} type="button" aria-label={i} aria-pressed={icon === i} onClick={() => setIcon(i)} className={cn('grid size-12 place-items-center rounded-xl border', icon === i ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-surface')}>
              <CategoryIcon name={i} className="size-5" />
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Color</legend>
        <div className="flex flex-wrap gap-2">
          {GOAL_COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} className="grid size-11 place-items-center rounded-full border-2 border-transparent aria-pressed:border-foreground" style={{ backgroundColor: c, color: readableOn(c) }}>
              {color === c ? <Check className="size-5" aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      </fieldset>
      <Button type="submit" className="w-full" disabled={pending}>{pending ? 'Guardando…' : 'Guardar objetivo'}</Button>
    </form>
  )
}
