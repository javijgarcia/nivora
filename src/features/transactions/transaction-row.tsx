import Link from 'next/link'
import { ArrowLeftRight, StickyNote } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { Amount } from '@/features/privacy/amount'
import { readableOn } from '@/lib/color'
import { cn } from '@/lib/utils'
import type { TransactionView } from './queries'

export function TransactionRow({ t }: { t: TransactionView }) {
  const isTransfer = t.type === 'transfer'
  const sign = t.type === 'income' || (isTransfer && t.direction === 'in') ? 1 : -1
  const title = t.description || (isTransfer ? 'Traspaso' : (t.categoryName ?? (t.type === 'income' ? 'Ingreso' : 'Gasto')))
  const color = isTransfer ? '#3A68A8' : (t.categoryColor ?? '#7A8F96')

  return (
    <li>
      <Link
        href={`/activity/${t.id}`}
        className="-mx-4 flex items-center gap-3 rounded-xl px-4 py-3 transition active:bg-surface-2"
      >
        <span
          className="grid size-11 shrink-0 place-items-center rounded-full"
          style={{ backgroundColor: color, color: readableOn(color) }}
        >
          {isTransfer ? (
            <ArrowLeftRight className="size-5" aria-hidden="true" />
          ) : (
            <CategoryIcon name={t.categoryIcon} className="size-5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-medium">
            <span className="truncate">{title}</span>
            {t.notes ? <StickyNote className="size-3.5 shrink-0 text-muted" aria-label="Tiene notas" /> : null}
          </p>
          <p className="truncate text-sm text-muted">
            {isTransfer ? (t.direction === 'in' ? 'Entrada' : 'Salida') : (t.categoryName ?? 'Sin categoría')} · {t.accountName}
            {t.status === 'pending' ? ' · Pendiente' : ''}
          </p>
          {t.tags.length > 0 ? (
            <p className="truncate text-xs text-muted">{t.tags.map((x) => `#${x}`).join(' ')}</p>
          ) : null}
        </div>
        <Amount
          cents={sign * t.amountCents}
          signed
          className={cn(
            'shrink-0 font-semibold',
            isTransfer ? 'text-foreground' : t.type === 'income' ? 'text-income' : 'text-foreground',
            t.status === 'pending' && 'opacity-60',
          )}
        />
      </Link>
    </li>
  )
}
