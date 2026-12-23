import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

/**
 * `hero`: tarjeta destacada petróleo con texto claro, igual en modo claro y oscuro.
 * (No se resuelve pasando `bg-*` por className: dos clases de fondo compiten y gana la de menor orden en el CSS.)
 */
export function Card({
  className,
  variant = 'surface',
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: 'surface' | 'hero' }) {
  return (
    <div
      className={cn(
        'rounded-card border p-4 shadow-card',
        variant === 'hero'
          ? 'border-white/10 bg-[linear-gradient(135deg,#102B35_0%,#1B4A55_100%)] text-[#F4F7F5]'
          : 'border-border bg-surface',
        className,
      )}
      {...props}
    />
  )
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-base font-semibold">{children}</h2>
      {action}
    </div>
  )
}

export function Notice({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'error' | 'success' | 'warning'
  children: React.ReactNode
  className?: string
}) {
  const tones = {
    info: 'bg-surface-2 text-foreground',
    error: 'border border-danger/40 bg-danger/10 text-danger',
    success: 'border border-income/40 bg-income/10 text-income',
    warning: 'border border-border bg-surface-2 text-foreground',
  }
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-xl px-4 py-3 text-sm font-medium', tones[tone], className)}
    >
      {children}
    </div>
  )
}
