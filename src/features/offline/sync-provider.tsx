'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { liveQuery } from 'dexie'
import { getBrowserSupabase } from '@/lib/supabase/client'
import { countOutbox } from '@/lib/offline/outbox'
import { flushOutbox, type FailureKind } from '@/lib/offline/sync'
import { saveReferenceData } from '@/lib/offline/reference'
import type { AccountRow, CategoryRow } from '@/types/db'
import { useOnlineStatus } from './hooks'

interface SyncState {
  online: boolean
  pending: number
  failed: number
  syncing: boolean
  /** Motivo por el que se detuvo la última sincronización (si fue transitorio). */
  stopReason: FailureKind | null
  syncNow: () => Promise<void>
}

const noop = async () => {}
const SyncContext = createContext<SyncState>({
  online: true,
  pending: 0,
  failed: 0,
  syncing: false,
  stopReason: null,
  syncNow: noop,
})

const RETRY_INTERVAL_MS = 30_000

/**
 * Mantiene la cola local sincronizada con el servidor:
 *  · al abrir la app, al recuperar la conexión y al volver a primer plano
 *  · cada 30 s mientras haya algo pendiente (iOS no permite Background Sync)
 * Además guarda en el dispositivo cuentas y categorías para poder registrar sin conexión.
 */
export function SyncProvider({
  userId,
  accounts,
  categories,
  children,
}: {
  userId: string
  accounts: AccountRow[]
  categories: CategoryRow[]
  children: React.ReactNode
}) {
  const router = useRouter()
  const online = useOnlineStatus()
  const [counts, setCounts] = useState({ pending: 0, failed: 0 })
  const [syncing, setSyncing] = useState(false)
  const [stopReason, setStopReason] = useState<FailureKind | null>(null)
  const busy = useRef(false)

  // Copia local de cuentas/categorías (se actualiza cuando cambian en el servidor)
  const referenceKey = useMemo(() => JSON.stringify([accounts, categories]), [accounts, categories])
  useEffect(() => {
    void saveReferenceData(userId, accounts, categories).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, referenceKey])

  // Contadores en vivo
  useEffect(() => {
    const sub = liveQuery(() => countOutbox(userId)).subscribe({ next: setCounts, error: () => {} })
    return () => sub.unsubscribe()
  }, [userId])

  const syncNow = useCallback(async () => {
    if (busy.current || !navigator.onLine) return
    busy.current = true
    setSyncing(true)
    try {
      const result = await flushOutbox(getBrowserSupabase(), userId)
      setStopReason(result.stopped ? (result.stopReason ?? null) : null)
      if (result.synced > 0) router.refresh() // refresca saldos y listados del servidor
    } finally {
      busy.current = false
      setSyncing(false)
    }
  }, [router, userId])

  // Disparadores
  useEffect(() => {
    void syncNow()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    window.addEventListener('online', syncNow)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', syncNow)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [syncNow])

  useEffect(() => {
    if (counts.pending === 0 || !online) return
    const t = setInterval(() => void syncNow(), RETRY_INTERVAL_MS)
    return () => clearInterval(t)
  }, [counts.pending, online, syncNow])

  const value = useMemo(
    () => ({ online, pending: counts.pending, failed: counts.failed, syncing, stopReason, syncNow }),
    [online, counts, syncing, stopReason, syncNow],
  )
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>
}

export const useSync = () => useContext(SyncContext)
