'use client'

import { useEffect, useRef } from 'react'
import { CloudOff, RefreshCw, Wifi } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { ObolosMark } from '@/components/ui/logo'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { PrivacyProvider } from '@/features/privacy/privacy-provider'
import { PendingList } from '@/features/transactions/pending-list'
import { QuickAdd } from '@/features/transactions/quick-add'
import { useLocalReference, useOnlineStatus } from './hooks'

/**
 * Pantalla que sirve el service worker cuando no hay red. No requiere servidor ni sesión:
 * funciona con las cuentas y categorías guardadas en el dispositivo y deja los movimientos
 * en la cola local. Se envían al abrir Óbolos con conexión.
 */
export function OfflineScreen() {
  // Esta pantalla existe para cuando NO hay red: se asume sin conexión hasta comprobar lo contrario
  const online = useOnlineStatus(false)
  const { loaded, userId, accounts, categories } = useLocalReference()
  const wasOffline = useRef(false)

  // Si el service worker nos sirvió en la URL real (p. ej. "/") y vuelve la red, recargar para
  // entrar a la app de verdad y sincronizar. Solo tras HABER estado offline: nunca en bucle.
  useEffect(() => {
    if (!online) {
      wasOffline.current = true
    } else if (wasOffline.current && window.location.pathname !== '/offline') {
      window.location.reload()
    }
  }, [online])

  const hasData = loaded && userId && accounts.length > 0

  return (
    <PrivacyProvider>
      <Page className="pb-12" >
        <div className="mb-6 flex items-center gap-3">
          <ObolosMark size={36} />
          <span className="text-lg font-bold tracking-[0.18em]">ÓBOLOS</span>
        </div>

        <PageHeader
          title={online ? 'Conexión recuperada' : 'Sin conexión'}
          subtitle={online ? 'Ya puedes volver a Óbolos: tus movimientos se enviarán solos.' : 'Sigue registrando: se guardará todo en tu dispositivo.'}
        />

        {online ? (
          <a href="/" className={buttonClasses('accent', 'lg', 'mb-6 w-full')}>
            <Wifi className="size-5" aria-hidden="true" /> Abrir Óbolos
          </a>
        ) : (
          <Notice className="mb-6 flex items-start gap-2">
            <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>No hay internet. Lo que registres aquí se enviará automáticamente la próxima vez que abras Óbolos con conexión.</span>
          </Notice>
        )}

        {!loaded ? (
          <p className="text-sm text-muted">Cargando datos del dispositivo…</p>
        ) : hasData ? (
          <>
            <PendingList userId={userId} />
            <QuickAdd userId={userId!} accounts={accounts} categories={categories} />
          </>
        ) : (
          <Card>
            <h2 className="font-semibold">Aún no hay datos en este dispositivo</h2>
            <p className="mt-1 text-sm text-muted">
              Para registrar movimientos sin conexión, abre Óbolos una vez con internet e inicia sesión: así se guardan tus cuentas y categorías en el dispositivo.
            </p>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className={buttonClasses('secondary', 'md', 'mt-4')}
            >
              <RefreshCw className="size-4" aria-hidden="true" /> Reintentar
            </button>
          </Card>
        )}
      </Page>
    </PrivacyProvider>
  )
}
