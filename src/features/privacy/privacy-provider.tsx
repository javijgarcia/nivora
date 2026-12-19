'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { updatePreferencesAction } from '@/features/preferences/actions'

interface PrivacyState {
  hidden: boolean
  toggle: () => void
}

const PrivacyContext = createContext<PrivacyState>({ hidden: false, toggle: () => {} })

const LOCAL_KEY = 'nivora:hide-balances'
/** Tras estar en segundo plano más de este tiempo, "ocultar al volver a abrir" vuelve a ocultar. */
const AUTO_HIDE_AFTER_MS = 60_000

function readLocal(): boolean | null {
  try {
    const v = localStorage.getItem(LOCAL_KEY)
    return v === null ? null : v === '1'
  } catch {
    return null
  }
}
function writeLocal(v: boolean) {
  try {
    localStorage.setItem(LOCAL_KEY, v ? '1' : '0')
  } catch {
    /* almacenamiento no disponible: se ignora */
  }
}

/**
 * Ocultación visual de importes. NO es una medida de seguridad: los datos siguen en el dispositivo.
 * La preferencia se guarda en servidor (por usuario) y en un espejo local para la pantalla offline.
 */
export function PrivacyProvider({
  initialHidden = false,
  autoHideOnOpen = false,
  children,
}: {
  initialHidden?: boolean
  autoHideOnOpen?: boolean
  children: React.ReactNode
}) {
  const [hidden, setHidden] = useState(initialHidden)
  const wentToBackgroundAt = useRef<number | null>(null)

  // Al abrir la app
  useEffect(() => {
    if (autoHideOnOpen) {
      setHidden(true)
      return
    }
    const local = readLocal()
    if (local !== null) setHidden(local)
  }, [autoHideOnOpen])

  // Al volver de segundo plano
  useEffect(() => {
    if (!autoHideOnOpen) return
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        wentToBackgroundAt.current = Date.now()
      } else if (wentToBackgroundAt.current && Date.now() - wentToBackgroundAt.current > AUTO_HIDE_AFTER_MS) {
        setHidden(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [autoHideOnOpen])

  const toggle = useCallback(() => {
    setHidden((prev) => {
      const next = !prev
      writeLocal(next)
      // Persistir en servidor sin bloquear la interfaz (si no hay red, el espejo local manda)
      void updatePreferencesAction({ hide_balances: next }).catch(() => {})
      return next
    })
  }, [])

  const value = useMemo(() => ({ hidden, toggle }), [hidden, toggle])
  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
}

export const useHideBalances = () => useContext(PrivacyContext)
