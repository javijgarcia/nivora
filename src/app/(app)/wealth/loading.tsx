import { Page } from '@/components/layout/page-header'
import { LoadingShell, Skeleton } from '@/components/ui/skeleton'

/** Esqueleto de Patrimonio: saldo total, cuentas deslizables y filas. */
export default function Loading() {
  return (
    <Page>
      <LoadingShell>
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-32 rounded-card" />
        <div className="flex gap-3 overflow-hidden">
          <Skeleton className="h-28 w-44 shrink-0 rounded-card" />
          <Skeleton className="h-28 w-44 shrink-0 rounded-card" />
        </div>
        <Skeleton className="h-16 rounded-card" />
        <Skeleton className="h-16 rounded-card" />
      </LoadingShell>
    </Page>
  )
}
