import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Amount } from '@/features/privacy/amount'
import { archiveDebtAction, deleteDebtAction, deleteDebtPaymentAction } from '@/features/wealth/actions'
import { DebtForm } from '@/features/wealth/debt-form'
import { DEBT_KIND_LABEL, FREQ_LABEL, fmtDay } from '@/features/wealth/labels'
import { DebtPaymentForm } from '@/features/wealth/payment-form'
import { loadDebtDetail } from '@/features/wealth/queries'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { estimatedPayoffDate, suggestInterest, type DebtFrequency } from '@/lib/debts/amortization'
import { todayISO } from '@/lib/dates'
import { centsToInputString, decimalToCents, formatCents } from '@/lib/money'
import { newId } from '@/lib/utils'

export const metadata: Metadata = { title: 'Deuda' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Evolución del capital pendiente reconstruida con los pagos (de más antiguo a más reciente). */
function CapitalChart({ points }: { points: { date: string; cents: number }[] }) {
  if (points.length < 2) return null
  const w = 300, h = 80, pad = 4
  const max = Math.max(...points.map((p) => p.cents), 1)
  const xy = points.map((p, i) => `${pad + (i / (points.length - 1)) * (w - 2 * pad)},${pad + (1 - p.cents / max) * (h - 2 * pad)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-20 w-full" role="img" aria-label={`Evolución del capital pendiente: de ${formatCents(points[0]!.cents)} a ${formatCents(points[points.length - 1]!.cents)}`} data-testid="capital-chart">
      <polyline points={xy} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="text-brand" />
    </svg>
  )
}

export default async function DebtDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const [d, { accounts }] = await Promise.all([loadDebtDetail(id), loadReference()])
  if (!d) notFound()
  const { debt } = d
  const freq = debt.frequency as DebtFrequency
  const eur = accounts.filter((a) => !a.is_archived && a.currency === 'EUR').map((a) => ({ id: a.id, name: a.name }))
  const suggested = suggestInterest(d.outstandingCents, d.ratePct, freq)
  const payoff = estimatedPayoffDate(debt.next_due_on, d.schedule, freq)
  const initial = decimalToCents(debt.initial_principal)
  const paidPct = initial > 0 ? Math.min(100, Math.round((d.paidPrincipalCents / initial) * 100)) : 0

  // Reconstrucción: capital antes del primer pago = pendiente actual + capital pagado (los pagos solo bajan el capital).
  const asc = [...d.payments].reverse()
  let running = d.outstandingCents + d.paidPrincipalCents
  const points = [{ date: debt.start_date ?? '', cents: running }]
  for (const p of asc) { running -= decimalToCents(p.principal); points.push({ date: p.paid_on, cents: running }) }

  return (
    <Page>
      <Link href="/debts" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Deudas
      </Link>
      <PageHeader title={debt.creditor} subtitle={`${DEBT_KIND_LABEL[debt.kind]}${debt.is_archived ? ' · archivada' : ''}`} />
      <div className="space-y-5">
        {sp.saved ? <Notice tone="success">Deuda guardada.</Notice> : null}
        {sp.paid ? <Notice tone="success">Pago registrado.</Notice> : null}
        {sp.payment_deleted ? <Notice tone="success">Pago eliminado: los saldos se han restaurado.</Notice> : null}
        {sp.archived ? <Notice tone="success">Deuda archivada.</Notice> : null}
        {sp.restored ? <Notice tone="success">Deuda reactivada.</Notice> : null}
        {sp.error ? <Notice tone="error">{sp.error === 'archive' ? 'Solo se puede archivar una deuda liquidada (capital pendiente 0).' : 'No se pudo completar la acción.'}</Notice> : null}

        <Card className="space-y-4">
          <div>
            <p className="text-sm text-muted">Capital pendiente</p>
            <p className="text-3xl font-bold tracking-tight" data-testid="debt-outstanding"><Amount cents={d.outstandingCents} /></p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={paidPct} aria-valuemin={0} aria-valuemax={100} aria-label="Capital amortizado">
              <div className="h-full bg-primary" style={{ width: `${paidPct}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted">{paidPct} % amortizado de <Amount cents={initial} /></p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="debt-metrics">
            <div><dt className="text-muted">Capital pagado</dt><dd className="font-semibold tabular-nums"><Amount cents={d.paidPrincipalCents} /></dd></div>
            <div><dt className="text-muted">Intereses pagados</dt><dd className="font-semibold tabular-nums" data-testid="debt-interest-paid"><Amount cents={d.paidInterestCents} /></dd></div>
            <div><dt className="text-muted">Cuota</dt><dd className="font-semibold tabular-nums">{d.paymentCents ? <><Amount cents={d.paymentCents} /> · {FREQ_LABEL[debt.frequency].toLowerCase()}</> : '—'}</dd></div>
            <div><dt className="text-muted">Interés anual</dt><dd className="font-semibold">{d.ratePct != null ? `${String(d.ratePct).replace('.', ',')} %` : '—'}</dd></div>
            <div><dt className="text-muted">Próxima cuota</dt><dd className="font-semibold">{fmtDay(debt.next_due_on)}</dd></div>
            <div><dt className="text-muted">Vencimiento</dt><dd className="font-semibold">{fmtDay(debt.due_date)}</dd></div>
            <div className="col-span-2">
              <dt className="text-muted">Intereses estimados hasta liquidar</dt>
              <dd className="font-semibold tabular-nums" data-testid="debt-est-interest">
                {d.schedule.rows.length > 0 ? <><Amount cents={d.schedule.totalInterestCents} />{payoff ? <span className="font-normal text-muted"> · fin estimado {fmtDay(payoff)}</span> : null}</> : '—'}
              </dd>
              {d.paymentCents && !d.schedule.completes && d.outstandingCents > 0 ? <p className="mt-1 text-xs text-danger">Con esta cuota no se llega a amortizar el capital (no cubre los intereses o supera 100 años).</p> : null}
              <p className="mt-1 text-xs text-muted">Estimación con cuota y tipo constantes (TIN nominal). Los datos reales los marca tu contrato.</p>
            </div>
          </dl>
          <CapitalChart points={points} />
        </Card>

        {d.outstandingCents > 0 ? (
          <DebtPaymentForm
            debtId={id} paymentId={newId()} today={today} accounts={eur}
            defaultAccountId={debt.payment_account_id ?? ''}
            suggestedInterest={suggested > 0 ? centsToInputString(suggested) : ''}
            paymentHint={d.paymentCents ? `Cuota: ${formatCents(d.paymentCents)}.` : ''}
            outstandingText={formatCents(d.outstandingCents)}
          />
        ) : <Notice tone="success">Deuda liquidada.</Notice>}

        <section aria-labelledby="pay-hist" className="space-y-2">
          <h2 id="pay-hist" className="text-base font-semibold">Historial de pagos</h2>
          {d.payments.length === 0 ? <p className="text-sm text-muted">Aún no hay pagos.</p> : (
            <ul className="divide-y divide-border rounded-2xl border border-border" data-testid="payment-list">
              {d.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold tabular-nums">
                      <Amount cents={decimalToCents(p.principal)} /> capital · <Amount cents={decimalToCents(p.interest)} /> intereses
                    </p>
                    <p className="truncate text-xs text-muted">{fmtDay(p.paid_on)} · {p.kind === 'extra' ? 'amortización extraordinaria' : 'cuota regular'}{p.notes ? ` · ${p.notes}` : ''}</p>
                  </div>
                  <form action={deleteDebtPaymentAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <input type="hidden" name="debtId" value={id} />
                    <Button type="submit" variant="ghost" size="sm" aria-label="Borrar pago">Borrar</Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>

        {d.schedule.rows.length > 0 ? (
          <details className="rounded-2xl border border-border p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">Cuadro de amortización estimado ({d.schedule.rows.length} cuotas)</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs tabular-nums" data-testid="schedule-table">
                <thead><tr className="text-left text-muted"><th className="py-1">Nº</th><th>Capital</th><th>Intereses</th><th>Pendiente</th></tr></thead>
                <tbody>
                  {d.schedule.rows.slice(0, 120).map((r) => (
                    <tr key={r.n}><td className="py-0.5">{r.n}</td><td>{formatCents(r.principalCents)}</td><td>{formatCents(r.interestCents)}</td><td>{formatCents(r.balanceCents)}</td></tr>
                  ))}
                </tbody>
              </table>
              {d.schedule.rows.length > 120 ? <p className="mt-1 text-xs text-muted">Se muestran las primeras 120 cuotas.</p> : null}
            </div>
          </details>
        ) : null}

        <details open={Boolean(sp.edit)} className="rounded-2xl border border-border p-3">
          <summary className="min-h-11 cursor-pointer text-sm font-medium">Editar datos de la deuda</summary>
          <div className="mt-3">
            <DebtForm
              accounts={eur.filter((a) => a.id !== '')}
              initial={{
                id, isEdit: true, creditor: debt.creditor, kind: debt.kind, initialPrincipal: centsToInputString(initial), outstanding: '',
                openingDate: today, interestRate: d.ratePct != null ? String(d.ratePct).replace('.', ',') : '',
                paymentAmount: d.paymentCents ? centsToInputString(d.paymentCents) : '', frequency: debt.frequency,
                startDate: debt.start_date ?? today, dueDate: debt.due_date ?? '', nextDueOn: debt.next_due_on ?? '',
                paymentAccountId: debt.payment_account_id ?? '', notes: debt.notes ?? '',
              }}
            />
          </div>
        </details>

        <form action={archiveDebtAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="archived" value={debt.is_archived ? '0' : '1'} />
          <Button type="submit" variant="secondary" className="w-full">{debt.is_archived ? 'Reactivar deuda' : 'Archivar deuda (liquidada)'}</Button>
        </form>
        <ConfirmAction action={deleteDebtAction} fields={{ id }} label="Eliminar deuda" confirmText="¿Eliminar la deuda con todos sus pagos? También se borran los traspasos y los gastos por intereses asociados, y tus cuentas vuelven a su saldo anterior." />
      </div>
    </Page>
  )
}
