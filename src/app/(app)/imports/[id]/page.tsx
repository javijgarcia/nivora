import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, Undo2 } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Card, Notice } from '@/components/ui/card'
import { revertImportAction } from '@/features/imports/actions'
import { IMPORT_ROWS_LIMIT, loadImportBatch } from '@/features/imports/queries'
import { Amount } from '@/features/privacy/amount'
import { loadReference } from '@/features/transactions/queries'
import { decimalToCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { ImportRowStatus } from '@/types/db'

export const metadata: Metadata = { title: 'Importación' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUS_LABEL: Record<ImportRowStatus, string> = { imported: 'Importada', duplicate: 'Duplicado omitido', rejected: 'Rechazada' }
const FILTERS = [
  { id: 'all', label: 'Todas' },
  { id: 'imported', label: 'Importadas' },
  { id: 'duplicate', label: 'Duplicados' },
  { id: 'rejected', label: 'Rechazadas' },
] as const
const dateFmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' })

export default async function ImportDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ status?: string; error?: string; reverted?: string }>
}) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [detail, { accounts }] = await Promise.all([loadImportBatch(id), loadReference()])
  if (!detail) notFound()
  const { batch, rows, truncated } = detail
  const account = accounts.find((a) => a.id === batch.account_id)
  const filter = FILTERS.find((f) => f.id === sp.status)?.id ?? 'all'
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  const currency = account?.currency ?? 'EUR'

  return (
    <Page>
      <Link href="/imports" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Importaciones
      </Link>
      <PageHeader title={batch.file_name} subtitle={`${account?.name ?? 'Cuenta'} · ${dateFmt.format(new Date(batch.created_at))}`} />

      <div className="space-y-4">
        {sp.reverted ? <Notice tone="success">Importación revertida: se han borrado sus movimientos.</Notice> : null}
        {sp.error ? <Notice tone="error">No se pudo revertir la importación.</Notice> : null}
        {batch.status === 'reverted' ? (
          <Notice>
            <Undo2 className="mr-1.5 inline size-4" aria-hidden="true" />
            Esta importación fue revertida{batch.reverted_at ? ` el ${dateFmt.format(new Date(batch.reverted_at))}` : ''}. Sus movimientos ya no existen; el registro se conserva.
          </Notice>
        ) : null}

        <Card>
          <dl className="grid grid-cols-4 gap-2 text-center">
            {[
              ['Filas', batch.total_rows],
              ['Importadas', batch.imported_count],
              ['Duplicadas', batch.duplicate_count],
              ['Rechazadas', batch.rejected_count],
            ].map(([label, n]) => (
              <div key={label}>
                <dd className="text-xl font-bold tabular-nums">{n}</dd>
                <dt className="text-xs text-muted">{label}</dt>
              </div>
            ))}
          </dl>
        </Card>

        <nav aria-label="Filtrar filas" className="grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1">
          {FILTERS.map((f) => (
            <Link
              key={f.id}
              href={f.id === 'all' ? `/imports/${id}` : `/imports/${id}?status=${f.id}`}
              aria-current={filter === f.id ? 'page' : undefined}
              className={cn('grid min-h-11 place-items-center rounded-lg text-xs font-semibold', filter === f.id ? 'bg-surface shadow-card' : 'text-muted')}
            >
              {f.label}
            </Link>
          ))}
        </nav>

        {visible.length === 0 ? (
          <p className="rounded-card border border-dashed border-border px-4 py-8 text-center text-sm text-muted">No hay filas en esta vista.</p>
        ) : (
          <ul className="space-y-2" data-testid="import-rows">
            {visible.map((r) => (
              <li key={r.id}>
                <Card className="space-y-1 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs text-muted">
                      Fila {r.row_number}
                      {r.occurred_on ? ` · ${r.occurred_on}` : ''}
                    </span>
                    {r.amount !== null ? (
                      <Amount cents={decimalToCents(r.amount)} currency={currency} signed className={cn('font-semibold', Number(r.amount) < 0 ? 'text-expense' : 'text-income')} />
                    ) : null}
                  </div>
                  <p className="truncate text-sm">{r.description || <em className="text-muted">sin descripción</em>}</p>
                  <p className={cn('text-xs font-medium', r.status === 'rejected' ? 'text-danger' : 'text-muted')}>
                    {STATUS_LABEL[r.status]}
                    {r.reason ? `: ${r.reason}` : ''}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {truncated ? <p className="text-center text-xs text-muted">Mostrando las primeras {IMPORT_ROWS_LIMIT} filas.</p> : null}

        {batch.status === 'completed' && batch.imported_count > 0 ? (
          <ConfirmAction
            action={revertImportAction}
            fields={{ id: batch.id }}
            label="Deshacer esta importación"
            confirmText={`Se borrarán los movimientos importados (hasta ${batch.imported_count}). El registro de la importación se conserva. ¿Seguro?`}
            confirmLabel="Sí, deshacer"
          />
        ) : null}
      </div>
    </Page>
  )
}
