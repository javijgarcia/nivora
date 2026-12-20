'use client'

import { useActionState, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { DASHBOARD_MODULES, moveItem, setVisible, type DashboardModuleId, type LayoutItem } from '@/lib/dashboard-layout'
import { cn } from '@/lib/utils'
import { saveDashboardLayoutAction, type LayoutFormState } from './actions'

const META = new Map<string, (typeof DASHBOARD_MODULES)[number]>(DASHBOARD_MODULES.map((m) => [m.id, m]))

/**
 * Reordenar con ↑/↓ y mostrar/ocultar con un interruptor. (Sin arrastrar: en iPhone el arrastre
 * choca con el scroll y no es accesible con teclado ni lector de pantalla.)
 */
export function CustomizeForm({ initial }: { initial: LayoutItem[] }) {
  const [layout, setLayout] = useState(initial)
  const [state, action, pending] = useActionState<LayoutFormState, FormData>(saveDashboardLayoutAction, null)

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="layout" value={JSON.stringify(layout)} />
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <ul className="space-y-2">
        {layout.map((item, i) => {
          const meta = META.get(item.id)!
          return (
            <li key={item.id} className={cn('flex items-center gap-2 rounded-card border border-border bg-surface px-3 py-2', !item.visible && 'opacity-70')}>
              <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={item.visible}
                  onChange={(e) => setLayout((l) => setVisible(l, item.id as DashboardModuleId, e.target.checked))}
                  className="size-6 shrink-0 accent-[var(--color-brand)]"
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{meta.label}</span>
                  <span className="block truncate text-xs text-muted">{meta.description}</span>
                </span>
              </label>
              <div className="flex shrink-0">
                <button
                  type="button"
                  aria-label={`Subir ${meta.label}`}
                  disabled={i === 0}
                  onClick={() => setLayout((l) => moveItem(l, item.id as DashboardModuleId, 'up'))}
                  className="grid size-11 place-items-center rounded-xl text-muted transition active:bg-surface-2 disabled:opacity-25"
                >
                  <ArrowUp className="size-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Bajar ${meta.label}`}
                  disabled={i === layout.length - 1}
                  onClick={() => setLayout((l) => moveItem(l, item.id as DashboardModuleId, 'down'))}
                  className="grid size-11 place-items-center rounded-xl text-muted transition active:bg-surface-2 disabled:opacity-25"
                >
                  <ArrowDown className="size-5" aria-hidden="true" />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  )
}
