/**
 * Tipos de las filas de la base de datos (a mano en la Fase 1).
 * Cuando el esquema crezca: `supabase gen types typescript --project-id <id> > src/types/database.ts`
 *
 * Nota: PostgREST devuelve `numeric` como number en JSON → siempre convertir con decimalToCents().
 */

export type AccountType = 'checking' | 'savings' | 'cash' | 'card' | 'investment' | 'other'
export type CategoryKind = 'income' | 'expense'
export type TransactionType = 'income' | 'expense' | 'transfer'
export type TransactionStatus = 'posted' | 'pending'
export type ThemePreference = 'system' | 'light' | 'dark'

export interface AccountRow {
  id: string
  name: string
  type: AccountType
  institution: string | null
  icon: string
  color: string
  initial_balance: number
  initial_balance_date: string
  currency: string
  is_archived: boolean
  include_in_net_worth: boolean
  sort_order: number
  /** Cuenta oculta que representa una deuda (Fase 6). Ausente si la migración 0006 no está aplicada. */
  is_debt?: boolean
}

export interface AccountBalanceRow {
  account_id: string
  currency: string
  balance: number
}

export interface CategoryRow {
  id: string
  parent_id: string | null
  name: string
  kind: CategoryKind
  icon: string
  color: string
  sort_order: number
  is_archived: boolean
}

export interface TransactionRow {
  id: string
  account_id: string
  category_id: string | null
  type: TransactionType
  status: TransactionStatus
  amount: number
  description: string
  notes: string | null
  tags: string[]
  occurred_on: string
  transfer_id: string | null
  transfer_direction: 'in' | 'out' | null
  created_at: string
}

export interface UserPreferencesRow {
  theme: ThemePreference
  hide_balances: boolean
  auto_hide_on_open: boolean
}

export interface ProfileRow {
  display_name: string | null
  timezone: string
  locale: string
  currency: string
}

export interface TransferRow {
  id: string
  from_account_id: string
  to_account_id: string
  amount: number
  occurred_on: string
  notes: string | null
}

export type ImportStatus = 'completed' | 'reverted'
export type ImportRowStatus = 'imported' | 'duplicate' | 'rejected'

export interface ImportBatchRow {
  id: string
  account_id: string
  source: 'csv' | 'xlsx'
  file_name: string
  status: ImportStatus
  total_rows: number
  imported_count: number
  duplicate_count: number
  rejected_count: number
  created_at: string
  reverted_at: string | null
}

export interface ImportRowRow {
  id: number
  batch_id: string
  row_number: number
  status: ImportRowStatus
  reason: string | null
  occurred_on: string | null
  amount: number | null
  description: string | null
  transaction_id: string | null
}

export type RecurrenceFrequency = 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly' | 'custom'
export type ScheduleStatus = 'planned' | 'done' | 'skipped'

export interface RecurringRuleRow {
  id: string
  account_id: string
  to_account_id: string | null
  category_id: string | null
  type: TransactionType
  amount: number
  description: string
  notes: string | null
  frequency: RecurrenceFrequency
  custom_days: number | null
  start_date: string
  end_date: string | null
  is_active: boolean
  materialized_through: string
}

export interface ScheduledRow {
  id: string
  rule_id: string | null
  account_id: string
  to_account_id: string | null
  category_id: string | null
  type: TransactionType
  amount: number
  description: string
  notes: string | null
  scheduled_on: string
  original_on: string
  status: ScheduleStatus
  is_override: boolean
  completed_on: string | null
  transaction_id: string | null
  transfer_id: string | null
}

export interface BudgetRow {
  id: string
  category_id: string
  amount: number
  alert_thresholds: number[]
  is_active: boolean
}

export interface GoalRow {
  id: string
  name: string
  target_amount: number
  deadline: string | null
  account_id: string | null
  icon: string
  color: string
  is_archived: boolean
  saved: number
}

export interface GoalContributionRow {
  id: string
  goal_id: string
  amount: number
  occurred_on: string
  note: string | null
}

export interface ForecastRow {
  horizon: number
  projected: number
  planned_income: number
  planned_expense: number
  planned_count: number
}

// ---------------------------------------------------------------------------
// Fase 6 · Patrimonio avanzado
// ---------------------------------------------------------------------------
export type DebtKind = 'personal_loan' | 'mortgage' | 'private' | 'financing' | 'card' | 'other'
export type InstrumentKind = 'stock' | 'crypto' | 'fund'
export type QuoteProviderId = 'manual' | 'twelvedata' | 'coingecko'
export type DebtFrequencyDb = 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly'

export interface DebtRow {
  id: string
  account_id: string
  creditor: string
  kind: DebtKind
  initial_principal: number | string
  interest_rate: number | string | null
  payment_amount: number | string | null
  frequency: DebtFrequencyDb
  start_date: string | null
  due_date: string | null
  next_due_on: string | null
  payment_account_id: string | null
  notes: string | null
  is_archived: boolean
}

export interface DebtPaymentRow {
  id: string
  debt_id: string
  paid_on: string
  principal: number | string
  interest: number | string
  kind: 'regular' | 'extra'
  from_account_id: string | null
  notes: string | null
  created_at: string
}

export interface InstrumentRow {
  id: string
  kind: InstrumentKind
  name: string
  symbol: string
  isin: string | null
  currency: string
  provider: QuoteProviderId
  external_id: string | null
  is_archived: boolean
}

export interface TradeRow {
  id: string
  instrument_id: string
  side: 'buy' | 'sell'
  quantity: number | string
  unit_price: number | string
  fee: number | string
  fx_to_eur: number | string
  traded_on: string
  account_id: string | null
  notes: string | null
  created_at: string
}

export interface PriceRow {
  id: string
  instrument_id: string
  price: number | string
  as_of: string
  source: 'manual' | 'twelvedata' | 'coingecko' | 'trade'
}

export interface ValuationRow {
  instrument_id: string
  quantity: number | string
  price: number | string | null
  price_as_of: string | null
  price_source: string | null
  currency: string
  fx: number | string | null
  value_eur: number | string | null
}
