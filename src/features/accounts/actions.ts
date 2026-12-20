'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { accountIconName } from '@/components/icons'
import { centsToDecimalString } from '@/lib/money'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { createAccountSchema, updateAccountSchema } from '@/schemas/account'

export type AccountFormState = {
  error?: string
  fieldErrors?: Record<string, string>
  values?: Record<string, string>
} | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')

export async function createAccountAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const raw = {
    name: str(formData.get('name')),
    type: str(formData.get('type')),
    institution: str(formData.get('institution')),
    color: str(formData.get('color')),
    initialBalance: str(formData.get('initialBalance')),
    initialBalanceDate: str(formData.get('initialBalanceDate')),
    includeInNetWorth: formData.get('includeInNetWorth') === 'on',
  }
  const values = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]))
  const parsed = createAccountSchema.safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '')
      if (key && !fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return { fieldErrors, values }
  }

  const user = await getCurrentUser()
  if (!user) return { error: 'Sesión caducada. Vuelve a iniciar sesión.', values }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('accounts').insert({
    name: d.name,
    type: d.type,
    institution: d.institution,
    icon: accountIconName(d.type),
    color: d.color,
    initial_balance: centsToDecimalString(d.initialBalance),
    initial_balance_date: d.initialBalanceDate,
    include_in_net_worth: d.includeInNetWorth,
    currency: 'EUR', // multidivisa: Fase 6
  })
  if (error) return { error: 'No se pudo crear la cuenta. Inténtalo de nuevo.', values }

  revalidatePath('/', 'layout')
  redirect('/accounts')
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function updateAccountAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const raw = {
    id: str(formData.get('id')),
    name: str(formData.get('name')),
    type: str(formData.get('type')),
    institution: str(formData.get('institution')),
    color: str(formData.get('color')),
    initialBalance: str(formData.get('initialBalance')),
    initialBalanceDate: str(formData.get('initialBalanceDate')),
    includeInNetWorth: formData.get('includeInNetWorth') === 'on',
  }
  const values = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]))
  const parsed = updateAccountSchema.safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '')
      if (key && !fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return { fieldErrors, values }
  }
  const user = await getCurrentUser()
  if (!user) return { error: 'Sesión caducada. Vuelve a iniciar sesión.', values }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('accounts')
    .update({
      name: d.name,
      type: d.type,
      institution: d.institution,
      icon: accountIconName(d.type),
      color: d.color,
      initial_balance: centsToDecimalString(d.initialBalance),
      initial_balance_date: d.initialBalanceDate,
      include_in_net_worth: d.includeInNetWorth,
    })
    .eq('id', d.id)
    .select('id')
  if (error || !data || data.length === 0) return { error: 'No se pudo guardar la cuenta. Inténtalo de nuevo.', values }

  revalidatePath('/', 'layout')
  redirect(`/accounts/${d.id}?saved=1`)
}

/** Archivar conserva todo el historial; la cuenta deja de ofrecerse al registrar movimientos. */
export async function setAccountArchivedAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  const archived = str(formData.get('archived')) === 'true'
  if (!uuidRe.test(id)) redirect('/accounts')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('accounts').update({ is_archived: archived }).eq('id', id)
  if (error) redirect(`/accounts/${id}?error=archive`)
  revalidatePath('/', 'layout')
  redirect(archived ? '/accounts' : `/accounts/${id}`)
}

/** Solo se pueden borrar cuentas sin movimientos (la BD lo impone con ON DELETE RESTRICT). */
export async function deleteAccountAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/accounts')
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('accounts').delete().eq('id', id).select('id')
  if (error || !data || data.length === 0) redirect(`/accounts/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect('/accounts?deleted=1')
}
