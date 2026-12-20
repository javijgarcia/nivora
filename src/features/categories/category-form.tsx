'use client'

import { useActionState, useState } from 'react'
import { Check } from 'lucide-react'
import { CATEGORY_ICON_NAMES, CategoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { readableOn } from '@/lib/color'
import { cn } from '@/lib/utils'
import { CATEGORY_COLORS } from '@/schemas/category'
import { createCategoryAction, updateCategoryAction, type CategoryFormState } from './actions'

export interface CategoryFormValues {
  id?: string
  name: string
  kind: 'income' | 'expense'
  parentId: string | null
  icon: string
  color: string
}

export function CategoryForm({
  initial,
  parents,
  canHaveParent,
}: {
  initial: CategoryFormValues
  /** Categorías principales del mismo tipo que pueden ser padre (sin la propia). */
  parents: Array<{ id: string; name: string }>
  /** false si la categoría ya tiene subcategorías (no puede pasar a ser subcategoría). */
  canHaveParent: boolean
}) {
  const editing = Boolean(initial.id)
  const [state, action, pending] = useActionState<CategoryFormState, FormData>(editing ? updateCategoryAction : createCategoryAction, null)
  const [icon, setIcon] = useState(initial.icon)
  const [color, setColor] = useState(initial.color)
  const [name, setName] = useState(initial.name)
  const fe = state?.fieldErrors ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : <input type="hidden" name="kind" value={initial.kind} />}
      <input type="hidden" name="icon" value={icon} />
      <input type="hidden" name="color" value={color} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div className="flex items-center gap-3 rounded-card border border-border bg-surface p-4" aria-label="Vista previa">
        <span className="grid size-12 place-items-center rounded-full" style={{ backgroundColor: color, color: readableOn(color) }}>
          <CategoryIcon name={icon} className="size-6" />
        </span>
        <span className="truncate font-semibold">{name.trim() || 'Nueva categoría'}</span>
      </div>

      <Field label="Nombre" htmlFor="name" error={fe.name}>
        <Input id="name" name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" required />
      </Field>

      {canHaveParent ? (
        <Field label="Categoría principal" htmlFor="parentId" hint="Déjalo en «Ninguna» para una categoría de primer nivel." error={fe.parentId}>
          <Select id="parentId" name="parentId" defaultValue={initial.parentId ?? ''}>
            <option value="">Ninguna</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <>
          <input type="hidden" name="parentId" value="" />
          <p className="text-sm text-muted">Tiene subcategorías, por eso es una categoría principal.</p>
        </>
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Icono</legend>
        <div className="grid grid-cols-6 gap-2">
          {CATEGORY_ICON_NAMES.map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`Icono ${n}`}
              aria-pressed={icon === n}
              onClick={() => setIcon(n)}
              className={cn(
                'grid min-h-11 place-items-center rounded-xl border transition',
                icon === n ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-surface',
              )}
            >
              <CategoryIcon name={n} className="size-5" />
            </button>
          ))}
        </div>
        {fe.icon ? <p role="alert" className="mt-1 text-sm font-medium text-danger">{fe.icon}</p> : null}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Color</legend>
        <div className="flex flex-wrap gap-3">
          {CATEGORY_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Color ${c}`}
              aria-pressed={color === c}
              className={cn('grid size-11 place-items-center rounded-full ring-offset-2 ring-offset-background transition', color === c && 'ring-2 ring-foreground')}
              style={{ backgroundColor: c, color: readableOn(c) }}
            >
              {color === c ? <Check className="size-5" strokeWidth={3} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
        {fe.color ? <p role="alert" className="mt-1 text-sm font-medium text-danger">{fe.color}</p> : null}
      </fieldset>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {editing ? (pending ? 'Guardando…' : 'Guardar cambios') : pending ? 'Creando…' : 'Crear categoría'}
      </Button>
    </form>
  )
}
