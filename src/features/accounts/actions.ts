'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { accountIconName } from '@/components/icons'
import { centsToDecimalString } from '@/lib/money'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { createAccountSchema } from '@/schemas/account'

export type AccountFormState = {
  error?: string
  fieldErrors?: Record<string, string>
  values?: Record<string, string>
} | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')

export async function createAccountAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const values = {
    name: str(formData.get('name')),
    type: str(formData.get('type')),
    institution: str(formData.get('institution')),
    color: str(formData.get('color')),
    initialBalance: str(formData.get('initialBalance')),
    initialBalanceDate: str(formData.get('initialBalanceDate')),
  }
  const parsed = createAccountSchema.safeParse(values)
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
    currency: 'EUR', // multidivisa: Fase 6
  })
  if (error) return { error: 'No se pudo crear la cuenta. Inténtalo de nuevo.', values }

  revalidatePath('/', 'layout')
  redirect('/accounts')
}
