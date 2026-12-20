'use client'

import { CategoryIcon } from '@/components/icons'
import { readableOn } from '@/lib/color'
import { cn } from '@/lib/utils'
import type { CategoryKind } from '@/types/db'

export interface PickerCategory {
  id: string
  name: string
  kind: CategoryKind
  icon: string
  color: string
  parent_id?: string | null
}

/**
 * Selector de categoría con un nivel de subcategorías.
 * Un único valor (`value`): el id de la categoría elegida, sea principal o subcategoría.
 */
export function CategoryPicker({
  categories,
  kind,
  value,
  onChange,
}: {
  categories: PickerCategory[]
  kind: CategoryKind
  value: string | null
  onChange: (id: string | null) => void
}) {
  const ofKind = categories.filter((c) => c.kind === kind)
  const tops = ofKind.filter((c) => !c.parent_id)
  const selected = ofKind.find((c) => c.id === value)
  const activeTopId = selected ? (selected.parent_id ?? selected.id) : null
  const children = activeTopId ? ofKind.filter((c) => c.parent_id === activeTopId) : []

  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Categoría</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {tops.map((c) => {
          const active = activeTopId === c.id
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(value === c.id ? null : c.id)}
              className={cn(
                'flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl border px-1 py-2 text-center text-xs font-medium transition active:scale-95',
                active ? 'border-transparent' : 'border-border bg-surface text-foreground',
              )}
              style={active ? { backgroundColor: c.color, color: readableOn(c.color) } : undefined}
            >
              <span
                className={cn('grid size-8 place-items-center rounded-full', active && 'bg-black/10')}
                style={active ? undefined : { backgroundColor: c.color, color: readableOn(c.color) }}
              >
                <CategoryIcon name={c.icon} className="size-4" />
              </span>
              <span className="line-clamp-2 leading-tight">{c.name}</span>
            </button>
          )
        })}
      </div>
      {children.length > 0 ? (
        <div className="mt-3" role="group" aria-label="Subcategoría">
          <p className="mb-1.5 text-xs font-medium text-muted">Subcategoría (opcional)</p>
          <div className="flex flex-wrap gap-2">
            {children.map((c) => {
              const active = value === c.id
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(active ? activeTopId : c.id)}
                  className={cn(
                    'min-h-10 rounded-full border px-4 text-sm font-medium transition',
                    active ? 'border-transparent' : 'border-border bg-surface',
                  )}
                  style={active ? { backgroundColor: c.color, color: readableOn(c.color) } : undefined}
                >
                  {c.name}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </fieldset>
  )
}
