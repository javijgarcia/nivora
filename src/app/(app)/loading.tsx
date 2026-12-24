import { Page } from '@/components/layout/page-header'
import { LoadingShell, Skeleton } from '@/components/ui/skeleton'

/** Esqueleto genérico con la forma del inicio: saludo, tarjeta destacada y bloques. */
export default function Loading() {
  return (
    <Page>
      <LoadingShell>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-36 rounded-card" />
        <div className="flex gap-3 overflow-hidden">
          <Skeleton className="h-28 w-44 shrink-0 rounded-card" />
          <Skeleton className="h-28 w-44 shrink-0 rounded-card" />
        </div>
        <Skeleton className="h-24 rounded-card" />
        <Skeleton className="h-24 rounded-card" />
      </LoadingShell>
    </Page>
  )
}
