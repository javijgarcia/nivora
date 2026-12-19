import { ArrowLeftRight } from 'lucide-react'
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
    <li className="flex items-center gap-3 py-3">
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
        <p className="truncate font-medium">{title}</p>
        <p className="truncate text-sm text-muted">
          {isTransfer ? (t.direction === 'in' ? 'Entrada' : 'Salida') : (t.categoryName ?? 'Sin categoría')} · {t.accountName}
          {t.status === 'pending' ? ' · Pendiente' : ''}
        </p>
      </div>
      <Amount
        cents={sign * t.amountCents}
        signed
        className={cn(
          'shrink-0 font-semibold',
          isTransfer ? 'text-foreground' : t.type === 'income' ? 'text-income' : 'text-foreground',
        )}
      />
    </li>
  )
}
