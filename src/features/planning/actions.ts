'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { centsToDecimalString } from '@/lib/money'
import { safeNextPath } from '@/lib/utils'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { todayISO } from '@/lib/dates'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { budgetSchema, contributionSchema, eventSchema, goalSchema, ruleSchema } from '@/schemas/planning'

export type PlanFormState = {
  error?: string
  fieldErrors?: Record<string, string>
} | null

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

function dbMessage(error: { code?: string; message?: string }, fallback: string): string {
  if (error.code === '23514') {
    if ((error.message ?? '').includes('kind')) return 'La categoría no corresponde al tipo (gasto/ingreso) elegido.'
    if ((error.message ?? '').includes('expense')) return 'Los presupuestos solo se pueden crear para categorías de gasto.'
    return 'Los datos no son válidos.'
  }
  if (error.code === '23505') return 'Ya existe uno igual (por ejemplo, un presupuesto para esa categoría o una ocurrencia en esa fecha).'
  if (error.code === '23503') return 'Alguna cuenta o categoría elegida ya no existe.'
  if (error.code === '28000') return 'Sesión caducada. Vuelve a iniciar sesión.'
  return fallback
}

async function needUser(): Promise<boolean> {
  return Boolean(await getCurrentUser())
}

// ---------------------------------------------------------------------------
// Series recurrentes
// ---------------------------------------------------------------------------
export async function saveRuleAction(_prev: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const parsed = ruleSchema.safeParse({
    id: str(formData.get('id')),
    type: str(formData.get('type')),
    amount: str(formData.get('amount')),
    description: str(formData.get('description')),
    accountId: str(formData.get('accountId')),
    toAccountId: str(formData.get('toAccountId')),
    categoryId: str(formData.get('categoryId')),
    notes: str(formData.get('notes')),
    frequency: str(formData.get('frequency')),
    customDays: str(formData.get('customDays')),
    startDate: str(formData.get('startDate')),
    endDate: str(formData.get('endDate')),
    isActive: formData.get('isActive') === 'on',
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const { profile } = await loadProfileAndPreferences()
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('save_recurring_rule', {
    p_id: d.id,
    p_account_id: d.accountId,
    p_to_account_id: d.toAccountId,
    p_category_id: d.categoryId,
    p_type: d.type,
    p_amount: centsToDecimalString(d.amount),
    p_description: d.description,
    p_notes: d.notes,
    p_frequency: d.frequency,
    p_custom_days: d.customDays,
    p_start_date: d.startDate,
    p_end_date: d.endDate,
    p_is_active: d.isActive,
    p_today: todayISO(profile.timezone),
  })
  if (error) return { error: dbMessage(error, 'No se pudo guardar la recurrencia. Inténtalo de nuevo.') }
  revalidatePath('/', 'layout')
  redirect(`/recurring/${d.id}?saved=1`)
}

export async function deleteRuleAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/recurring')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('delete_recurring_rule', { p_id: id })
  if (error) redirect(`/recurring/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect('/recurring?deleted=1')
}

// ---------------------------------------------------------------------------
// Ocurrencias previstas y eventos puntuales
// ---------------------------------------------------------------------------
function backTo(formData: FormData, fallback = '/calendar'): string {
  return safeNextPath(str(formData.get('back'))) || fallback
}

async function scheduledRpc(formData: FormData, fn: 'complete_scheduled' | 'skip_scheduled' | 'reopen_scheduled', args: Record<string, unknown>) {
  const id = str(formData.get('id'))
  const back = backTo(formData)
  if (!uuidRe.test(id)) redirect(back)
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc(fn, { p_id: id, ...args })
  revalidatePath('/', 'layout')
  const sep = back.includes('?') ? '&' : '?'
  redirect(error ? `${back}${sep}error=schedule` : back)
}

/** Marcar como realizado: crea el movimiento real. Sin campos extra usa lo previsto. */
export async function completeScheduledAction(formData: FormData): Promise<void> {
  const date = str(formData.get('date'))
  const amount = str(formData.get('amount'))
  const description = formData.get('description')
  const args: Record<string, unknown> = {}
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) args.p_occurred_on = date
  if (amount.trim() !== '') {
    const { parseAmountToCents } = await import('@/lib/money')
    const c = parseAmountToCents(amount)
    if (c === null || c <= 0) redirect(`${backTo(formData)}${backTo(formData).includes('?') ? '&' : '?'}error=amount`)
    args.p_amount = centsToDecimalString(c)
  }
  if (typeof description === 'string' && description.trim() !== '') args.p_description = description.trim().slice(0, 200)
  await scheduledRpc(formData, 'complete_scheduled', args)
}
export async function skipScheduledAction(formData: FormData): Promise<void> {
  await scheduledRpc(formData, 'skip_scheduled', {})
}
export async function reopenScheduledAction(formData: FormData): Promise<void> {
  await scheduledRpc(formData, 'reopen_scheduled', {})
}

/** Crear un evento financiero puntual o editar UNA ocurrencia (si viene `id`). */
export async function saveEventAction(_prev: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const parsed = eventSchema.safeParse({
    type: str(formData.get('type')),
    amount: str(formData.get('amount')),
    description: str(formData.get('description')),
    accountId: str(formData.get('accountId')),
    toAccountId: str(formData.get('toAccountId')),
    categoryId: str(formData.get('categoryId')),
    notes: str(formData.get('notes')),
    scheduledOn: str(formData.get('scheduledOn')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const id = str(formData.get('id'))
  const supabase = await createSupabaseServerClient()
  const row = {
    type: d.type,
    amount: centsToDecimalString(d.amount),
    description: d.description,
    account_id: d.accountId,
    to_account_id: d.toAccountId,
    category_id: d.categoryId,
    notes: d.notes,
    scheduled_on: d.scheduledOn,
  }
  if (id) {
    if (!uuidRe.test(id)) return { error: 'Movimiento no válido.' }
    const { data, error } = await supabase.from('scheduled_transactions').update(row).eq('id', id).eq('status', 'planned').select('id')
    if (error) return { error: dbMessage(error, 'No se pudo guardar el cambio.') }
    if (!data || data.length === 0) return { error: 'Este movimiento ya no está previsto (¿lo has realizado u omitido?).' }
  } else {
    const { error } = await supabase.from('scheduled_transactions').insert({ ...row, original_on: d.scheduledOn })
    if (error) return { error: dbMessage(error, 'No se pudo crear el evento.') }
  }
  revalidatePath('/', 'layout')
  redirect(`/calendar?date=${d.scheduledOn}&view=month&saved=1`)
}

export async function deleteEventAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/calendar')
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('scheduled_transactions').delete().eq('id', id).is('rule_id', null).eq('status', 'planned').select('id')
  if (error || !data || data.length === 0) redirect(`/calendar/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect('/calendar?deleted=1')
}

// ---------------------------------------------------------------------------
// Presupuestos
// ---------------------------------------------------------------------------
export async function saveBudgetAction(_prev: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const parsed = budgetSchema.safeParse({
    categoryId: str(formData.get('categoryId')),
    amount: str(formData.get('amount')),
    thresholds: str(formData.get('thresholds')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const id = str(formData.get('id'))
  const supabase = await createSupabaseServerClient()
  const values = { amount: centsToDecimalString(d.amount), alert_thresholds: d.thresholds }
  const { error } = id
    ? uuidRe.test(id)
      ? await supabase.from('budgets').update(values).eq('id', id)
      : { error: { code: '', message: 'bad id' } }
    : await supabase.from('budgets').insert({ category_id: d.categoryId, ...values })
  if (error) return { error: dbMessage(error, 'No se pudo guardar el presupuesto.') }
  revalidatePath('/', 'layout')
  redirect('/budgets?saved=1')
}

export async function deleteBudgetAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/budgets')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('budgets').delete().eq('id', id)
  if (error) redirect(`/budgets/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect('/budgets?deleted=1')
}

// ---------------------------------------------------------------------------
// Objetivos de ahorro (solo seguimiento: no crean movimientos ni dinero)
// ---------------------------------------------------------------------------
export async function saveGoalAction(_prev: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const parsed = goalSchema.safeParse({
    name: str(formData.get('name')),
    target: str(formData.get('target')),
    deadline: str(formData.get('deadline')),
    accountId: str(formData.get('accountId')),
    icon: str(formData.get('icon')),
    color: str(formData.get('color')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const id = str(formData.get('id'))
  const supabase = await createSupabaseServerClient()
  const values = {
    name: d.name, target_amount: centsToDecimalString(d.target), deadline: d.deadline,
    account_id: d.accountId, icon: d.icon, color: d.color,
  }
  let goalId = id
  if (id) {
    if (!uuidRe.test(id)) return { error: 'Objetivo no válido.' }
    const { error } = await supabase.from('savings_goals').update(values).eq('id', id)
    if (error) return { error: dbMessage(error, 'No se pudo guardar el objetivo.') }
  } else {
    const { data, error } = await supabase.from('savings_goals').insert(values).select('id').single()
    if (error || !data) return { error: dbMessage(error ?? {}, 'No se pudo crear el objetivo.') }
    goalId = (data as { id: string }).id
  }
  revalidatePath('/', 'layout')
  redirect(`/goals/${goalId}?saved=1`)
}

export async function setGoalArchivedAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/goals')
  const archived = str(formData.get('archived')) === 'true'
  const supabase = await createSupabaseServerClient()
  await supabase.from('savings_goals').update({ is_archived: archived }).eq('id', id)
  revalidatePath('/', 'layout')
  redirect(archived ? '/goals?archived=1' : `/goals/${id}`)
}

export async function deleteGoalAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/goals')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('savings_goals').delete().eq('id', id)
  if (error) redirect(`/goals/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect('/goals?deleted=1')
}

export async function addContributionAction(_prev: PlanFormState, formData: FormData): Promise<PlanFormState> {
  const parsed = contributionSchema.safeParse({
    goalId: str(formData.get('goalId')),
    amount: str(formData.get('amount')),
    occurredOn: str(formData.get('occurredOn')),
    note: str(formData.get('note')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await needUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }
  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase
    .from('goal_contributions')
    .insert({ goal_id: d.goalId, amount: centsToDecimalString(d.amount), occurred_on: d.occurredOn, note: d.note })
  if (error) return { error: dbMessage(error, 'No se pudo guardar la aportación.') }
  revalidatePath('/', 'layout')
  redirect(`/goals/${d.goalId}?added=1`)
}

export async function deleteContributionAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  const goalId = str(formData.get('goalId'))
  if (!uuidRe.test(id) || !uuidRe.test(goalId)) redirect('/goals')
  const supabase = await createSupabaseServerClient()
  await supabase.from('goal_contributions').delete().eq('id', id)
  revalidatePath('/', 'layout')
  redirect(`/goals/${goalId}`)
}
