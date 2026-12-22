import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Card, Notice } from '@/components/ui/card'
import { deleteRuleAction } from '@/features/planning/actions'
import { loadRule } from '@/features/planning/queries'
import { ScheduleForm } from '@/features/planning/schedule-form'
import { Amount } from '@/features/privacy/amount'
import { loadReference } from '@/features/transactions/queries'
import { centsToInputString, decimalToCents } from '@/lib/money'

export const metadata: Metadata = { title: 'Recurrencia' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sign = (t: string) => (t === 'expense' ? -1 : t === 'income' ? 1 : 0)

export default async function RuleDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [detail, { accounts, categories }] = await Promise.all([loadRule(id), loadReference()])
  if (!detail) notFound()
  const { rule, next, history } = detail
  const active = accounts.filter((a) => !a.is_archived)
  return (
    <Page>
      <Link href="/recurring" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Recurrentes
      </Link>
      <PageHeader title={rule.description || 'Recurrencia'} subtitle={rule.is_active ? 'Activa' : 'Pausada'} />
      <div className="space-y-5">
        {sp.saved ? <Notice tone="success">Guardado. Las ocurrencias futuras previstas se han actualizado; lo ya realizado no cambia.</Notice> : null}
        {sp.error ? <Notice tone="error">No se pudo borrar la recurrencia.</Notice> : null}

        <Card className="space-y-2">
          <h2 className="text-base font-semibold">Próximas ocurrencias</h2>
          {next.length === 0 ? (
            <p className="text-sm text-muted">{rule.is_active ? 'No hay más ocurrencias previstas (¿ha llegado la fecha final?).' : 'Pausada: no se generan ocurrencias.'}</p>
          ) : (
            <ul className="divide-y divide-border text-sm" data-testid="next-occurrences">
              {next.map((s) => (
                <li key={s.id}>
                  <Link href={`/calendar/${s.id}`} className="flex items-center justify-between py-2.5">
                    <span>{s.scheduled_on}{s.is_override ? ' · editada' : ''}</span>
                    <Amount cents={sign(s.type) * decimalToCents(s.amount)} signed={s.type !== 'transfer'} className="font-medium" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <section className="space-y-3">
          <h2 className="text-base font-semibold">Editar toda la serie</h2>
          <p className="text-sm text-muted">Los cambios se aplican a las ocurrencias futuras previstas que no hayas editado a mano. Lo realizado y lo pasado no se toca.</p>
          <ScheduleForm
            mode="rule"
            submitLabel="Guardar la serie"
            accounts={active.map((a) => ({ id: a.id, name: a.name }))}
            categories={categories.filter((c) => !c.is_archived)}
            initial={{
              id: rule.id, type: rule.type, amount: centsToInputString(decimalToCents(rule.amount)), description: rule.description,
              accountId: rule.account_id, toAccountId: rule.to_account_id ?? '', categoryId: rule.category_id ?? '', notes: rule.notes ?? '',
              frequency: rule.frequency, customDays: rule.custom_days?.toString() ?? '', startDate: rule.start_date, endDate: rule.end_date ?? '', isActive: rule.is_active,
            }}
          />
        </section>

        {history.length > 0 ? (
          <Card className="space-y-2">
            <h2 className="text-base font-semibold">Historial</h2>
            <ul className="divide-y divide-border text-sm">
              {history.map((s) => (
                <li key={s.id}>
                  <Link href={`/calendar/${s.id}`} className="flex items-center justify-between py-2.5">
                    <span>{s.scheduled_on} · {s.status === 'done' ? 'Realizado' : 'Omitido'}</span>
                    <Amount cents={sign(s.type) * decimalToCents(s.amount)} signed={s.type !== 'transfer'} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <ConfirmAction action={deleteRuleAction} fields={{ id: rule.id }} label="Eliminar la recurrencia" confirmText="Se borrarán las ocurrencias futuras previstas. Lo ya realizado (movimientos reales) se conserva. ¿Seguro?" />
      </div>
    </Page>
  )
}
