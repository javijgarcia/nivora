import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EMPTY_FILTERS, PAGE_SIZE, type ActivityFilters } from '@/lib/activity-filters'
import { normalizeLayout, type LayoutItem } from '@/lib/dashboard-layout'
import { decimalToCents } from '@/lib/money'
import { buildMonthly, buildNetWorth, type MonthlyRow, type MonthPoint, type NetWorthRow, type NetWorthSummary } from '@/lib/net-worth'
import type {
  AccountBalanceRow,
  AccountRow,
  CategoryRow,
  ProfileRow,
  TransactionRow,
  TransferRow,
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
  const all = check(acc, 'las cuentas') as AccountRow[]
  return {
    // Las deudas son cuentas ocultas (is_debt): no aparecen en selectores ni listados de cuentas.
    // Se filtra en JS (no en la consulta) para que la app siga funcionando si aún no se aplicó la migración 0006.
    accounts: all.filter((a) => a.is_debt !== true),
    /** Incluye las cuentas de deuda: solo para resolver nombres (p. ej. la pata de un pago de préstamo). */
    accountsAll: all,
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
  notes: string | null
  tags: string[]
  occurredOn: string
  direction: 'in' | 'out' | null
  transferId: string | null
  accountId: string
  accountName: string
  accountColor: string
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  categoryColor: string | null
}

type TxLike = Pick<
  TransactionRow,
  | 'id'
  | 'account_id'
  | 'category_id'
  | 'type'
  | 'status'
  | 'amount'
  | 'description'
  | 'notes'
  | 'tags'
  | 'occurred_on'
  | 'transfer_id'
  | 'transfer_direction'
>

function toView(t: TxLike, accountById: Map<string, AccountRow>, categoryById: Map<string, CategoryRow>): TransactionView {
  const account = accountById.get(t.account_id)
  const category = t.category_id ? categoryById.get(t.category_id) : undefined
  return {
    id: t.id,
    type: t.type,
    status: t.status,
    amountCents: decimalToCents(t.amount),
    description: t.description,
    notes: t.notes ?? null,
    tags: t.tags ?? [],
    occurredOn: t.occurred_on,
    direction: t.transfer_direction,
    transferId: t.transfer_id,
    accountId: t.account_id,
    accountName: account?.name ?? 'Cuenta',
    accountColor: account?.color ?? '#238B70',
    categoryId: t.category_id,
    categoryName: category?.name ?? null,
    categoryIcon: category?.icon ?? null,
    categoryColor: category?.color ?? null,
  }
}

const TX_COLUMNS =
  'id, account_id, category_id, type, status, amount, description, notes, tags, occurred_on, transfer_id, transfer_direction, created_at'

/** Últimos movimientos (para la portada). */
export async function loadTransactions(limit: number): Promise<TransactionView[]> {
  const supabase = await createSupabaseServerClient()
  const [{ accountsAll: accounts, categories }, tx] = await Promise.all([
    loadReference(),
    supabase
      .from('transactions')
      .select(TX_COLUMNS)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit),
  ])
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  return (check(tx, 'los movimientos') as TransactionRow[]).map((t) => toView(t, accountById, categoryById))
}

export interface ActivityResult {
  rows: TransactionView[]
  total: number
  incomeCents: number
  expenseCents: number
}

/**
 * Búsqueda con filtros y paginación. Una sola consulta (RPC search_transactions): devuelve la página
 * y, calculados sobre TODO el conjunto filtrado, el recuento y los totales de ingresos/gastos.
 * Los filtros ya llegan validados por parseFilters().
 */
export async function searchTransactions(f: ActivityFilters, pageSize = PAGE_SIZE): Promise<ActivityResult> {
  const supabase = await createSupabaseServerClient()
  const [{ accountsAll: accounts, categories }, res] = await Promise.all([
    loadReference(),
    supabase.rpc('search_transactions', {
      p_q: f.q || null,
      p_type: f.type,
      p_account_id: f.account,
      p_category_id: f.category,
      p_status: f.status,
      p_from: f.from,
      p_to: f.to,
      p_limit: pageSize,
      p_offset: (f.page - 1) * pageSize,
    }),
  ])
  type Row = TxLike & { total_count: number | string; total_income: number | string; total_expense: number | string }
  const data = check(res, 'los movimientos') as Row[]
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const first = data[0]
  return {
    rows: data.map((t) => toView(t, accountById, categoryById)),
    // Una página fuera de rango devuelve 0 filas: el recuento real no está disponible (se trata como 0)
    total: first ? Number(first.total_count) : 0,
    incomeCents: first ? decimalToCents(first.total_income) : 0,
    expenseCents: first ? decimalToCents(first.total_expense) : 0,
  }
}

export interface TransferDetail {
  id: string
  fromAccountId: string
  toAccountId: string
  amountCents: number
  occurredOn: string
  notes: string | null
}

export interface TransactionDetail {
  tx: TransactionView
  transfer: TransferDetail | null
}

/** Un movimiento (RLS: solo si es tuyo) y, si es una pata de traspaso, el traspaso completo. */
export async function loadTransactionDetail(id: string): Promise<TransactionDetail | null> {
  const supabase = await createSupabaseServerClient()
  const [{ accountsAll: accounts, categories }, res] = await Promise.all([
    loadReference(),
    supabase.from('transactions').select(TX_COLUMNS).eq('id', id).maybeSingle(),
  ])
  if (res.error || !res.data) return null
  const row = res.data as TransactionRow
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const tx = toView(row, accountById, categoryById)

  let transfer: TransferDetail | null = null
  if (row.transfer_id) {
    const tr = await supabase
      .from('transfers')
      .select('id, from_account_id, to_account_id, amount, occurred_on, notes')
      .eq('id', row.transfer_id)
      .maybeSingle()
    if (tr.data) {
      const t = tr.data as TransferRow
      transfer = {
        id: t.id,
        fromAccountId: t.from_account_id,
        toAccountId: t.to_account_id,
        amountCents: decimalToCents(t.amount),
        occurredOn: t.occurred_on,
        notes: t.notes,
      }
    }
  }
  return { tx, transfer }
}

/** Ingresos y gastos realizados de una cuenta en un rango (reutiliza la misma RPC que Actividad). */
export async function loadAccountPeriodTotals(accountId: string, from: string, to: string) {
  const r = await searchTransactions({ ...EMPTY_FILTERS, account: accountId, from, to }, 1)
  return { incomeCents: r.incomeCents, expenseCents: r.expenseCents, count: r.total }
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

/**
 * Patrimonio y su evolución (RPC net_worth_history). Devuelve null si falla (p. ej. falta aplicar la
 * migración 0003): el dashboard degrada ese módulo en vez de romper toda la portada.
 */
export async function loadNetWorth(today: string, months = 12): Promise<NetWorthSummary | null> {
  const supabase = await createSupabaseServerClient()
  const res = await supabase.rpc('net_worth_history', { p_today: today, p_months: months })
  if (res.error || !Array.isArray(res.data)) return null
  return buildNetWorth(res.data as NetWorthRow[])
}

export async function loadMonthlySummary(today: string, months = 6): Promise<MonthPoint[] | null> {
  const supabase = await createSupabaseServerClient()
  const res = await supabase.rpc('monthly_summary', { p_today: today, p_months: months })
  if (res.error || !Array.isArray(res.data)) return null
  return buildMonthly(res.data as MonthlyRow[])
}

export const loadDashboardLayout = cache(async (): Promise<LayoutItem[]> => {
  const supabase = await createSupabaseServerClient()
  const res = await supabase.from('dashboard_preferences').select('layout').maybeSingle()
  return normalizeLayout(res.data?.layout)
})

/** Gastos realizados HOY (la BD suma solo `posted`; los traspasos no son gasto). null si falla la consulta. */
export async function loadSpentToday(today: string): Promise<{ cents: number; count: number } | null> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc('search_transactions', {
    p_q: null, p_type: 'expense', p_account_id: null, p_category_id: null, p_status: 'posted',
    p_from: today, p_to: today, p_limit: 1, p_offset: 0,
  })
  if (error) return null
  const row = ((data ?? []) as { total_count: number | string; total_expense: number | string }[])[0]
  if (!row) return { cents: 0, count: 0 }
  return { cents: decimalToCents(row.total_expense), count: Number(row.total_count) }
}
