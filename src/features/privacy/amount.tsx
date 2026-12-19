'use client'

import { Eye, EyeOff } from 'lucide-react'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { useHideBalances } from './privacy-provider'

export const HIDDEN_AMOUNT = '••••••'

/** Muestra un importe en céntimos, o "••••••" si el usuario ha activado la ocultación. */
export function Amount({
  cents,
  currency = 'EUR',
  signed = false,
  className,
}: {
  cents: number
  currency?: string
  signed?: boolean
  className?: string
}) {
  const { hidden } = useHideBalances()
  if (hidden) {
    return (
      <span className={cn('tabular-nums', className)} aria-label="Importe oculto">
        {HIDDEN_AMOUNT}
      </span>
    )
  }
  return <span className={cn('tabular-nums', className)}>{formatCents(cents, { currency, signed })}</span>
}

export function HideBalancesButton({ className }: { className?: string }) {
  const { hidden, toggle } = useHideBalances()
  const Icon = hidden ? EyeOff : Eye
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={hidden}
      aria-label={hidden ? 'Mostrar saldos' : 'Ocultar saldos'}
      className={cn(
        'grid size-11 place-items-center rounded-full text-foreground transition hover:bg-surface-2 active:scale-95',
        className,
      )}
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  )
}
