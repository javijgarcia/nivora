import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, Landmark } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { ImportWizard } from '@/features/imports/import-wizard'
import { loadReference } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Importar extracto' }

export default async function NewImportPage() {
  const { accounts, categories } = await loadReference()
  const active = accounts.filter((a) => !a.is_archived)

  return (
    <Page>
      <Link href="/imports" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Importaciones
      </Link>
      <PageHeader title="Importar extracto" subtitle="CSV o Excel de tu banco" />
      {active.length === 0 ? (
        <EmptyState
          icon={<Landmark className="size-6" aria-hidden="true" />}
          title="Primero crea una cuenta"
          description="Los movimientos importados se añaden a una cuenta existente."
          action={
            <Link href="/accounts/new" className={buttonClasses('primary')}>
              Crear cuenta
            </Link>
          }
        />
      ) : (
        <ImportWizard
          accounts={active.map((a) => ({ id: a.id, name: a.name, currency: a.currency }))}
          categories={categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind, parent_id: c.parent_id, is_archived: c.is_archived }))}
        />
      )}
    </Page>
  )
}
