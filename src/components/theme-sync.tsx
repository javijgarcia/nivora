'use client'

import { useEffect, useRef } from 'react'
import { useTheme } from 'next-themes'
import type { ThemePreference } from '@/types/db'

/**
 * La preferencia guardada en la cuenta manda al abrir la app (y si cambia en el servidor).
 * IMPORTANTE: el efecto depende SOLO de `serverTheme`. `setTheme` cambia de identidad con cada
 * cambio de tema; si estuviera en las dependencias, reaplicaría el valor guardado (obsoleto)
 * justo después de que la persona elija otro, y el selector de tema no funcionaría.
 */
export function ThemeSync({ serverTheme }: { serverTheme: ThemePreference }) {
  const { setTheme } = useTheme()
  const setThemeRef = useRef(setTheme)
  setThemeRef.current = setTheme

  useEffect(() => {
    setThemeRef.current(serverTheme)
  }, [serverTheme])

  return null
}
