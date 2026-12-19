import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decimalToCents } from '@/lib/money'
import type {
  AccountBalanceRow,
  AccountRow,
  CategoryRow,
  ProfileRow,
  TransactionRow,
  UserPreferencesRow,
} from '@/types/db'

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`No se pudo cargar ${what}`)
  return (res.data ?? ([] as unknown)) as T
}

/** Cuentas + categorías (deduplicado por petición: layout y página comparten la consulta). */
export const loadReference = cache(async () => {
  const supabase = await createSupabaseServerClient()
  const [acc, cat] = await Promise.all([
    supabase.from('accounts').select('*').order('is_archived').order('sort_order').order('created_at'),
    supabase.from('categories').select('*').order('kind').order('sort_order'),
  ])
  return {
    accounts: check(acc, 'las cuentas') as AccountRow[],
    categories: check(cat, 'las categorías') as CategoryRow[],
  }
})

export interface AccountWithBalance extends AccountRow {
  balanceCents: number
}

export const loadAccountsWithBalances = cache(async (): Promise<AccountWithBalance[]> => {
  const supabase = await createSupabaseServerClient()
  const [{ accounts }, bal] = await Promise.all([
    loadReference(),
    supabase.from('account_balances').select('account_id, currency, balance'),
  ])
  const balances = new Map(
    (check(bal, 'los saldos') as AccountBalanceRow[]).map((b) => [b.account_id, decimalToCents(b.balance)]),
  )
  return accounts.map((a) => ({ ...a, balanceCents: balances.get(a.id) ?? decimalToCents(a.initial_balance) }))
})

export interface TransactionView {
  id: string
  type: TransactionRow['type']
  status: TransactionRow['status']
  amountCents: number
  description: string
  occurredOn: string
  direction: 'in' | 'out' | null
  accountName: string
  accountColor: string
  categoryName: string | null
  categoryIcon: string | null
  categoryColor: string | null
}

export async function loadTransactions(limit: number): Promise<TransactionView[]> {
  const supabase = await createSupabaseServerClient()
  const [{ accounts, categories }, tx] = await Promise.all([
    loadReference(),
    supabase
      .from('transactions')
      .select('id, account_id, category_id, type, status, amount, description, occurred_on, transfer_direction, created_at')
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit),
  ])
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  return (check(tx, 'los movimientos') as TransactionRow[]).map((t) => {
    const account = accountById.get(t.account_id)
    const category = t.category_id ? categoryById.get(t.category_id) : undefined
    return {
      id: t.id,
      type: t.type,
      status: t.status,
      amountCents: decimalToCents(t.amount),
      description: t.description,
      occurredOn: t.occurred_on,
      direction: t.transfer_direction,
      accountName: account?.name ?? 'Cuenta',
      accountColor: account?.color ?? '#238B70',
      categoryName: category?.name ?? null,
      categoryIcon: category?.icon ?? null,
      categoryColor: category?.color ?? null,
    }
  })
}

export const loadProfileAndPreferences = cache(async () => {
  const supabase = await createSupabaseServerClient()
  const [p, pr] = await Promise.all([
    supabase.from('profiles').select('display_name, timezone, locale, currency').maybeSingle(),
    supabase.from('user_preferences').select('theme, hide_balances, auto_hide_on_open').maybeSingle(),
  ])
  const profile: ProfileRow = (p.data as ProfileRow | null) ?? {
    display_name: null,
    timezone: 'Europe/Madrid',
    locale: 'es-ES',
    currency: 'EUR',
  }
  const preferences: UserPreferencesRow = (pr.data as UserPreferencesRow | null) ?? {
    theme: 'system',
    hide_balances: false,
    auto_hide_on_open: false,
  }
  return { profile, preferences }
})
