import type { Metadata } from 'next'
import { OfflineScreen } from '@/features/offline/offline-screen'

export const metadata: Metadata = { title: 'Sin conexión' }

// Página 100 % estática y pública: es la que el service worker guarda y sirve sin red.
export default function OfflinePage() {
  return <OfflineScreen />
}
