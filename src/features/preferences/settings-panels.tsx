'use client'

import { useActionState, useState, useTransition } from 'react'
import { useTheme } from 'next-themes'
import { LogOut, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { signOutAction } from '@/features/auth/actions'
import { useSync } from '@/features/offline/sync-provider'
import { useHideBalances } from '@/features/privacy/privacy-provider'
import { clearLocalData, countOutbox } from '@/lib/offline/outbox'
import { cn } from '@/lib/utils'
import type { ThemePreference } from '@/types/db'
import { updatePreferencesAction, updateProfileAction, type ProfileFormState } from './actions'

export function ProfilePanel({ displayName, email }: { displayName: string; email: string }) {
  const [state, action, pending] = useActionState<ProfileFormState, FormData>(updateProfileAction, null)
  return (
    <Card>
      <h2 className="mb-4 font-semibold">Perfil</h2>
      <form action={action} className="space-y-4" noValidate>
        <Field label="Nombre" htmlFor="displayName" error={state?.fieldErrors?.displayName}>
          <Input id="displayName" name="displayName" defaultValue={displayName} maxLength={80} autoComplete="given-name" />
        </Field>
        <p className="text-sm text-muted">
          Email: <span className="font-medium text-foreground">{email}</span>
        </p>
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        {state?.message ? <Notice tone="success">{state.message}</Notice> : null}
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? 'Guardando…' : 'Guardar'}
        </Button>
      </form>
    </Card>
  )
}

const THEMES: Array<[ThemePreference, string]> = [
  ['system', 'Automático'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
]

export function AppearancePanel({ initialTheme }: { initialTheme: ThemePreference }) {
  const { setTheme } = useTheme()
  const [theme, setLocal] = useState<ThemePreference>(initialTheme)
  const [error, setError] = useState<string | null>(null)

  async function choose(next: ThemePreference) {
    setLocal(next)
    setTheme(next)
    setError(null)
    const res = await updatePreferencesAction({ theme: next }).catch(() => ({ ok: false as const, error: '' }))
    if (!res.ok) setError('Se aplicó en este dispositivo, pero no se pudo guardar en tu cuenta (¿sin conexión?).')
  }

  return (
    <Card>
      <h2 className="mb-3 font-semibold">Apariencia</h2>
      <div role="radiogroup" aria-label="Tema" className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-2 p-1">
        {THEMES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            onClick={() => void choose(value)}
            className={cn(
              'min-h-11 rounded-xl text-sm font-semibold transition',
              theme === value ? 'bg-surface shadow-card' : 'text-muted',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {error ? <p className="mt-2 text-sm text-muted">{error}</p> : null}
    </Card>
  )
}

export function PrivacyPanel({ initialAutoHide }: { initialAutoHide: boolean }) {
  const { hidden, toggle } = useHideBalances()
  const [autoHide, setAutoHide] = useState(initialAutoHide)

  async function changeAutoHide(next: boolean) {
    setAutoHide(next)
    const res = await updatePreferencesAction({ auto_hide_on_open: next }).catch(() => ({ ok: false as const }))
    if (!res.ok) setAutoHide(!next)
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">Privacidad</h2>
      <p className="mb-3 text-sm text-muted">
        Ocultar importes es solo visual: sirve para que nadie los vea por encima de tu hombro. No cifra tus datos.
      </p>
      <div className="divide-y divide-border">
        <Toggle label="Ocultar saldos ahora" checked={hidden} onChange={toggle} />
        <Toggle label="Ocultar saldos al abrir la app" checked={autoHide} onChange={() => void changeAutoHide(!autoHide)} />
      </div>
    </Card>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4">
      <span className="font-medium">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onChange}
        className={cn(
          'relative h-8 w-14 shrink-0 rounded-full transition',
          checked ? 'bg-brand' : 'bg-surface-2 ring-1 ring-border',
        )}
      >
        <span
          className={cn(
            'absolute left-1 top-1 size-6 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-0',
          )}
        />
      </button>
    </div>
  )
}

export function OfflinePanel() {
  const { online, pending, failed, syncing, syncNow } = useSync()
  return (
    <Card>
      <h2 className="mb-1 font-semibold">Datos sin conexión</h2>
      <p className="text-sm text-muted">
        Los movimientos que registras sin internet se guardan en este dispositivo y se envían solos al volver la conexión.
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
        <Stat label="Conexión" value={online ? 'Sí' : 'No'} />
        <Stat label="Pendientes" value={String(pending)} />
        <Stat label="Con error" value={String(failed)} />
      </dl>
      <Button variant="secondary" className="mt-4" onClick={() => void syncNow()} disabled={!online || syncing}>
        <RefreshCw className={cn('size-4', syncing && 'animate-spin')} aria-hidden="true" />
        {syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
      </Button>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-2 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-lg font-bold">{value}</dd>
    </div>
  )
}

export function AccountPanel({ userId }: { userId: string }) {
  const { online, syncNow } = useSync()
  const [busy, startTransition] = useTransition()
  const [message, setMessage] = useState<string | null>(null)

  function signOut() {
    startTransition(async () => {
      setMessage(null)
      // 1) Intentar enviar lo pendiente antes de borrar los datos locales
      if (online) await syncNow()
      const { pending, failed } = await countOutbox(userId)
      const unsent = pending + failed
      if (unsent > 0) {
        const ok = window.confirm(
          `Hay ${unsent} ${unsent === 1 ? 'movimiento' : 'movimientos'} sin sincronizar que se perderán si cierras sesión ahora.\n\n¿Cerrar sesión igualmente?`,
        )
        if (!ok) return
      }
      // 2) Borrar datos financieros del dispositivo y 3) cerrar sesión en el servidor
      await clearLocalData()
      await signOutAction()
    })
  }

  return (
    <Card>
      <h2 className="mb-1 font-semibold">Sesión</h2>
      <p className="mb-3 text-sm text-muted">
        Al cerrar sesión se borran de este dispositivo tus datos locales (cuentas, categorías y movimientos pendientes).
      </p>
      {message ? <Notice className="mb-3">{message}</Notice> : null}
      <Button variant="danger" onClick={signOut} disabled={busy}>
        <LogOut className="size-4" aria-hidden="true" />
        {busy ? 'Cerrando…' : 'Cerrar sesión'}
      </Button>
    </Card>
  )
}
