'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { centsToDecimalString, parseAmountToCents } from '@/lib/money'
import { todayISO } from '@/lib/dates'
import { parseTags } from '@/lib/tags'
import { newId } from '@/lib/utils'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { updateTransactionSchema, updateTransferSchema } from '@/schemas/transaction'
import type { TransactionRow } from '@/types/db'

export type TxFormState = {
  error?: string
  fieldErrors?: Record<string, string>
} | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function collectErrors(issues: Array<{ path: PropertyKey[]; message: string }>) {
  const fieldErrors: Record<string, string> = {}
  for (const issue of issues) {
    const key = String(issue.path[0] ?? '')
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message
  }
  return fieldErrors
}

/** Traduce los errores de la BD a mensajes que el usuario entiende (sin filtrar detalles internos). */
function dbMessage(error: { code?: string; message?: string }): string {
  if (error.code === '23514') return 'Los datos no son coherentes (por ejemplo, la categoría no corresponde al tipo).'
  if (error.code === '23503') return 'La cuenta o la categoría elegida ya no existe.'
  if (error.code === 'P0002') return 'Ese movimiento ya no existe. Puede que lo hayas borrado desde otro dispositivo.'
  return 'No se pudo guardar. Inténtalo de nuevo.'
}

async function ensureUser() {
  const user = await getCurrentUser()
  return user
}

/** La fecha no puede ser anterior al saldo inicial de la cuenta (no contaría en su saldo). */
async function checkAgainstInitialDate(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  accountId: string,
  date: string,
): Promise<string | null> {
  const { data } = await supabase.from('accounts').select('name, initial_balance_date').eq('id', accountId).maybeSingle()
  if (!data) return 'La cuenta elegida no existe.'
  if (date < (data.initial_balance_date as string)) {
    return `Esa fecha es anterior al saldo inicial de «${data.name}» (${data.initial_balance_date}) y no contaría en su saldo.`
  }
  return null
}

export async function updateTransactionAction(_prev: TxFormState, formData: FormData): Promise<TxFormState> {
  const amountText = str(formData.get('amount'))
  const cents = parseAmountToCents(amountText)
  const categoryRaw = str(formData.get('categoryId'))
  const notes = str(formData.get('notes')).trim()

  const parsed = updateTransactionSchema.safeParse({
    id: str(formData.get('id')),
    type: str(formData.get('type')),
    status: str(formData.get('status')),
    amountCents: cents ?? 0,
    accountId: str(formData.get('accountId')),
    categoryId: categoryRaw === '' ? null : categoryRaw,
    description: str(formData.get('description')),
    notes: notes === '' ? null : notes,
    occurredOn: str(formData.get('occurredOn')),
    tags: parseTags(str(formData.get('tags'))),
  })
  if (!parsed.success) {
    const fe = collectErrors(parsed.error.issues)
    if (fe.amountCents) fe.amount = cents === null ? 'Introduce un importe válido, por ejemplo 12,50' : fe.amountCents
    return { fieldErrors: fe }
  }
  const user = await ensureUser()
  if (!user) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const dateError = await checkAgainstInitialDate(supabase, d.accountId, d.occurredOn)
  if (dateError) return { fieldErrors: { occurredOn: dateError } }

  // Un traspaso se edita por su propio formulario; aquí solo ingresos y gastos
  const { data, error } = await supabase
    .from('transactions')
    .update({
      type: d.type,
      status: d.status,
      amount: centsToDecimalString(d.amountCents),
      account_id: d.accountId,
      category_id: d.categoryId,
      description: d.description,
      notes: d.notes,
      tags: d.tags,
      occurred_on: d.occurredOn,
    })
    .eq('id', d.id)
    .neq('type', 'transfer')
    .select('id')
  if (error) return { error: dbMessage(error) }
  if (!data || data.length === 0) return { error: dbMessage({ code: 'P0002' }) }

  revalidatePath('/', 'layout')
  redirect('/activity')
}

export async function updateTransferAction(_prev: TxFormState, formData: FormData): Promise<TxFormState> {
  const cents = parseAmountToCents(str(formData.get('amount')))
  const notes = str(formData.get('notes')).trim()
  const parsed = updateTransferSchema.safeParse({
    id: str(formData.get('transferId')),
    fromAccountId: str(formData.get('fromAccountId')),
    toAccountId: str(formData.get('toAccountId')),
    amountCents: cents ?? 0,
    occurredOn: str(formData.get('occurredOn')),
    description: str(formData.get('description')),
    notes: notes === '' ? null : notes,
  })
  if (!parsed.success) {
    const fe = collectErrors(parsed.error.issues)
    if (fe.amountCents) fe.amount = cents === null ? 'Introduce un importe válido, por ejemplo 12,50' : fe.amountCents
    return { fieldErrors: fe }
  }
  const user = await ensureUser()
  if (!user) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  for (const accountId of [d.fromAccountId, d.toAccountId]) {
    const err = await checkAgainstInitialDate(supabase, accountId, d.occurredOn)
    if (err) return { fieldErrors: { occurredOn: err } }
  }
  const { error } = await supabase.rpc('update_transfer', {
    p_id: d.id,
    p_from_account_id: d.fromAccountId,
    p_to_account_id: d.toAccountId,
    p_amount: centsToDecimalString(d.amountCents),
    p_occurred_on: d.occurredOn,
    p_description: d.description,
    p_notes: d.notes,
  })
  if (error) return { error: dbMessage(error) }

  revalidatePath('/', 'layout')
  redirect('/activity')
}

/** Borra un movimiento. Si es una pata de traspaso, borra el traspaso entero (las dos patas). */
export async function deleteTransactionAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/activity')
  const supabase = await createSupabaseServerClient()
  const { data: row } = await supabase.from('transactions').select('id, transfer_id').eq('id', id).maybeSingle()
  if (!row) redirect('/activity') // ya no existe: el resultado deseado ya se cumple

  const res = row.transfer_id
    ? await supabase.from('transfers').delete().eq('id', row.transfer_id as string).select('id')
    : await supabase.from('transactions').delete().eq('id', id).select('id')
  if (res.error || !res.data || res.data.length === 0) redirect(`/activity/${id}?error=delete`)

  revalidatePath('/', 'layout')
  redirect('/activity?deleted=1')
}

/** Duplica un movimiento con fecha de hoy (la fecha original no tiene por qué servir) y abre el nuevo para editarlo. */
export async function duplicateTransactionAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/activity')
  const supabase = await createSupabaseServerClient()
  const [{ data: row }, { data: profile }] = await Promise.all([
    supabase
      .from('transactions')
      .select('id, account_id, category_id, type, amount, description, notes, tags, transfer_id')
      .eq('id', id)
      .maybeSingle(),
    supabase.from('profiles').select('timezone').maybeSingle(),
  ])
  if (!row) redirect('/activity')
  const t = row as Pick<
    TransactionRow,
    'id' | 'account_id' | 'category_id' | 'type' | 'amount' | 'description' | 'notes' | 'tags' | 'transfer_id'
  >
  const today = todayISO((profile?.timezone as string | undefined) ?? undefined)
  const copyId = newId()

  if (t.transfer_id) {
    const { data: tr } = await supabase
      .from('transfers')
      .select('from_account_id, to_account_id, amount, notes')
      .eq('id', t.transfer_id)
      .maybeSingle()
    if (!tr) redirect(`/activity/${id}?error=duplicate`)
    const { error } = await supabase.rpc('create_transfer', {
      p_id: copyId,
      p_from_account_id: tr.from_account_id,
      p_to_account_id: tr.to_account_id,
      p_amount: tr.amount,
      p_occurred_on: today,
      p_description: t.description,
      p_notes: tr.notes,
    })
    if (error) redirect(`/activity/${id}?error=duplicate`)
    revalidatePath('/', 'layout')
    redirect('/activity')
  }

  const { error } = await supabase.from('transactions').insert({
    id: copyId,
    account_id: t.account_id,
    category_id: t.category_id,
    type: t.type,
    status: 'posted',
    amount: t.amount,
    description: t.description,
    notes: t.notes,
    tags: t.tags ?? [],
    occurred_on: today,
  })
  if (error) redirect(`/activity/${id}?error=duplicate`)
  revalidatePath('/', 'layout')
  redirect(`/activity/${copyId}?duplicated=1`)
}

/** Marca un movimiento pendiente como realizado (o al revés) con un toque. */
export async function setStatusAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  const status = str(formData.get('status'))
  if (!uuidRe.test(id) || (status !== 'posted' && status !== 'pending')) redirect('/activity')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('transactions').update({ status }).eq('id', id).neq('type', 'transfer')
  if (error) redirect(`/activity/${id}?error=status`)
  revalidatePath('/', 'layout')
  redirect(`/activity/${id}`)
}
