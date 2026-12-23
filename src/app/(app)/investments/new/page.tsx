import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { InstrumentForm } from '@/features/wealth/instrument-form'
import { providerStatuses } from '@/lib/quotes'

export const metadata: Metadata = { title: 'Nuevo activo' }

export default function NewInstrumentPage() {
  const providers = providerStatuses().map((p) => ({ id: p.id, configured: p.configured }))
  return (
    <Page>
      <Link href="/investments" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Inversiones
      </Link>
      <PageHeader title="Nuevo activo" subtitle="Acción, criptomoneda o fondo" />
      <InstrumentForm providers={providers} initial={{ id: '', kind: 'stock', name: '', symbol: '', isin: '', currency: 'EUR', provider: 'manual', externalId: '' }} />
    </Page>
  )
}
