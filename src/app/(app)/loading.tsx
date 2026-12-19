import { Page } from '@/components/layout/page-header'

export default function Loading() {
  return (
    <Page>
      <div aria-busy="true" aria-label="Cargando" className="animate-pulse space-y-4">
        <div className="h-8 w-48 rounded-lg bg-surface-2" />
        <div className="h-32 rounded-card bg-surface-2" />
        <div className="h-24 rounded-card bg-surface-2" />
        <div className="h-24 rounded-card bg-surface-2" />
      </div>
    </Page>
  )
}
