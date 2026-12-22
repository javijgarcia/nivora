import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decimalToCents } from '@/lib/money'
import { addDaysISO } from '@/lib/dates'
import type { DayEntry } from '@/lib/planning/calendar'
import type { BudgetRow, ForecastRow, GoalContributionRow, GoalRow, RecurringRuleRow, ScheduledRow } from '@/types/db'

/**
 * Genera las ocurrencias previstas que falten (idempotente). Se llama al abrir las pantallas de planificación;
 * la generación NO depende de esto si se programa la tarea de la BD (ver docs/SETUP.md).
 * Si la migración 0005 no está aplicada, devuelve false y las pantallas lo avisan.
 */
export const ensureMaterialized = cache(async (today: string): Promise<boolean> => {
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('materialize_recurring', { p_today: today })
  return !error
})

function fail(what: string): never {
  throw new Error(`No se pudo cargar ${what}`)
}

export async function loadCalendarEntries(from: string, to: string, today: string): Promise<DayEntry[]> {
  const supabase = await createSupabaseServerClient()
  const [real, planned] = await Promise.all([
    supabase
      .from('transactions')
      .select('id,type,status,amount,description,occurred_on,account_id,category_id,transfer_direction')
      .gte('occurred_on', from)
      .lte('occurred_on', to)
      .order('occurred_on')
      .limit(2000),
    supabase
      .from('scheduled_transactions')
      .select('*')
      .eq('status', 'planned')
      .gte('scheduled_on', from)
      .lte('scheduled_on', to)
      .order('scheduled_on')
      .limit(2000),
  ])
  if (real.error) fail('los movimientos del calendario')
  if (planned.error) fail('los movimientos previstos')

  const out: DayEntry[] = []
  for (const t of (real.data ?? []) as {
    id: string; type: 'income' | 'expense' | 'transfer'; status: string; amount: number | string; description: string
    occurred_on: string; account_id: string; category_id: string | null; transfer_direction: 'in' | 'out' | null
  }[]) {
    if (t.type === 'transfer' && t.transfer_direction === 'in') continue // un traspaso = una entrada (la pata de salida)
    out.push({
      key: `r-${t.id}`, kind: 'real', type: t.type, cents: decimalToCents(t.amount), description: t.description,
      date: t.occurred_on, accountId: t.account_id, toAccountId: null, categoryId: t.category_id, pending: t.status === 'pending', transactionId: t.id,
    })
  }
  for (const s of (planned.data ?? []) as ScheduledRow[]) out.push(plannedEntry(s, today))
  return out
}

export function plannedEntry(s: ScheduledRow, today: string): DayEntry {
  return {
    key: `p-${s.id}`, kind: 'planned', type: s.type, cents: decimalToCents(s.amount), description: s.description,
    date: s.scheduled_on, accountId: s.account_id, toAccountId: s.to_account_id, categoryId: s.category_id,
    scheduledId: s.id, overdue: s.scheduled_on < today, fromRule: s.rule_id !== null,
  }
}

/** Previstos sin confirmar cuya fecha ya pasó. */
export async function loadOverdue(today: string): Promise<DayEntry[]> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('scheduled_transactions')
    .select('*')
    .eq('status', 'planned')
    .lt('scheduled_on', today)
    .order('scheduled_on')
    .limit(200)
  if (error) fail('los vencidos')
  return ((data ?? []) as ScheduledRow[]).map((s) => plannedEntry(s, today))
}

export async function loadUpcoming(today: string, days = 14, limit = 5): Promise<DayEntry[]> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('scheduled_transactions')
    .select('*')
    .eq('status', 'planned')
    .gte('scheduled_on', today)
    .lte('scheduled_on', addDaysISO(today, days))
    .order('scheduled_on')
    .limit(limit)
  if (error) fail('los próximos movimientos')
  return ((data ?? []) as ScheduledRow[]).map((s) => plannedEntry(s, today))
}

export async function loadForecast(today: string): Promise<ForecastRow[] | null> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc('balance_forecast', { p_today: today })
  if (error) return null
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    horizon: Number(r.horizon),
    projected: decimalToCents(r.projected as number | string),
    planned_income: decimalToCents(r.planned_income as number | string),
    planned_expense: decimalToCents(r.planned_expense as number | string),
    planned_count: Number(r.planned_count),
  }))
}

export const loadRules = cache(async (): Promise<RecurringRuleRow[]> => {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('recurring_rules').select('*').order('is_active', { ascending: false }).order('description')
  if (error) fail('las recurrencias')
  return (data ?? []) as RecurringRuleRow[]
})

export async function loadRule(id: string) {
  const supabase = await createSupabaseServerClient()
  const [rule, next, history] = await Promise.all([
    supabase.from('recurring_rules').select('*').eq('id', id).maybeSingle(),
    supabase.from('scheduled_transactions').select('*').eq('rule_id', id).eq('status', 'planned').order('scheduled_on').limit(6),
    supabase.from('scheduled_transactions').select('*').eq('rule_id', id).neq('status', 'planned').order('scheduled_on', { ascending: false }).limit(8),
  ])
  if (rule.error) fail('la recurrencia')
  if (!rule.data) return null
  return { rule: rule.data as RecurringRuleRow, next: (next.data ?? []) as ScheduledRow[], history: (history.data ?? []) as ScheduledRow[] }
}

export async function loadScheduled(id: string): Promise<ScheduledRow | null> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('scheduled_transactions').select('*').eq('id', id).maybeSingle()
  if (error) fail('el movimiento previsto')
  return (data as ScheduledRow | null) ?? null
}

export interface BudgetView extends BudgetRow {
  spentCents: number
  amountCents: number
}

export async function loadBudgets(monthISO: string): Promise<{ budgets: BudgetView[]; ok: boolean }> {
  const supabase = await createSupabaseServerClient()
  const [rows, status] = await Promise.all([
    supabase.from('budgets').select('*').order('created_at'),
    supabase.rpc('budget_status', { p_month: monthISO }),
  ])
  if (rows.error) return { budgets: [], ok: false }
  const spent = new Map<string, number>()
  for (const r of (status.data ?? []) as { budget_id: string; spent: number | string }[]) spent.set(r.budget_id, decimalToCents(r.spent))
  const budgets = ((rows.data ?? []) as BudgetRow[]).map((b) => ({ ...b, amountCents: decimalToCents(b.amount), spentCents: spent.get(b.id) ?? 0 }))
  return { budgets, ok: !status.error }
}

export async function loadGoals(): Promise<GoalRow[] | null> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('savings_goal_progress').select('*').order('created_at')
  if (error) return null
  return (data ?? []) as GoalRow[]
}

export async function loadGoal(id: string) {
  const supabase = await createSupabaseServerClient()
  const [goal, contributions] = await Promise.all([
    supabase.from('savings_goal_progress').select('*').eq('id', id).maybeSingle(),
    supabase.from('goal_contributions').select('*').eq('goal_id', id).order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(500),
  ])
  if (goal.error) fail('el objetivo')
  if (!goal.data) return null
  return { goal: goal.data as GoalRow, contributions: (contributions.data ?? []) as GoalContributionRow[] }
}

export interface PlanningDashboard {
  ok: boolean
  overdue: DayEntry[]
  upcoming: DayEntry[]
  alerts: BudgetView[]
  goals: GoalRow[]
}

/** Datos del panel (recordatorios). Nunca lanza: si falta la migración, `ok` es false y el panel sigue funcionando. */
export async function loadPlanningDashboard(today: string, want: { upcoming: boolean; goals: boolean }): Promise<PlanningDashboard> {
  const empty: PlanningDashboard = { ok: false, overdue: [], upcoming: [], alerts: [], goals: [] }
  try {
    if (want.upcoming) {
      if (!(await ensureMaterialized(today))) return empty
      const [overdue, upcoming, b] = await Promise.all([
        loadOverdue(today),
        loadUpcoming(today, 14, 5),
        loadBudgets(`${today.slice(0, 7)}-01`),
      ])
      const alerts = b.budgets
        .filter((x) => x.amountCents > 0 && (x.spentCents * 100) / x.amountCents >= Math.min(...x.alert_thresholds))
        .sort((a, c) => c.spentCents / c.amountCents - a.spentCents / a.amountCents)
      const goals = want.goals ? ((await loadGoals()) ?? []) : []
      return { ok: b.ok, overdue, upcoming, alerts, goals }
    }
    const goals = want.goals ? await loadGoals() : []
    return { ...empty, ok: goals !== null, goals: goals ?? [] }
  } catch {
    return empty
  }
}
