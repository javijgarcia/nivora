'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { centsToDecimalString } from '@/lib/money'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { debtPaymentSchema, debtSchema, instrumentSchema, priceSchema, tradeSchema } from '@/schemas/wealth'
import { refreshQuotes, type RefreshReport } from './refresh'

export type WealthFormState = { error?: string; fieldErrors?: Record<string, string>; ok?: string } | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function collect(issues: Array<{ path: PropertyKey[]; message: string }>) {
  const fe: Record<string, string> = {}
  for (const i of issues) {
    const k = String(i.path[0] ?? '')
    if (k && !fe[k]) fe[k] = i.message
  }
  return fe
}

/** Traduce los errores de la BD (mensajes de las RPC de la migración 0006) a texto para personas. */
function dbMessage(error: { code?: string; message?: string }, fallback: string): string {
  const m = error.message ?? ''
  if (error.code === '42883' || error.code === 'PGRST202' || error.code === '42P01' || error.code === 'PGRST205') return 'Falta aplicar la migración de la Fase 6 (20261224000006_wealth.sql).'
  if (m.includes('principal exceeds')) return 'El capital pagado supera el capital pendiente de la deuda.'
  if (m.includes('before the opening date')) return 'La fecha del pago es anterior a la fecha en que registraste la deuda.'
  if (m.includes('payment must be positive')) return 'Indica capital y/o intereses mayores que 0.'
  if (m.includes('cannot exceed the initial principal')) return 'El capital pendiente no puede superar el capital inicial.'
  if (m.includes('payment account cannot be a debt')) return 'La cuenta de pago no puede ser una deuda.'
  if (m.includes('still has outstanding capital')) return 'Solo se puede archivar una deuda ya liquidada (capital pendiente 0).'
  if (m.includes('sell exceeds')) return 'No tienes tantas unidades en esa fecha: la venta supera lo que había en cartera.'
  if (m.includes('exchange rate of 1')) return 'Los activos en EUR usan cambio 1.'
  if (m.includes('regular EUR account')) return 'La cuenta vinculada debe ser una cuenta normal en EUR.'
  if (m.includes('not found')) return 'No se encontró el elemento (¿lo borraste en otro dispositivo?).'
  if (error.code === '23505') return 'Ya existe uno igual (mismo tipo y símbolo, o un precio con esa fecha).'
  if (error.code === '23514') return 'Los datos no son válidos.'
  if (error.code === '23503') return 'Algún elemento relacionado ya no existe o tiene operaciones asociadas.'
  if (error.code === '28000') return 'Sesión caducada. Vuelve a iniciar sesión.'
  return fallback
}

const needUser = async () => Boolean(await getCurrentUser())
const SESSION = 'Sesión caducada. Vuelve a iniciar sesión.'

// ---------------------------------------------------------------------------
// Deudas
// ---------------------------------------------------------------------------
export async function saveDebtAction(_prev: WealthFormState, fd: FormData): Promise<WealthFormState> {
  const parsed = debtSchema.safeParse({
    id: str(fd.get('id')),
    creditor: str(fd.get('creditor')),
    kind: str(fd.get('kind')),
    initialPrincipal: str(fd.get('initialPrincipal')),
    outstanding: str(fd.get('outstanding')),
    openingDate: str(fd.get('openingDate')),
    interestRate: str(fd.get('interestRate')),
    paymentAmount: str(fd.get('paymentAmount')),
    frequency: str(fd.get('frequency')),
    startDate: str(fd.get('startDate')),
    dueDate: str(fd.get('dueDate')),
    nextDueOn: str(fd.get('nextDueOn')),
    paymentAccountId: str(fd.get('paymentAccountId')),
    notes: str(fd.get('notes')),
    isEdit: str(fd.get('isEdit')) === '1',
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: SESSION }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('save_debt', {
    p_id: d.id,
    p_creditor: d.creditor,
    p_kind: d.kind,
    p_initial_principal: centsToDecimalString(d.initialPrincipal),
    p_opening_outstanding: centsToDecimalString(d.outstandingCents),
    p_opening_date: d.openingDate,
    p_interest_rate: d.interestRate,
    p_payment_amount: d.paymentAmount == null ? null : centsToDecimalString(d.paymentAmount),
    p_frequency: d.frequency,
    p_start_date: d.startDate,
    p_due_date: d.dueDate,
    p_next_due_on: d.nextDueOn,
    p_payment_account_id: d.paymentAccountId,
    p_notes: d.notes,
  })
  if (error) return { error: dbMessage(error, 'No se pudo guardar la deuda. Inténtalo de nuevo.') }
  revalidatePath('/', 'layout')
  redirect(`/debts/${d.id}?saved=1`)
}

export async function recordDebtPaymentAction(_prev: WealthFormState, fd: FormData): Promise<WealthFormState> {
  const parsed = debtPaymentSchema.safeParse({
    id: str(fd.get('id')),
    debtId: str(fd.get('debtId')),
    paidOn: str(fd.get('paidOn')),
    principal: str(fd.get('principal')),
    interest: str(fd.get('interest')),
    kind: str(fd.get('kind')),
    fromAccountId: str(fd.get('fromAccountId')),
    notes: str(fd.get('notes')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: SESSION }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('record_debt_payment', {
    p_id: d.id,
    p_debt_id: d.debtId,
    p_paid_on: d.paidOn,
    p_principal: centsToDecimalString(d.principal),
    p_interest: centsToDecimalString(d.interest),
    p_kind: d.kind,
    p_from_account_id: d.fromAccountId,
    p_notes: d.notes,
  })
  if (error) return { error: dbMessage(error, 'No se pudo registrar el pago. Inténtalo de nuevo.') }
  revalidatePath('/', 'layout')
  redirect(`/debts/${d.debtId}?paid=1`)
}

async function simpleRpc(fd: FormData, fn: string, args: (id: string) => Record<string, unknown>, back: (id: string, ok: boolean) => string) {
  const id = str(fd.get('id'))
  if (!uuidRe.test(id)) redirect('/debts')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc(fn, args(id))
  revalidatePath('/', 'layout')
  redirect(back(id, !error))
}

export async function deleteDebtPaymentAction(fd: FormData): Promise<void> {
  const debt = str(fd.get('debtId'))
  const back = uuidRe.test(debt) ? `/debts/${debt}` : '/debts'
  await simpleRpc(fd, 'delete_debt_payment', (id) => ({ p_id: id }), (_i, ok) => (ok ? `${back}?payment_deleted=1` : `${back}?error=delete`))
}

export async function deleteDebtAction(fd: FormData): Promise<void> {
  await simpleRpc(fd, 'delete_debt', (id) => ({ p_id: id }), (id, ok) => (ok ? '/debts?deleted=1' : `/debts/${id}?error=delete`))
}

export async function archiveDebtAction(fd: FormData): Promise<void> {
  const archived = str(fd.get('archived')) === '1'
  await simpleRpc(fd, 'set_debt_archived', (id) => ({ p_id: id, p_archived: archived }), (id, ok) => (ok ? `/debts/${id}?${archived ? 'archived' : 'restored'}=1` : `/debts/${id}?error=archive`))
}

// ---------------------------------------------------------------------------
// Activos de inversión
// ---------------------------------------------------------------------------
export async function saveInstrumentAction(_prev: WealthFormState, fd: FormData): Promise<WealthFormState> {
  const parsed = instrumentSchema.safeParse({
    id: str(fd.get('id')),
    kind: str(fd.get('kind')),
    name: str(fd.get('name')),
    symbol: str(fd.get('symbol')),
    isin: str(fd.get('isin')),
    currency: str(fd.get('currency')) || 'EUR',
    provider: str(fd.get('provider')) || 'manual',
    externalId: str(fd.get('externalId')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: SESSION }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const row = { kind: d.kind, name: d.name, symbol: d.symbol, isin: d.isin, currency: d.currency, provider: d.provider, external_id: d.externalId }
  let id = d.id
  if (uuidRe.test(id)) {
    const { error } = await supabase.from('instruments').update(row).eq('id', id)
    if (error) return { error: dbMessage(error, 'No se pudo guardar el activo.') }
  } else {
    const { data, error } = await supabase.from('instruments').insert(row).select('id').single()
    if (error || !data) return { error: dbMessage(error ?? {}, 'No se pudo crear el activo.') }
    id = (data as { id: string }).id
  }
  revalidatePath('/', 'layout')
  redirect(`/investments/${id}?saved=1`)
}

export async function deleteInstrumentAction(fd: FormData): Promise<void> {
  const id = str(fd.get('id'))
  if (!uuidRe.test(id)) redirect('/investments')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('instruments').delete().eq('id', id)
  revalidatePath('/', 'layout')
  redirect(error ? `/investments/${id}?error=delete` : '/investments?deleted=1')
}

export async function archiveInstrumentAction(fd: FormData): Promise<void> {
  const id = str(fd.get('id'))
  if (!uuidRe.test(id)) redirect('/investments')
  const archived = str(fd.get('archived')) === '1'
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('instruments').update({ is_archived: archived }).eq('id', id)
  revalidatePath('/', 'layout')
  redirect(`/investments/${id}?${error ? 'error=archive' : archived ? 'archived=1' : 'restored=1'}`)
}

// ---------------------------------------------------------------------------
// Operaciones y precios
// ---------------------------------------------------------------------------
export async function recordTradeAction(_prev: WealthFormState, fd: FormData): Promise<WealthFormState> {
  const parsed = tradeSchema.safeParse({
    id: str(fd.get('id')),
    instrumentId: str(fd.get('instrumentId')),
    side: str(fd.get('side')),
    quantity: str(fd.get('quantity')),
    unitPrice: str(fd.get('unitPrice')),
    fee: str(fd.get('fee')),
    fxToEur: str(fd.get('fxToEur')),
    tradedOn: str(fd.get('tradedOn')),
    accountId: str(fd.get('accountId')),
    notes: str(fd.get('notes')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: SESSION }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('record_trade', {
    p_id: d.id,
    p_instrument_id: d.instrumentId,
    p_side: d.side,
    p_quantity: d.quantity,
    p_unit_price: d.unitPrice,
    p_fee: centsToDecimalString(d.fee),
    p_fx_to_eur: d.fxToEur,
    p_traded_on: d.tradedOn,
    p_account_id: d.accountId,
    p_notes: d.notes,
  })
  if (error) return { error: dbMessage(error, 'No se pudo registrar la operación. Inténtalo de nuevo.') }
  revalidatePath('/', 'layout')
  redirect(`/investments/${d.instrumentId}?traded=1`)
}

export async function deleteTradeAction(fd: FormData): Promise<void> {
  const inst = str(fd.get('instrumentId'))
  const back = uuidRe.test(inst) ? `/investments/${inst}` : '/investments'
  await simpleRpc(fd, 'delete_trade', (id) => ({ p_id: id }), (_i, ok) => (ok ? `${back}?trade_deleted=1` : `${back}?error=trade`))
}

export async function addPriceAction(_prev: WealthFormState, fd: FormData): Promise<WealthFormState> {
  const parsed = priceSchema.safeParse({ instrumentId: str(fd.get('instrumentId')), price: str(fd.get('price')), asOf: str(fd.get('asOf')) })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: SESSION }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  // El precio manual se fecha a las 12:00 UTC del día indicado (la hora real no se conoce: no se inventa otra).
  // Si ese instante aún no ha llegado (precio de hoy antes del mediodía UTC) se usa el momento actual, para no
  // quedar «en el futuro» y tapar cotizaciones automáticas más recientes.
  const noon = new Date(`${d.asOf}T12:00:00Z`)
  const asOf = (noon.getTime() > Date.now() ? new Date() : noon).toISOString()
  const { error } = await supabase.from('investment_prices').insert({ instrument_id: d.instrumentId, price: d.price, as_of: asOf, source: 'manual' })
  if (error) return { error: dbMessage(error, 'No se pudo guardar el precio.') }
  revalidatePath('/', 'layout')
  redirect(`/investments/${d.instrumentId}?priced=1`)
}

export async function refreshQuotesAction(): Promise<RefreshReport | { error: string }> {
  if (!(await needUser())) return { error: SESSION }
  try {
    const report = await refreshQuotes()
    revalidatePath('/', 'layout')
    return report
  } catch {
    return { error: 'No se pudieron actualizar las cotizaciones.' }
  }
}
