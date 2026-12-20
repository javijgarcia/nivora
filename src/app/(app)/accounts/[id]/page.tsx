import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Archive, ArchiveRestore, ChevronLeft, ListFilter } from 'lucide-react'
import { ACCOUNT_TYPE_LABEL, AccountTypeIcon } from '@/components/icons'
import { ConfirmAction } from '@/components/confirm-action'
import { Page } from '@/components/layout/page-header'
import { Button, buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { AccountForm } from '@/features/accounts/account-form'
import { deleteAccountAction, setAccountArchivedAction } from '@/features/accounts/actions'
import { Amount } from '@/features/privacy/amount'
import {
  loadAccountPeriodTotals,
  loadAccountsWithBalances,
  loadProfileAndPreferences,
  searchTransactions,
} from '@/features/transactions/queries'
import { activityHref, EMPTY_FILTERS, monthRange } from '@/lib/activity-filters'
import { readableOn } from '@/lib/color'
import { todayISO } from '@/lib/dates'
import { centsToInputString } from '@/lib/money'

export const metadata: Metadata = { title: 'Cuenta' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ERRORS: Record<string, string> = {
  archive: 'No se pudo archivar la cuenta.',
  delete: 'No se pudo borrar la cuenta. Si tiene movimientos, archívala en su lugar.',
}

export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ saved?: string; error?: string }>
}) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [accounts, { profile }] = await Promise.all([loadAccountsWithBalances(), loadProfileAndPreferences()])
  const account = accounts.find((a) => a.id === id)
  if (!account) notFound()

  const today = todayISO(profile.timezone)
  const { from, to } = monthRange(today, 0)
  const [month, all] = await Promise.all([
    loadAccountPeriodTotals(id, from, to),
    searchTransactions({ ...EMPTY_FILTERS, account: id }, 1),
  ])

  return (
    <Page>
      <Link href="/accounts" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Cuentas
      </Link>

      <Card className="mb-4 flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl" style={{ backgroundColor: account.color, color: readableOn(account.color) }}>
          <AccountTypeIcon type={account.type} className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold">{account.name}</h1>
          <p className="truncate text-sm text-muted">
            {ACCOUNT_TYPE_LABEL[account.type]}
            {account.is_archived ? ' · Archivada' : ''}
          </p>
        </div>
        <Amount cents={account.balanceCents} currency={account.currency} className="shrink-0 text-xl font-bold" />
      </Card>

      {sp.saved ? <Notice tone="success" className="mb-4">Cambios guardados.</Notice> : null}
      {sp.error && ERRORS[sp.error] ? <Notice tone="error" className="mb-4">{ERRORS[sp.error]}</Notice> : null}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <Card>
          <p className="text-xs text-muted">Ingresos este mes</p>
          <Amount cents={month.incomeCents} className="text-lg font-bold text-income" />
        </Card>
        <Card>
          <p className="text-xs text-muted">Gastos este mes</p>
          <Amount cents={month.expenseCents} className="text-lg font-bold" />
        </Card>
      </div>
      <Link href={activityHref({ account: id })} className={buttonClasses('secondary', 'md', 'mb-8 w-full')}>
        <ListFilter className="size-4" aria-hidden="true" /> Ver sus movimientos ({all.total})
      </Link>

      <h2 className="mb-3 text-base font-semibold">Editar cuenta</h2>
      <AccountForm
        key={`${account.id}-${account.name}-${account.initial_balance}-${account.initial_balance_date}`}
        timeZone={profile.timezone}
        account={{
          id: account.id,
          name: account.name,
          type: account.type,
          institution: account.institution,
          color: account.color,
          initialBalance: centsToInputString(Math.round(Number(account.initial_balance) * 100)),
          initialBalanceDate: account.initial_balance_date,
          includeInNetWorth: account.include_in_net_worth,
        }}
      />

      <div className="mt-8 space-y-3 border-t border-border pt-6">
        <form action={setAccountArchivedAction}>
          <input type="hidden" name="id" value={account.id} />
          <input type="hidden" name="archived" value={account.is_archived ? 'false' : 'true'} />
          <Button type="submit" variant="secondary" className="w-full">
            {account.is_archived ? (
              <><ArchiveRestore className="size-4" aria-hidden="true" /> Restaurar cuenta</>
            ) : (
              <><Archive className="size-4" aria-hidden="true" /> Archivar cuenta</>
            )}
          </Button>
        </form>
        {!account.is_archived ? (
          <p className="text-xs text-muted">Archivar oculta la cuenta al registrar movimientos y la saca del total, pero conserva todo su historial.</p>
        ) : null}
        {all.total === 0 ? (
          <ConfirmAction
            action={deleteAccountAction}
            fields={{ id: account.id }}
            label="Borrar cuenta"
            confirmText="Se borrará la cuenta. Como no tiene movimientos, no se pierde ningún dato. No se puede deshacer."
          />
        ) : (
          <p className="text-xs text-muted">Esta cuenta tiene movimientos, así que no se puede borrar: archívala para ocultarla.</p>
        )}
      </div>
    </Page>
  )
}
