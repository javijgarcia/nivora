'use client'

import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { listOutbox } from '@/lib/offline/outbox'
import { loadReferenceData } from '@/lib/offline/reference'
import type { CachedAccount, CachedCategory, OutboxItem } from '@/lib/offline/db'

/**
 * Estado de conexión del navegador. Empieza en `initial` (no se lee navigator.onLine en el
 * primer render para no desajustar la hidratación) y se corrige en el primer efecto.
 */
export function useOnlineStatus(initial = true): boolean {
  const [online, setOnline] = useState(initial)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

/** Movimientos del outbox del usuario, en vivo (se actualiza al guardar, sincronizar o descartar). */
export function useOutboxItems(userId: string | null): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>([])
  useEffect(() => {
    if (!userId) {
      setItems([])
      return
    }
    const sub = liveQuery(() => listOutbox(userId)).subscribe({
      next: setItems,
      error: () => setItems([]),
    })
    return () => sub.unsubscribe()
  }, [userId])
  return items
}

export interface LocalReference {
  loaded: boolean
  userId: string | null
  accounts: CachedAccount[]
  categories: CachedCategory[]
}

/** Cuentas y categorías guardadas en el dispositivo, en vivo. */
export function useLocalReference(): LocalReference {
  const [state, setState] = useState<LocalReference>({ loaded: false, userId: null, accounts: [], categories: [] })
  useEffect(() => {
    const sub = liveQuery(() => loadReferenceData()).subscribe({
      next: (r) => setState({ loaded: true, ...r }),
      error: () => setState({ loaded: true, userId: null, accounts: [], categories: [] }),
    })
    return () => sub.unsubscribe()
  }, [])
  return state
}
