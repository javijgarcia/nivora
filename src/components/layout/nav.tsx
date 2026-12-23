'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, House, Landmark, Plus, ReceiptText, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Wordmark } from '@/components/ui/logo'

const items = [
  { href: '/', label: 'Inicio', icon: House, match: (p: string) => p === '/' },
  { href: '/activity', label: 'Actividad', icon: ReceiptText, match: (p: string) => p.startsWith('/activity') },
  { href: '/add', label: 'Añadir', icon: Plus, match: (p: string) => p.startsWith('/add'), primary: true },
  { href: '/calendar', label: 'Calendario', icon: CalendarDays, match: (p: string) => p.startsWith('/calendar') },
  {
    href: '/wealth',
    label: 'Patrimonio',
    icon: Landmark,
    match: (p: string) => p.startsWith('/wealth') || p.startsWith('/accounts'),
  },
] as const

/** Navegación inferior fija (móvil). El botón Añadir destaca en el centro. */
export function BottomNav() {
  const pathname = usePathname()
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5 items-end px-2">
        {items.map((item) => {
          const active = item.match(pathname)
          const Icon = item.icon
          if ('primary' in item && item.primary) {
            return (
              <li key={item.href} className="flex justify-center">
                <Link
                  href={item.href}
                  aria-label="Añadir movimiento"
                  aria-current={active ? 'page' : undefined}
                  className="-mt-5 grid size-14 place-items-center rounded-full bg-accent text-accent-foreground shadow-card ring-4 ring-surface transition active:scale-95"
                >
                  <Icon className="size-7" strokeWidth={2.5} aria-hidden="true" />
                </Link>
              </li>
            )
          }
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition',
                  active ? 'text-foreground' : 'text-muted',
                )}
              >
                <Icon className={cn('size-6', active && 'text-brand')} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Barra lateral (tablet y escritorio). */
export function Sidebar() {
  const pathname = usePathname()
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface p-4 md:flex">
      <Link href="/" className="mb-8 mt-2 px-2" aria-label="Óbolos, ir al inicio">
        <Wordmark />
      </Link>
      <nav aria-label="Navegación principal" className="flex flex-1 flex-col gap-1">
        {items.map((item) => {
          const active = item.match(pathname)
          const Icon = item.icon
          const primary = 'primary' in item && item.primary
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-12 items-center gap-3 rounded-xl px-3 font-medium transition',
                primary
                  ? 'mb-2 bg-accent text-accent-foreground hover:brightness-95'
                  : active
                    ? 'bg-surface-2 text-foreground'
                    : 'text-muted hover:bg-surface-2 hover:text-foreground',
              )}
            >
              <Icon className="size-5" aria-hidden="true" />
              {primary ? 'Añadir movimiento' : item.label}
            </Link>
          )
        })}
      </nav>
      <Link
        href="/settings"
        aria-current={pathname.startsWith('/settings') ? 'page' : undefined}
        className={cn(
          'flex min-h-12 items-center gap-3 rounded-xl px-3 font-medium transition hover:bg-surface-2',
          pathname.startsWith('/settings') ? 'bg-surface-2' : 'text-muted hover:text-foreground',
        )}
      >
        <Settings className="size-5" aria-hidden="true" />
        Configuración
      </Link>
    </aside>
  )
}
