'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * Barra de progreso animada (única para objetivos, presupuestos, deudas e inversiones).
 * Se llena desde 0 al aparecer y se mueve suave cuando cambia el valor. Solo `transform`
 * (la barra se desliza, no se redimensiona). El valor accesible (aria-valuenow) es siempre el real.
 * `celebrate`: si el valor cruza el 100 % en una pantalla ya abierta, un destello discreto.
 */
export function Progress({
  value,
  label,
  valueNow,
  className,
  barClassName,
  color,
  celebrate = false,
}: {
  /** 0–100 (se acota). */
  value: number
  /** Si se da, la barra expone role="progressbar"; si no, es decorativa (aria-hidden). */
  label?: string
  valueNow?: number
  className?: string
  barClassName?: string
  color?: string
  celebrate?: boolean
}) {
  const pct = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0))
  const [shown, setShown] = useState(0)
  const [burst, setBurst] = useState(false)
  const prev = useRef(pct)

  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(pct))
    return () => cancelAnimationFrame(id)
  }, [pct])

  useEffect(() => {
    const crossed = celebrate && prev.current < 100 && pct >= 100
    prev.current = pct
    if (!crossed) return
    setBurst(true)
    const t = setTimeout(() => setBurst(false), 900)
    return () => clearTimeout(t)
  }, [pct, celebrate])

  const a11y = label
    ? { role: 'progressbar' as const, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': valueNow ?? Math.round(pct), 'aria-label': label }
    : { 'aria-hidden': true as const }

  return (
    <div className={cn('h-2 overflow-hidden rounded-full bg-surface-2', burst && 'animate-glow', className)} {...a11y}>
      <div
        className={cn('h-full w-full rounded-full', barClassName)}
        style={{
          transform: `translateX(${shown - 100}%)`,
          transition: 'transform var(--dur-slow) var(--ease-out)',
          backgroundColor: color,
        }}
        data-progress={pct}
      />
    </div>
  )
}
