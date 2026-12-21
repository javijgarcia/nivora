import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, FileUp, Upload } from 'lucide-react'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { IMPORT_HISTORY_LIMIT, loadImportBatches } from '@/features/imports/queries'
import { loadReference } from '@/features/transactions/queries'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Importaciones' }

const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default async function ImportsPage() {
  const [batches, { accounts }] = await Promise.all([loadImportBatches(), loadReference()])
  const accountName = new Map(accounts.map((a) => [a.id, a.name]))

  return (
    <Page>
      <Link href="/settings" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Configuración
      </Link>
      <PageHeader
        title="Importaciones"
        subtitle="Extractos bancarios CSV y Excel"
        actions={
          <Link href="/imports/new" className={buttonClasses('primary', 'sm')}>
            <Upload className="size-4" aria-hidden="true" /> Importar
          </Link>
        }
      />
      {batches.length === 0 ? (
        <EmptyState
          icon={<FileUp className="size-6" aria-hidden="true" />}
          title="Aún no has importado nada"
          description="Sube el extracto de tu banco (CSV o Excel), revisa los movimientos y confirma. Cada importación queda registrada aquí."
          action={
            <Link href="/imports/new" className={buttonClasses('primary')}>
              Importar un extracto
            </Link>
          }
        />
      ) : (
        <>
          <ul className="space-y-2" data-testid="import-history">
            {batches.map((b) => (
              <li key={b.id}>
                <Link href={`/imports/${b.id}`} className="block">
                  <Card className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{b.file_name}</p>
                      <p className="truncate text-sm text-muted">
                        {accountName.get(b.account_id) ?? 'Cuenta'} · {dateFmt.format(new Date(b.created_at))}
                      </p>
                      <p className="mt-1 text-sm">
                        <span className="font-medium">{b.imported_count}</span> importados · {b.duplicate_count} duplicados · {b.rejected_count} rechazados
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold',
                        b.status === 'reverted' ? 'bg-surface-2 text-muted' : 'bg-income/15 text-income',
                      )}
                    >
                      {b.status === 'reverted' ? 'Revertida' : 'Completada'}
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          {batches.length >= IMPORT_HISTORY_LIMIT ? (
            <p className="mt-3 text-center text-xs text-muted">Mostrando las {IMPORT_HISTORY_LIMIT} importaciones más recientes.</p>
          ) : null}
        </>
      )}
    </Page>
  )
}
