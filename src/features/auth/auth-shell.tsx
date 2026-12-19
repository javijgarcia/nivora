import { Wordmark } from '@/components/ui/logo'

/** Marco común de las pantallas de acceso. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-10"
      style={{ paddingTop: 'max(2.5rem, env(safe-area-inset-top))', paddingBottom: 'max(2.5rem, env(safe-area-inset-bottom))' }}
    >
      <div className="mb-8 flex flex-col items-center text-center">
        <Wordmark />
        <p className="mt-2 text-sm text-muted">Tu dinero. Tu visión. Tu control.</p>
      </div>
      <div className="rounded-card border border-border bg-surface p-6 shadow-card">
        <h1 className="text-xl font-bold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
        <div className="mt-5">{children}</div>
      </div>
      {footer ? <div className="mt-6 text-center text-sm text-muted">{footer}</div> : null}
    </main>
  )
}
