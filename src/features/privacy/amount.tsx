'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { formatCents } from '@/lib/money'
import { COUNT_DURATION_MS, interpolateCents, shouldAnimateCount } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { useHideBalances } from './privacy-provider'

export const HIDDEN_AMOUNT = '••••••'

/**
 * Muestra un importe en céntimos, o "••••••" si el usuario ha activado la ocultación.
 *
 * Motion: cuando el importe CAMBIA (no en el primer render) la cifra cuenta hasta el valor nuevo
 * en `--dur-slow`. El texto del DOM es siempre el valor real al terminar (y es el de React desde
 * el primer instante); la animación solo reescribe el nodo de texto mientras dura.
 * Al ocultar/mostrar saldos hay un fundido breve. Con «reducir movimiento» no hay conteo.
 */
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
  const ref = useRef<HTMLSpanElement>(null)
  const lastCents = useRef(cents)
  const lastKey = useRef(`${currency}|${signed}`)
  const prevHidden = useRef(hidden)
  const toggled = prevHidden.current !== hidden

  useEffect(() => {
    prevHidden.current = hidden
  })

  useLayoutEffect(() => {
    const from = lastCents.current
    const key = `${currency}|${signed}`
    const sameFormat = lastKey.current === key
    lastCents.current = cents
    lastKey.current = key
    const node = ref.current?.firstChild
    if (hidden || !node || !sameFormat) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!shouldAnimateCount(from, cents, reduced) || document.hidden) return

    const finalText = formatCents(cents, { currency, signed })
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = (now - start) / COUNT_DURATION_MS
      node.nodeValue = t >= 1 ? finalText : formatCents(interpolateCents(from, cents, t), { currency, signed })
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    node.nodeValue = formatCents(from, { currency, signed })
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      node.nodeValue = finalText // si se interrumpe, siempre queda el valor real
    }
  }, [cents, currency, signed, hidden])

  if (hidden) {
    return (
      <span className={cn('tabular-nums', toggled && 'animate-fade', className)} aria-label="Importe oculto">
        {HIDDEN_AMOUNT}
      </span>
    )
  }
  return (
    <span ref={ref} className={cn('tabular-nums', toggled && 'animate-fade', className)}>
      {formatCents(cents, { currency, signed })}
    </span>
  )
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
        'grid size-11 place-items-center rounded-full text-foreground press hover:bg-surface-2',
        className,
      )}
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  )
}
