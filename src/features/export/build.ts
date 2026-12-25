import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { BACKUP_TABLES, serializeBackup, type BackupTables } from '@/lib/backup/format'
import { date, money, type Table } from '@/lib/export/csv'
import { decimalToCents } from '@/lib/money'
import { monthLabel } from '@/lib/net-worth'
import { customPeriod, type Period } from '@/lib/reports/period'
import { APP_VERSION } from '@/lib/version'
import { DEBT_KIND_LABEL, FREQ_LABEL, KIND_LABEL } from '@/features/wealth/labels'
import { loadDebts, loadInvestments } from '@/features/wealth/queries'
import { loadAccountsWithBalances, loadReference } from '@/features/transactions/queries'
import { loadNetWorthUpTo, loadReport } from '@/features/reports/queries'
import type { TradeRow, DebtPaymentRow, TransactionRow } from '@/types/db'

export interface TxFilter { from?: string; to?: string; accountIds?: string[] }

const TYPE_LABEL = { income: 'Ingreso', expense: 'Gasto', transfer: 'Traspaso' } as const
const STATUS_LABEL = { posted: 'Realizado', pending: 'Pendiente' } as const

export async function buildTransactions(f: TxFilter): Promise<Table[]> {
  const supabase = await createSupabaseServerClient()
  const { accountsAll, categories } = await loadReference()
  const acc = new Map(accountsAll.map((a) => [a.id, a]))
  const cat = new Map(categories.map((c) => [c.id, c]))
  const catName = (id: string | null) => {
    if (!id) return ''
    const c = cat.get(id)
    if (!c) return ''
    return c.parent_id && cat.get(c.parent_id) ? `${cat.get(c.parent_id)!.name} › ${c.name}` : c.name
  }
  const rows = await fetchAll<TransactionRow & { transfer_direction: 'in' | 'out' | null; created_at: string }>((from, to) => {
    let q = supabase.from('transactions').select('*')
    if (f.from) q = q.gte('occurred_on', f.from)
    if (f.to) q = q.lte('occurred_on', f.to)
    if (f.accountIds?.length) q = q.in('account_id', f.accountIds)
    return q.order('occurred_on').order('created_at').order('id').range(from, to)
  })
  return [{
    name: 'Movimientos',
    headers: ['Fecha', 'Tipo', 'Estado', 'Cuenta', 'Categoría', 'Importe', 'Divisa', 'Descripción', 'Notas'],
    rows: rows.map((t) => {
      const cents = decimalToCents(t.amount)
      const signed = t.type === 'income' ? cents : t.type === 'expense' ? -cents : t.transfer_direction === 'in' ? cents : -cents
      const a = acc.get(t.account_id)
      return [date(t.occurred_on), TYPE_LABEL[t.type], STATUS_LABEL[t.status], a?.name ?? '', catName(t.category_id), money(signed), a?.currency ?? 'EUR', t.description, t.notes ?? '']
    }),
  }]
}

export async function buildAccounts(): Promise<Table[]> {
  const accounts = await loadAccountsWithBalances()
  return [{
    name: 'Cuentas',
    headers: ['Nombre', 'Tipo', 'Entidad', 'Divisa', 'Saldo inicial', 'Fecha saldo inicial', 'Saldo actual', 'Archivada', 'Incluida en patrimonio'],
    rows: accounts.map((a) => [a.name, a.type, a.institution ?? '', a.currency, money(decimalToCents(a.initial_balance)), date(a.initial_balance_date), money(a.balanceCents), a.is_archived, a.include_in_net_worth]),
  }]
}

export async function buildInvestments(): Promise<Table[] | null> {
  const [ov, supabase] = [await loadInvestments(), await createSupabaseServerClient()]
  if (!ov) return null
  const byId = new Map(ov.positions.map((p) => [p.instrument.id, p.instrument]))
  const trades = await fetchAll<TradeRow>((from, to) => supabase.from('investment_trades').select('*').order('traded_on').order('created_at').order('id').range(from, to))
  return [
    {
      name: 'Posiciones',
      headers: ['Activo', 'Tipo', 'Símbolo', 'ISIN', 'Divisa', 'Unidades', 'Coste (EUR)', 'Precio', 'Fecha del precio', 'Origen del precio', 'Valor (EUR)', 'Ganancia latente (EUR)', 'Ganancia realizada (EUR)', 'Comisiones (EUR)'],
      rows: ov.positions.map((p) => [
        p.instrument.name, KIND_LABEL[p.instrument.kind], p.instrument.symbol, p.instrument.isin ?? '', p.instrument.currency, p.position.quantity,
        money(p.position.costBasisCents), p.price, date(p.priceAsOf?.slice(0, 10)), p.priceSource ?? '',
        p.metrics.valueCents === null ? null : money(p.metrics.valueCents), p.metrics.unrealizedCents === null ? null : money(p.metrics.unrealizedCents),
        money(p.position.realizedCents), money(p.position.feesCents),
      ]),
    },
    {
      name: 'Operaciones',
      headers: ['Fecha', 'Activo', 'Operación', 'Unidades', 'Precio unitario', 'Comisión', 'Cambio a EUR', 'Notas'],
      rows: trades.map((t) => [date(t.traded_on), byId.get(t.instrument_id)?.name ?? '', t.side === 'buy' ? 'Compra' : 'Venta', String(t.quantity), Number(t.unit_price), Number(t.fee), Number(t.fx_to_eur), t.notes ?? '']),
    },
  ]
}

export async function buildDebts(): Promise<Table[] | null> {
  const debts = await loadDebts()
  if (!debts) return null
  const supabase = await createSupabaseServerClient()
  const pays = await fetchAll<DebtPaymentRow>((from, to) => supabase.from('debt_payments').select('*').order('paid_on').order('created_at').order('id').range(from, to))
  const name = new Map(debts.map((d) => [d.debt.id, d.debt.creditor]))
  return [
    {
      name: 'Deudas',
      headers: ['Acreedor', 'Tipo', 'Capital inicial', 'Pendiente', 'Pagado (capital)', 'Pagado (intereses)', 'TIN (%)', 'Cuota', 'Frecuencia', 'Próxima cuota', 'Vencimiento', 'Archivada'],
      rows: debts.map((d) => [d.debt.creditor, DEBT_KIND_LABEL[d.debt.kind], money(decimalToCents(d.debt.initial_principal)), money(d.outstandingCents), money(d.paidPrincipalCents), money(d.paidInterestCents), d.ratePct, d.paymentCents === null ? null : money(d.paymentCents), FREQ_LABEL[d.debt.frequency], date(d.debt.next_due_on), date(d.debt.due_date), d.debt.is_archived]),
    },
    {
      name: 'Pagos',
      headers: ['Fecha', 'Deuda', 'Tipo', 'Capital', 'Intereses', 'Notas'],
      rows: pays.map((p) => [date(p.paid_on), name.get(p.debt_id) ?? '', p.kind === 'extra' ? 'Extraordinario' : 'Regular', money(decimalToCents(p.principal)), money(decimalToCents(p.interest)), p.notes ?? '']),
    },
  ]
}

export async function buildReportTables(period: Period, today: string): Promise<Table[]> {
  const r = await loadReport(period)
  const series = await loadNetWorthUpTo(period.to, today)
  const t = r.totals
  const p = r.prevTotals
  const pctCell = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10)
  const flat: Table = {
    name: 'Informe',
    headers: ['Sección', 'Concepto', 'Importe', `Periodo anterior (${r.previous.label})`, 'Variación (€)', 'Variación (%)'],
    rows: [
      ['Resumen', 'Ingresos', money(t.incomeCents), money(p.incomeCents), money(r.incomeDelta.deltaCents), pctCell(r.incomeDelta.deltaPct)],
      ['Resumen', 'Gastos', money(t.expenseCents), money(p.expenseCents), money(r.expenseDelta.deltaCents), pctCell(r.expenseDelta.deltaPct)],
      ['Resumen', 'Balance', money(t.balanceCents), money(p.balanceCents), money(r.balanceDelta.deltaCents), pctCell(r.balanceDelta.deltaPct)],
      ['Resumen', 'Tasa de ahorro (%)', t.savingsRatePct === null ? null : Math.round(t.savingsRatePct * 10) / 10, p.savingsRatePct === null ? null : Math.round(p.savingsRatePct * 10) / 10, null, null],
      ['Resumen', `Gasto medio diario (${r.days} días)`, money(r.avgDailyExpenseCents), null, null, null],
      ...r.expenseByCategory.filter((c) => c.cents > 0 || c.prevCents > 0).map((c) => ['Gastos por categoría', c.name, money(c.cents), money(c.prevCents), money(c.deltaCents), pctCell(c.deltaPct)]),
      ...r.incomeByCategory.filter((c) => c.cents > 0 || c.prevCents > 0).map((c) => ['Ingresos por categoría', c.name, money(c.cents), money(c.prevCents), money(c.deltaCents), pctCell(c.deltaPct)]),
    ],
  }
  const tables = [flat]
  if (series && series.length) {
    tables.push({
      name: 'Patrimonio',
      headers: ['Mes', 'Activos', 'Inversiones', 'Deudas', 'Patrimonio'],
      rows: series.map((s) => [monthLabel(s.month, 'long') + (s.isCurrent ? ' (hoy)' : ''), money(s.assetsCents), money(s.investmentsCents), money(s.liabilitiesCents), money(s.netCents)]),
    })
  }
  return tables
}

export const reportPeriod = (from: string, to: string) => customPeriod(from, to)

/** Copia de seguridad: todas las tablas del usuario (RLS) leídas por páginas, sin truncar. */
export async function buildBackupJson(now: Date): Promise<string> {
  const supabase = await createSupabaseServerClient()
  const tables = {} as BackupTables
  for (const t of BACKUP_TABLES) {
    tables[t] = await fetchAll<Record<string, unknown>>((from, to) => supabase.from(t).select('*').order('id').range(from, to))
  }
  return serializeBackup(tables, { exportedAt: now.toISOString(), appVersion: APP_VERSION })
}
