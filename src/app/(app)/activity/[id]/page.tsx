import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, Copy, CircleCheck, Clock } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import {
  deleteTransactionAction,
  duplicateTransactionAction,
  setStatusAction,
} from '@/features/transactions/actions'
import { loadReference, loadTransactionDetail } from '@/features/transactions/queries'
import { TransactionEditForm, TransferEditForm } from '@/features/transactions/transaction-edit-form'

export const metadata: Metadata = { title: 'Movimiento' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ERRORS: Record<string, string> = {
  delete: 'No se pudo borrar el movimiento. Inténtalo de nuevo.',
  duplicate: 'No se pudo duplicar el movimiento.',
  status: 'No se pudo cambiar el estado.',
}

export default async function TransactionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string; duplicated?: string }>
}) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [detail, { accounts, categories }] = await Promise.all([loadTransactionDetail(id), loadReference()])
  if (!detail) notFound()
  const { tx, transfer } = detail

  // Cuentas activas + la del movimiento aunque esté archivada
  const usable = accounts.filter((a) => !a.is_archived || a.id === tx.accountId || a.id === transfer?.fromAccountId || a.id === transfer?.toAccountId)
  const editAccounts = usable.map((a) => ({ id: a.id, name: a.name, is_archived: a.is_archived }))
  const isTransfer = tx.type === 'transfer'

  return (
    <Page>
      <Link href="/activity" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Actividad
      </Link>
      <PageHeader title={isTransfer ? 'Traspaso' : 'Movimiento'} subtitle={isTransfer ? 'Al editarlo se actualizan las dos cuentas' : undefined} />

      {sp.duplicated ? <Notice tone="success" className="mb-4">Copia creada con la fecha de hoy. Ajusta lo que necesites.</Notice> : null}
      {sp.error && ERRORS[sp.error] ? <Notice tone="error" className="mb-4">{ERRORS[sp.error]}</Notice> : null}

      {isTransfer ? (
        transfer ? (
          <TransferEditForm
            transfer={{
              id: transfer.id,
              fromAccountId: transfer.fromAccountId,
              toAccountId: transfer.toAccountId,
              amountCents: transfer.amountCents,
              occurredOn: transfer.occurredOn,
              description: tx.description,
              notes: transfer.notes,
            }}
            accounts={editAccounts}
          />
        ) : (
          <Notice tone="error">No se pudo cargar el traspaso.</Notice>
        )
      ) : (
        <>
          <TransactionEditForm
            key={`${tx.id}-${tx.occurredOn}-${tx.amountCents}-${tx.status}`}
            tx={{
              id: tx.id,
              type: tx.type as 'income' | 'expense',
              status: tx.status,
              amountCents: tx.amountCents,
              accountId: tx.accountId,
              categoryId: tx.categoryId,
              description: tx.description,
              notes: tx.notes,
              tags: tx.tags,
              occurredOn: tx.occurredOn,
            }}
            accounts={editAccounts}
            categories={categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind, icon: c.icon, color: c.color, parent_id: c.parent_id }))}
          />
          <form action={setStatusAction} className="mt-3">
            <input type="hidden" name="id" value={tx.id} />
            <input type="hidden" name="status" value={tx.status === 'pending' ? 'posted' : 'pending'} />
            <Button type="submit" variant="secondary" className="w-full">
              {tx.status === 'pending' ? (
                <><CircleCheck className="size-4" aria-hidden="true" /> Marcar como realizado</>
              ) : (
                <><Clock className="size-4" aria-hidden="true" /> Marcar como pendiente</>
              )}
            </Button>
          </form>
        </>
      )}

      <div className="mt-8 space-y-3 border-t border-border pt-6">
        <form action={duplicateTransactionAction}>
          <input type="hidden" name="id" value={tx.id} />
          <Button type="submit" variant="secondary" className="w-full">
            <Copy className="size-4" aria-hidden="true" /> Duplicar con fecha de hoy
          </Button>
        </form>
        <ConfirmAction
          action={deleteTransactionAction}
          fields={{ id: tx.id }}
          label={isTransfer ? 'Borrar traspaso' : 'Borrar movimiento'}
          confirmText={
            isTransfer
              ? 'Se borrará el traspaso completo (salida y entrada) y los saldos de ambas cuentas se recalcularán. No se puede deshacer.'
              : 'Se borrará este movimiento y el saldo de la cuenta se recalculará. No se puede deshacer.'
          }
        />
      </div>
    </Page>
  )
}
