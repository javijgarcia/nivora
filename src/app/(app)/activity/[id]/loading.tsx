import { Page } from '@/components/layout/page-header'
import { LoadingShell, Skeleton } from '@/components/ui/skeleton'

/** Esqueleto del detalle de un movimiento (formulario), distinto del de la lista. */
export default function Loading() {
  return (
    <Page>
      <LoadingShell>
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-14" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </LoadingShell>
    </Page>
  )
}
