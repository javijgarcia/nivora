'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { shouldAutoRefresh } from '@/lib/quotes/staleness'
import { refreshQuotesAction } from './actions'
import type { RefreshReport } from './refresh'

const KEY = 'nivora.quotes.lastAttempt'

function readLast(): number | null {
  try {
    const v = localStorage.getItem(KEY)
    return v ? Number(v) : null
  } catch { return null }
}
function writeLast(n: number) {
  try { localStorage.setItem(KEY, String(n)) } catch { /* sin almacenamiento: se intentará en cada visita */ }
}

/** Botón «Actualizar cotizaciones» + auto-refresco al abrir si hay datos desactualizados (como mucho cada 6 h). */
export function QuotesRefresh({ autoWhenStale, hasAutomatic }: { autoWhenStale: boolean; hasAutomatic: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [report, setReport] = useState<RefreshReport | { error: string } | null>(null)
  const ran = useRef(false)

  const run = () => {
    writeLast(Date.now())
    start(async () => {
      setReport(await refreshQuotesAction())
      router.refresh()
    })
  }

  useEffect(() => {
    if (ran.current || !autoWhenStale || !hasAutomatic) return
    ran.current = true
    if (shouldAutoRefresh(readLast(), Date.now())) run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="space-y-2">
      <Button type="button" variant="secondary" className="w-full" onClick={run} disabled={pending} data-testid="refresh-quotes">
        <RefreshCw className={pending ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" /> {pending ? 'Actualizando…' : 'Actualizar cotizaciones'}
      </Button>
      {report && 'error' in report ? <Notice tone="error">{report.error}</Notice> : null}
      {report && !('error' in report) ? (
        <div role="status" className="space-y-1" data-testid="refresh-report">
          {report.nothingToDo ? <Notice tone="info">No hay activos con cotización automática. Los de precio manual se actualizan a mano.</Notice> : null}
          {report.updated + report.fxUpdated > 0 ? <Notice tone="success">Cotizaciones actualizadas: {report.updated}{report.fxUpdated ? ` · cambios de divisa: ${report.fxUpdated}` : ''}.</Notice> : null}
          {report.failed.map((f) => <Notice key={f.name + f.error} tone="warning">{f.name}: {f.error}. Se mantiene el último precio conocido.</Notice>)}
        </div>
      ) : null}
    </div>
  )
}
