import { cn } from '@/lib/utils'

/** Bloque de carga: solo opacidad (barato en móvil). Con «reducir movimiento» queda estático. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-xl bg-surface-2', className)} />
}

/** Contenedor accesible para un estado de carga. */
export function LoadingShell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div aria-busy="true" aria-label="Cargando" role="status" className={cn('space-y-4', className)}>
      {children}
    </div>
  )
}
