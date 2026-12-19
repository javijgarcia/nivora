'use client'

import { Button } from '@/components/ui/button'
import { Page } from '@/components/layout/page-header'

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Page>
      <div className="rounded-card border border-border bg-surface p-6 text-center shadow-card">
        <h1 className="text-lg font-semibold">Algo no ha ido bien</h1>
        <p className="mt-1 text-sm text-muted">
          No hemos podido cargar esta pantalla. Tus datos están a salvo. Comprueba tu conexión e inténtalo de nuevo.
        </p>
        <Button className="mt-4" onClick={reset}>
          Reintentar
        </Button>
      </div>
    </Page>
  )
}
