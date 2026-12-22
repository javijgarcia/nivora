import Link from 'next/link'
import { AlertCircle, Check, ChevronRight, SkipForward } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import type { DayEntry } from '@/lib/planning/calendar'
import { TYPE_LABEL } from '@/lib/planning/labels'
import { cn } from '@/lib/utils'
import { completeScheduledAction, skipScheduledAction } from './actions'

export const TYPE_COLOR = { income: 'text-income', expense: 'text-expense', transfer: 'text-transfer' } as const
export const TYPE_DOT = { income: 'bg-income', expense: 'bg-expense', transfer: 'bg-transfer' } as const

/** Lista de movimientos de un día: previstos (con acciones) y realizados, siempre diferenciados. */
export function EntryList({ entries, accountName, back, emptyText }: { entries: DayEntry[]; accountName: Map<string, string>; back: string; emptyText?: string }) {
  if (entries.length === 0) return <p className="rounded-card border border-dashed border-border px-4 py-6 text-center text-sm text-muted">{emptyText ?? 'Sin movimientos.'}</p>
  return (
    <ul className="space-y-2" data-testid="entry-list">
      {entries.map((e) => (
        <li key={e.key}>
          <EntryCard entry={e} accountName={accountName} back={back} />
        </li>
      ))}
    </ul>
  )
}

function EntryCard({ entry: e, accountName, back }: { entry: DayEntry; accountName: Map<string, string>; back: string }) {
  const planned = e.kind === 'planned'
  const sign = e.type === 'income' ? 1 : e.type === 'expense' ? -1 : 0
  const where = e.type === 'transfer' && e.toAccountId ? `${accountName.get(e.accountId) ?? '—'} → ${accountName.get(e.toAccountId) ?? '—'}` : (accountName.get(e.accountId) ?? '')
  const inner = (
    <div className="flex items-start gap-3">
      <span className={cn('mt-1.5 size-3 shrink-0 rounded-full', planned ? `border-2 border-current ${TYPE_COLOR[e.type]}` : TYPE_DOT[e.type])} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{e.description || TYPE_LABEL[e.type]}</p>
        <p className="truncate text-xs text-muted">
          {e.date} · {where}
        </p>
        <p className={cn('mt-0.5 flex items-center gap-1 text-xs font-semibold', planned ? (e.overdue ? 'text-danger' : 'text-muted') : 'text-muted')}>
          {planned ? (e.overdue ? <><AlertCircle className="size-3.5" aria-hidden="true" /> Vencido sin confirmar</> : e.fromRule ? 'Previsto · recurrente' : 'Previsto') : e.pending ? 'Realizado · pendiente' : 'Realizado'}
        </p>
      </div>
      <Amount cents={sign * e.cents} signed={sign !== 0} className={cn('shrink-0 font-semibold', TYPE_COLOR[e.type], planned && 'opacity-80')} />
    </div>
  )
  if (!planned) {
    return (
      <Card className="p-3">
        {e.transactionId ? <Link href={`/activity/${e.transactionId}`} className="block">{inner}</Link> : inner}
      </Card>
    )
  }
  return (
    <Card className="space-y-3 border-dashed p-3">
      <Link href={`/calendar/${e.scheduledId}`} className="flex items-center gap-1">
        <div className="min-w-0 flex-1">{inner}</div>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
      </Link>
      <div className="grid grid-cols-2 gap-2">
        <form action={completeScheduledAction}>
          <input type="hidden" name="id" value={e.scheduledId} />
          <input type="hidden" name="back" value={back} />
          <button type="submit" className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-primary text-sm font-semibold text-primary-foreground">
            <Check className="size-4" aria-hidden="true" /> Realizado
          </button>
        </form>
        <form action={skipScheduledAction}>
          <input type="hidden" name="id" value={e.scheduledId} />
          <input type="hidden" name="back" value={back} />
          <button type="submit" className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-surface-2 text-sm font-semibold">
            <SkipForward className="size-4" aria-hidden="true" /> Omitir
          </button>
        </form>
      </div>
    </Card>
  )
}
