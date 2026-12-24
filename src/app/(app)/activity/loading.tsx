import { Page } from '@/components/layout/page-header'
import { LoadingShell, Skeleton } from '@/components/ui/skeleton'

/** Esqueleto de lista de movimientos: título, filtros y filas. */
export default function Loading() {
  return (
    <Page>
      <LoadingShell>
        <Skeleton className="h-8 w-40" />
        <div className="flex gap-2 overflow-hidden">
          <Skeleton className="h-10 w-24 shrink-0 rounded-full" />
          <Skeleton className="h-10 w-28 shrink-0 rounded-full" />
          <Skeleton className="h-10 w-20 shrink-0 rounded-full" />
        </div>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-10 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </LoadingShell>
    </Page>
  )
}
