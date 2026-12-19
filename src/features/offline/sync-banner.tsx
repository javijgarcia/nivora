'use client'

import { CloudOff, CloudUpload, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useSync } from './sync-provider'

/** Franja discreta con el estado de la conexión y de la cola de sincronización. */
export function SyncBanner() {
  const { online, pending, failed, syncing, stopReason, syncNow } = useSync()

  if (!online) {
    return (
      <Banner icon={<CloudOff className="size-4" aria-hidden="true" />} tone="warn">
        Sin conexión.{' '}
        {pending > 0
          ? `${pending} ${pending === 1 ? 'movimiento guardado' : 'movimientos guardados'} en el dispositivo; se enviarán al volver la conexión.`
          : 'Puedes seguir registrando movimientos: se guardarán en el dispositivo.'}
      </Banner>
    )
  }
  if (pending > 0) {
    return (
      <Banner icon={<CloudUpload className="size-4" aria-hidden="true" />} tone="info">
        {syncing
          ? 'Sincronizando…'
          : stopReason === 'auth'
            ? `${pending} pendiente${pending === 1 ? '' : 's'}: tu sesión ha caducado, vuelve a iniciar sesión.`
            : `${pending} ${pending === 1 ? 'movimiento pendiente' : 'movimientos pendientes'} de sincronizar.`}{' '}
        {!syncing ? (
          <button type="button" onClick={() => void syncNow()} className="font-semibold underline underline-offset-2">
            Reintentar
          </button>
        ) : null}
      </Banner>
    )
  }
  if (failed > 0) {
    return (
      <Banner icon={<TriangleAlert className="size-4" aria-hidden="true" />} tone="error">
        {failed} {failed === 1 ? 'movimiento no se pudo guardar' : 'movimientos no se pudieron guardar'}.{' '}
        <Link href="/activity" className="font-semibold underline underline-offset-2">
          Revisar
        </Link>
      </Banner>
    )
  }
  return null
}

function Banner({
  icon,
  tone,
  children,
}: {
  icon: React.ReactNode
  tone: 'info' | 'warn' | 'error'
  children: React.ReactNode
}) {
  const tones = {
    info: 'bg-surface-2 text-foreground',
    warn: 'bg-accent/25 text-foreground',
    error: 'bg-danger/15 text-danger',
  }
  return (
    <div role="status" className={`flex items-start gap-2 px-4 py-2 text-sm ${tones[tone]}`}>
      <span className="mt-0.5">{icon}</span>
      <p>{children}</p>
    </div>
  )
}
