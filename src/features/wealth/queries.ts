import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decimalToCents } from '@/lib/money'
import { computePosition, positionMetrics, sumPositions, type Position, type PositionMetrics, type TradeInput } from '@/lib/investments/positions'
import { buildSchedule, type DebtFrequency, type Schedule } from '@/lib/debts/amortization'
import { isStale } from '@/lib/quotes/staleness'
import type { DebtPaymentRow, DebtRow, InstrumentRow, PriceRow, TradeRow, ValuationRow } from '@/types/db'

// ---------------------------------------------------------------------------
// Deudas
// ---------------------------------------------------------------------------
export interface DebtView {
  debt: DebtRow
  outstandingCents: number
  paidPrincipalCents: number
  paidInterestCents: number
  ratePct: number | null
  paymentCents: number | null
}

const num = (v: number | string | null): number | null => (v == null ? null : Number(v))

function toDebtView(d: DebtRow, balance: number | string | undefined, pays: DebtPaymentRow[]): DebtView {
  const outstanding = Math.max(0, -decimalToCents(balance ?? 0))
  return {
    debt: d,
    outstandingCents: outstanding,
    paidPrincipalCents: pays.reduce((s, p) => s + decimalToCents(p.principal), 0),
    paidInterestCents: pays.reduce((s, p) => s + decimalToCents(p.interest), 0),
    ratePct: num(d.interest_rate),
    paymentCents: d.payment_amount == null ? null : decimalToCents(d.payment_amount),
  }
}

/** null = la migración 0006 no está aplicada (la pantalla lo avisa). */
export const loadDebts = cache(async (): Promise<DebtView[] | null> => {
  const supabase = await createSupabaseServerClient()
  const [d, b, p] = await Promise.all([
    supabase.from('debts').select('*').order('is_archived').order('next_due_on', { nullsFirst: false }).order('created_at'),
    supabase.from('account_balances').select('account_id, balance'),
    supabase.from('debt_payments').select('*').limit(5000),
  ])
  if (d.error) return null
  const bal = new Map(((b.data ?? []) as { account_id: string; balance: number | string }[]).map((x) => [x.account_id, x.balance]))
  const pays = (p.data ?? []) as DebtPaymentRow[]
  return ((d.data ?? []) as DebtRow[]).map((row) => toDebtView(row, bal.get(row.account_id), pays.filter((x) => x.debt_id === row.id)))
})

export interface DebtDetail extends DebtView {
  payments: DebtPaymentRow[]
  schedule: Schedule
}

export async function loadDebtDetail(id: string): Promise<DebtDetail | null> {
  const supabase = await createSupabaseServerClient()
  const d = await supabase.from('debts').select('*').eq('id', id).maybeSingle()
  if (d.error || !d.data) return null
  const row = d.data as DebtRow
  const [b, p] = await Promise.all([
    supabase.from('account_balances').select('balance').eq('account_id', row.account_id).maybeSingle(),
    supabase.from('debt_payments').select('*').eq('debt_id', id).order('paid_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000),
  ])
  const payments = (p.data ?? []) as DebtPaymentRow[]
  const view = toDebtView(row, (b.data as { balance: number | string } | null)?.balance, payments)
  const schedule = buildSchedule(view.outstandingCents, view.ratePct, view.paymentCents, row.frequency as DebtFrequency)
  return { ...view, payments, schedule }
}

export function summarizeDebts(debts: DebtView[]) {
  const active = debts.filter((d) => !d.debt.is_archived)
  return {
    count: active.filter((d) => d.outstandingCents > 0).length,
    outstandingCents: active.reduce((s, d) => s + d.outstandingCents, 0),
  }
}

// ---------------------------------------------------------------------------
// Inversiones
// ---------------------------------------------------------------------------
export interface PositionView {
  instrument: InstrumentRow
  position: Position
  metrics: PositionMetrics
  price: number | null
  priceAsOf: string | null
  priceSource: string | null
  fx: number | null
  stale: boolean
}

export interface InvestmentsOverview {
  positions: PositionView[]
  totals: ReturnType<typeof sumPositions>
  byKind: { kind: InstrumentRow['kind']; valueCents: number }[]
  /** Fecha de la cotización más antigua entre las posiciones abiertas (para mostrar "actualizado el…"). */
  oldestPriceAsOf: string | null
  anyStale: boolean
}

export function tradeInputs(rows: TradeRow[]): TradeInput[] {
  return rows.map((t) => ({
    id: t.id, side: t.side, quantity: String(t.quantity), unitPrice: String(t.unit_price), fee: String(t.fee),
    fxToEur: String(t.fx_to_eur), tradedOn: t.traded_on, createdAt: t.created_at,
  }))
}

export function buildPositionView(i: InstrumentRow, trades: TradeRow[], val: ValuationRow | undefined, now: Date): PositionView {
  const position = computePosition(tradeInputs(trades))
  const open = position.quantityScaled > 0n
  const price = val?.price != null ? Number(val.price) : null
  const fx = val?.fx != null ? Number(val.fx) : null
  const metrics = positionMetrics(position, open ? price : null, open ? fx : null)
  return {
    instrument: i, position, metrics, price, fx,
    priceAsOf: val?.price_as_of ?? null,
    priceSource: val?.price_source ?? null,
    stale: open ? isStale(i.kind, val?.price_as_of ?? null, now) : false,
  }
}

/** null = migración 0006 sin aplicar. */
export const loadInvestments = cache(async (): Promise<InvestmentsOverview | null> => {
  const supabase = await createSupabaseServerClient()
  const [ins, tr, val] = await Promise.all([
    supabase.from('instruments').select('*').order('is_archived').order('name'),
    supabase.from('investment_trades').select('*').order('traded_on').limit(10000),
    supabase.rpc('instrument_valuation', { p_upto: null }),
  ])
  if (ins.error) return null
  const trades = (tr.data ?? []) as TradeRow[]
  const vals = new Map(((val.data ?? []) as ValuationRow[]).map((v) => [v.instrument_id, v]))
  const now = new Date()
  const positions = ((ins.data ?? []) as InstrumentRow[]).map((i) =>
    buildPositionView(i, trades.filter((t) => t.instrument_id === i.id), vals.get(i.id), now),
  )
  const totals = sumPositions(positions.map((p) => ({ position: p.position, metrics: p.metrics })))
  const kinds = new Map<InstrumentRow['kind'], number>()
  for (const p of positions) if (p.metrics.valueCents) kinds.set(p.instrument.kind, (kinds.get(p.instrument.kind) ?? 0) + p.metrics.valueCents)
  const open = positions.filter((p) => p.position.quantityScaled > 0n)
  const dates = open.map((p) => p.priceAsOf).filter((x): x is string => !!x).sort()
  return {
    positions,
    totals,
    byKind: [...kinds].map(([kind, valueCents]) => ({ kind, valueCents })),
    oldestPriceAsOf: dates[0] ?? null,
    anyStale: open.some((p) => p.stale || !p.priceAsOf),
  }
})

export interface InstrumentDetail {
  view: PositionView
  trades: TradeRow[]
  prices: PriceRow[]
}

export async function loadInstrumentDetail(id: string): Promise<InstrumentDetail | null> {
  const supabase = await createSupabaseServerClient()
  const ins = await supabase.from('instruments').select('*').eq('id', id).maybeSingle()
  if (ins.error || !ins.data) return null
  const [tr, pr, val] = await Promise.all([
    supabase.from('investment_trades').select('*').eq('instrument_id', id).order('traded_on', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
    supabase.from('investment_prices').select('*').eq('instrument_id', id).order('as_of', { ascending: false }).limit(60),
    supabase.rpc('instrument_valuation', { p_upto: null }),
  ])
  const trades = (tr.data ?? []) as TradeRow[]
  const v = ((val.data ?? []) as ValuationRow[]).find((x) => x.instrument_id === id)
  return { view: buildPositionView(ins.data as InstrumentRow, trades, v, new Date()), trades, prices: (pr.data ?? []) as PriceRow[] }
}

/** Último tipo de cambio guardado por divisa (EUR por 1 unidad), para sugerirlo al registrar operaciones. */
export async function loadLatestFx(): Promise<Record<string, { rate: number; asOf: string }>> {
  const supabase = await createSupabaseServerClient()
  const r = await supabase.from('fx_rates').select('currency, rate, as_of').order('as_of', { ascending: false }).limit(200)
  const out: Record<string, { rate: number; asOf: string }> = {}
  for (const x of (r.data ?? []) as { currency: string; rate: number | string; as_of: string }[]) {
    if (!out[x.currency]) out[x.currency] = { rate: Number(x.rate), asOf: x.as_of }
  }
  return out
}
