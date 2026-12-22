import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { completeScheduledAction, deleteEventAction, reopenScheduledAction, skipScheduledAction } from '@/features/planning/actions'
import { loadScheduled } from '@/features/planning/queries'
import { ScheduleForm } from '@/features/planning/schedule-form'
import { loadReference } from '@/features/transactions/queries'
import { centsToInputString, decimalToCents } from '@/lib/money'

export const metadata: Metadata = { title: 'Movimiento previsto' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function ScheduledDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const [s, { accounts, categories }] = await Promise.all([loadScheduled(id), loadReference()])
  if (!s) notFound()
  const active = accounts.filter((a) => !a.is_archived)
  const back = `/calendar/${id}`
  const cents = decimalToCents(s.amount)

  return (
    <Page>
      <Link href={`/calendar?date=${s.scheduled_on}&day=${s.scheduled_on}`} className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Calendario
      </Link>
      <PageHeader title={s.description || 'Movimiento previsto'} subtitle={s.status === 'planned' ? 'Previsto' : s.status === 'done' ? 'Realizado' : 'Omitido'} />
      <div className="space-y-5">
        {sp.error ? <Notice tone="error">No se pudo completar la acción.</Notice> : null}
        {s.rule_id ? (
          <Notice>
            Forma parte de una serie recurrente. Lo que cambies aquí afecta solo a esta ocurrencia.{' '}
            <Link href={`/recurring/${s.rule_id}`} className="underline">Editar toda la serie</Link>
          </Notice>
        ) : null}

        {s.status === 'planned' ? (
          <>
            <Card className="space-y-3">
              <h2 className="text-base font-semibold">Marcar como realizado</h2>
              <p className="text-sm text-muted">Crea el movimiento real. Puedes ajustar fecha, importe y concepto si no fueron los previstos.</p>
              <form action={completeScheduledAction} className="space-y-3">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="back" value="/calendar" />
                <Field label="Fecha real" htmlFor="c-date"><Input id="c-date" name="date" type="date" defaultValue={s.scheduled_on} /></Field>
                <Field label="Importe real" htmlFor="c-amount"><Input id="c-amount" name="amount" inputMode="decimal" defaultValue={centsToInputString(cents)} /></Field>
                <Button type="submit" className="w-full">Confirmar realizado</Button>
              </form>
              <form action={skipScheduledAction}>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="back" value="/calendar" />
                <Button type="submit" variant="secondary" className="w-full">Omitir esta vez</Button>
              </form>
            </Card>
            <section className="space-y-3">
              <h2 className="text-base font-semibold">{s.rule_id ? 'Editar esta ocurrencia' : 'Editar evento'}</h2>
              <ScheduleForm
                mode="event"
                submitLabel="Guardar cambios"
                accounts={active.map((a) => ({ id: a.id, name: a.name }))}
                categories={categories.filter((c) => !c.is_archived)}
                initial={{ id, type: s.type, amount: centsToInputString(cents), description: s.description, accountId: s.account_id, toAccountId: s.to_account_id ?? '', categoryId: s.category_id ?? '', notes: s.notes ?? '', scheduledOn: s.scheduled_on }}
              />
            </section>
            {!s.rule_id ? <ConfirmAction action={deleteEventAction} fields={{ id }} label="Eliminar evento" confirmText="¿Eliminar este evento previsto?" /> : null}
          </>
        ) : (
          <Card className="space-y-3">
            <p className="text-sm">
              {s.status === 'done' ? `Realizado el ${s.completed_on}.` : 'Omitido.'} Si te equivocaste, puedes reabrirlo
              {s.status === 'done' ? ' (se borrará el movimiento real que creó)' : ''}.
            </p>
            <form action={reopenScheduledAction}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="back" value={back} />
              <Button type="submit" variant="secondary" className="w-full">Volver a prever</Button>
            </form>
            {s.transaction_id ? <Link href={`/activity/${s.transaction_id}`} className="block text-center text-sm underline">Ver el movimiento real</Link> : null}
          </Card>
        )}
      </div>
    </Page>
  )
}
