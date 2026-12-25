import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { decimalToCents } from '@/lib/money'
import type { NetWorthPoint, NetWorthRow } from '@/lib/net-worth'
import { buildClose, type Highlight } from '@/lib/reports/close'
import { parseISO, previousPeriod, resolvePeriod, type Period } from '@/lib/reports/period'
import { buildReport, type Report, type ReportTx } from '@/lib/reports/report'
import { loadReference } from '@/features/transactions/queries'

interface RawTx { type: 'income' | 'expense' | 'transfer'; amount: number | string; category_id: string | null; account_id: string }

/** Ingresos/gastos REALIZADOS de las cuentas que cuentan en el patrimonio (mismo criterio que el panel de Inicio). */
export async function loadPeriodTxs(p: Period): Promise<ReportTx[]> {
  const supabase = await createSupabaseServerClient()
  const { accountsAll } = await loadReference()
  const allowed = new Set(accountsAll.filter((a) => a.include_in_net_worth && a.is_debt !== true).map((a) => a.id))
  const rows = await fetchAll<RawTx>((from, to) =>
    supabase.from('transactions').select('type, amount, category_id, account_id')
      .eq('status', 'posted').in('type', ['income', 'expense'])
      .gte('occurred_on', p.from).lte('occurred_on', p.to)
      .order('occurred_on').order('id').range(from, to),
  )
  return rows.filter((r) => allowed.has(r.account_id)).map((r) => ({ type: r.type, amountCents: decimalToCents(r.amount), categoryId: r.category_id }))
}

export async function loadReport(period: Period): Promise<Report> {
  const prev = previousPeriod(period)
  const [txs, prevTxs, { categories }] = await Promise.all([loadPeriodTxs(period), loadPeriodTxs(prev), loadReference()])
  return buildReport(period, prev, txs, prevTxs, categories)
}

const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`
function monthsBetween(fromMonth: string, toMonth: string): number {
  const a = parseISO(fromMonth)
  const b = parseISO(toMonth)
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth())
}

/** Serie mensual de patrimonio (activos, inversiones, deudas) hasta el mes del final del periodo. */
export async function loadNetWorthUpTo(periodTo: string, today: string, window = 12): Promise<NetWorthPoint[] | null> {
  const supabase = await createSupabaseServerClient()
  const back = Math.max(0, monthsBetween(monthStart(periodTo), monthStart(today)))
  const months = Math.min(36, back + window)
  const { data, error } = await supabase.rpc('net_worth_history', { p_today: today, p_months: months })
  if (error) return null
  const cutoff = monthStart(periodTo)
  const pts = ((data ?? []) as NetWorthRow[])
    .filter((r) => monthStart(String(r.month_start)) <= cutoff)
    .map((r): NetWorthPoint => {
      const assets = decimalToCents(r.assets)
      const liab = decimalToCents(r.liabilities)
      return { month: monthStart(String(r.month_start)), isCurrent: r.is_current, accounts: Number(r.accounts), assetsCents: assets, liabilitiesCents: liab, investmentsCents: decimalToCents(r.investments ?? 0), netCents: assets - liab }
    })
    .filter((p) => p.accounts > 0)
  return pts.slice(-window)
}

export interface CloseData {
  month: string
  isCurrent: boolean
  report: Report
  highlights: Highlight[]
}

export async function loadClose(monthISO: string, today: string): Promise<CloseData> {
  const period = resolvePeriod('month', monthISO)
  const prevLabel = new Intl.DateTimeFormat('es-ES', { month: 'long', timeZone: 'UTC' }).format(parseISO(previousPeriod(period).from))
  const supabase = await createSupabaseServerClient()
  const [report, nw, contrib, goals] = await Promise.all([
    loadReport(period),
    loadNetWorthUpTo(period.to, today, 3),
    supabase.from('goal_contributions').select('goal_id, amount').gte('occurred_on', period.from).lte('occurred_on', period.to),
    supabase.from('savings_goals').select('id, name').eq('is_archived', false),
  ])
  const isCurrent = today >= period.from && today <= period.to
  const mk = period.from
  const prevMk = previousPeriod(period).from
  const end = nw?.find((p) => p.month === mk)?.netCents ?? null
  const start = nw?.find((p) => p.month === prevMk)?.netCents ?? null
  const byGoal = new Map<string, number>()
  for (const c of (contrib.data ?? []) as { goal_id: string; amount: number | string }[]) byGoal.set(c.goal_id, (byGoal.get(c.goal_id) ?? 0) + decimalToCents(c.amount))
  const goalRows = ((goals.data ?? []) as { id: string; name: string }[]).map((g) => ({ name: g.name, contributedCents: byGoal.get(g.id) ?? 0 }))
  return { month: period.from, isCurrent, report, highlights: buildClose({ report, prevLabel, netWorth: { startCents: start, endCents: end }, goals: goalRows }) }
}
