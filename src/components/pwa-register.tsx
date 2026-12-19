'use client'

import { useEffect } from 'react'

/** Registra el service worker (solo en producción: en desarrollo daría problemas de caché). */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* sin SW la app sigue funcionando; solo se pierde el modo offline */
    })
  }, [])
  return null
}
