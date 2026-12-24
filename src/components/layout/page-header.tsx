import { cn } from '@/lib/utils'

/** Cabecera de página con título (y acciones a la derecha). Respeta la zona segura superior de iOS. */
export function PageHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: string
  subtitle?: string
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <header className={cn('mb-5 flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </header>
  )
}

/** Contenedor estándar de contenido (ancho máximo + espacio para la navegación inferior). */
export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('page-enter mx-auto w-full max-w-2xl px-4 pt-5 md:pt-8', className)}>{children}</div>
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-border px-6 py-10 text-center">
      {icon ? <div className="grid size-12 place-items-center rounded-full bg-surface-2 text-muted">{icon}</div> : null}
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="max-w-sm text-sm text-muted">{description}</p> : null}
      {action}
    </div>
  )
}
