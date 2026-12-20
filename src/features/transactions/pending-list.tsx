'use client'

import { ArrowLeftRight, CloudOff, RotateCw, TriangleAlert, Trash2 } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Amount } from '@/features/privacy/amount'
import { useLocalReference, useOutboxItems } from '@/features/offline/hooks'
import { readableOn } from '@/lib/color'
import { discardOutboxItem, retryOutboxItem } from '@/lib/offline/outbox'
import { formatDayLabel, todayISO } from '@/lib/dates'
import type { CachedCategory, OutboxItem } from '@/lib/offline/db'
import { cn } from '@/lib/utils'

function describeItem(
  item: OutboxItem,
  accountName: Map<string, string>,
  categoryById: Map<string, CachedCategory>,
) {
  if (item.kind === 'transfer') {
    const p = item.payload
    return {
      category: undefined,
      color: '#3A68A8',
      title: p.description || 'Traspaso',
      where: `${accountName.get(p.fromAccountId) ?? 'Cuenta'} → ${accountName.get(p.toAccountId) ?? 'Cuenta'}`,
      sign: 1 as 1 | -1,
    }
  }
  const p = item.payload
  const category = p.categoryId ? categoryById.get(p.categoryId) : undefined
  return {
    category,
    color: category?.color ?? '#7A8F96',
    title: p.description || category?.name || (p.type === 'income' ? 'Ingreso' : 'Gasto'),
    where: accountName.get(p.accountId) ?? 'Cuenta',
    sign: (p.type === 'income' ? 1 : -1) as 1 | -1,
  }
}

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
          const failed = item.status === 'failed'
          const d = describeItem(item, accountName, categoryById)
          const isTransfer = item.kind === 'transfer'
          const cat = d.category
          const color = d.color
          const title = d.title
          const where = d.where
          const signed = d.sign
          const p = { occurredOn: item.payload.occurredOn, amountCents: item.payload.amountCents }
          return (
            <li key={item.id} className="py-3">
              <div className="flex items-center gap-3">
                <span
                  className="grid size-11 shrink-0 place-items-center rounded-full"
                  style={{ backgroundColor: color, color: readableOn(color) }}
                >
                  {isTransfer ? (
                    <ArrowLeftRight className="size-5" aria-hidden="true" />
                  ) : (
                    <CategoryIcon name={cat?.icon} className="size-5" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{title}</p>
                  <p className="truncate text-sm text-muted">
                    {formatDayLabel(p.occurredOn, today)} · {where}
                  </p>
                </div>
                <Amount
                  cents={(isTransfer ? 1 : signed) * p.amountCents}
                  signed={!isTransfer}
                  className={cn('shrink-0 font-semibold', signed === 1 && !isTransfer ? 'text-income' : 'text-foreground')}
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
