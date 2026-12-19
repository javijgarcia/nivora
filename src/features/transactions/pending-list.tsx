'use client'

import { CloudOff, RotateCw, TriangleAlert, Trash2 } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Amount } from '@/features/privacy/amount'
import { useLocalReference, useOutboxItems } from '@/features/offline/hooks'
import { readableOn } from '@/lib/color'
import { discardOutboxItem, retryOutboxItem } from '@/lib/offline/outbox'
import { formatDayLabel, todayISO } from '@/lib/dates'
import { cn } from '@/lib/utils'

/**
 * Movimientos guardados en el dispositivo que aún no están en el servidor.
 * Se muestran aparte de los sincronizados para no mezclar lo real con lo pendiente.
 */
export function PendingList({ userId, timeZone }: { userId: string | null; timeZone?: string }) {
  const items = useOutboxItems(userId)
  const { accounts, categories } = useLocalReference()
  if (items.length === 0) return null

  const accountName = new Map(accounts.map((a) => [a.id, a.name]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const today = todayISO(timeZone)

  return (
    <section aria-label="Pendientes de sincronizar" className="mb-6">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-muted">
        <CloudOff className="size-4" aria-hidden="true" />
        Pendientes de sincronizar ({items.length})
      </h2>
      <ul className="divide-y divide-border rounded-card border border-dashed border-border bg-surface px-4">
        {items.map((item) => {
          const p = item.payload
          const cat = p.categoryId ? categoryById.get(p.categoryId) : undefined
          const failed = item.status === 'failed'
          return (
            <li key={item.id} className="py-3">
              <div className="flex items-center gap-3">
                <span
                  className="grid size-11 shrink-0 place-items-center rounded-full"
                  style={{ backgroundColor: cat?.color ?? '#7A8F96', color: readableOn(cat?.color ?? '#7A8F96') }}
                >
                  <CategoryIcon name={cat?.icon} className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {p.description || cat?.name || (p.type === 'income' ? 'Ingreso' : 'Gasto')}
                  </p>
                  <p className="truncate text-sm text-muted">
                    {formatDayLabel(p.occurredOn, today)} · {accountName.get(p.accountId) ?? 'Cuenta'}
                  </p>
                </div>
                <Amount
                  cents={(p.type === 'income' ? 1 : -1) * p.amountCents}
                  signed
                  className={cn('shrink-0 font-semibold', p.type === 'income' ? 'text-income' : 'text-foreground')}
                />
              </div>
              {failed ? (
                <div className="mt-2 rounded-xl bg-danger/10 p-3 text-sm text-danger">
                  <p className="flex items-start gap-2 font-medium">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    El servidor rechazó este movimiento: {item.error}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void retryOutboxItem(item.id)}>
                      <RotateCw className="size-4" aria-hidden="true" /> Reintentar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void discardOutboxItem(item.id)}>
                      <Trash2 className="size-4" aria-hidden="true" /> Descartar
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 pl-14 text-xs font-medium text-muted">Guardado en este dispositivo · pendiente de enviar</p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
