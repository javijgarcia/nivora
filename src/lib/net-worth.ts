import { decimalToCents } from '@/lib/money'

type Num = number | string

export interface NetWorthRow {
  month_start: string
  is_current: boolean
  accounts: Num
  assets: Num
  liabilities: Num
  /** Valor de las inversiones incluido en `assets` (Fase 6; ausente con la migración 0005). */
  investments?: Num
}

export interface NetWorthPoint {
  month: string // YYYY-MM-01
  isCurrent: boolean
  accounts: number
  assetsCents: number
  liabilitiesCents: number
  investmentsCents: number
  netCents: number
}

export interface NetWorthSummary {
  assetsCents: number
  liabilitiesCents: number
  investmentsCents: number
  netCents: number
  accountCount: number
  /** Serie para la gráfica: sin los meses anteriores a la primera cuenta. */
  series: NetWorthPoint[]
  /** Fin del mes anterior (null si entonces no había ninguna cuenta). */
  previous: NetWorthPoint | null
  changeCents: number | null
  /** Variación en % sobre el valor absoluto del mes anterior (null si era 0 o no hay mes anterior). */
  changePct: number | null
}

export function buildNetWorth(rows: NetWorthRow[]): NetWorthSummary {
  const points: NetWorthPoint[] = [...rows]
    .sort((a, b) => a.month_start.localeCompare(b.month_start))
    .map((r) => {
      const assetsCents = decimalToCents(r.assets)
      const liabilitiesCents = decimalToCents(r.liabilities)
      return {
        month: r.month_start,
        isCurrent: r.is_current,
        accounts: Number(r.accounts),
        assetsCents,
        liabilitiesCents,
        investmentsCents: decimalToCents(r.investments ?? 0),
        netCents: assetsCents - liabilitiesCents,
      }
    })
  const current = points.find((p) => p.isCurrent) ?? points[points.length - 1]
  const firstWithAccounts = points.findIndex((p) => p.accounts > 0)
  const series = firstWithAccounts < 0 ? [] : points.slice(firstWithAccounts)
  const idx = current ? points.indexOf(current) : -1
  const prev = idx > 0 ? points[idx - 1]! : null
  const previous = prev && prev.accounts > 0 ? prev : null
  const changeCents = current && previous ? current.netCents - previous.netCents : null
  const changePct = changeCents !== null && previous && previous.netCents !== 0 ? (changeCents / Math.abs(previous.netCents)) * 100 : null
  return {
    assetsCents: current?.assetsCents ?? 0,
    liabilitiesCents: current?.liabilitiesCents ?? 0,
    investmentsCents: current?.investmentsCents ?? 0,
    netCents: current?.netCents ?? 0,
    accountCount: current?.accounts ?? 0,
    series,
    previous,
    changeCents,
    changePct,
  }
}

export interface MonthlyRow {
  month_start: string
  income: Num
  expense: Num
}
export interface MonthPoint {
  month: string
  incomeCents: number
  expenseCents: number
  balanceCents: number
  /** (ingresos − gastos) / ingresos; null si no hay ingresos. Puede ser negativa. */
  savingsRate: number | null
}

export function buildMonthly(rows: MonthlyRow[]): MonthPoint[] {
  return [...rows]
    .sort((a, b) => a.month_start.localeCompare(b.month_start))
    .map((r) => {
      const incomeCents = decimalToCents(r.income)
      const expenseCents = decimalToCents(r.expense)
      const balanceCents = incomeCents - expenseCents
      return { month: r.month_start, incomeCents, expenseCents, balanceCents, savingsRate: incomeCents > 0 ? balanceCents / incomeCents : null }
    })
}

/** 'dic' o 'diciembre de 2026' a partir de 'YYYY-MM-01' (sin depender de la zona horaria del equipo). */
export function monthLabel(iso: string, style: 'short' | 'long' = 'short', locale = 'es-ES'): string {
  const [y, m] = iso.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1, 1))
  const text = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: style === 'short' ? 'short' : 'long', ...(style === 'long' ? { year: 'numeric' } : {}) }).format(d)
  return text.replace('.', '')
}

export function formatPercent(value: number, digits = 1, locale = 'es-ES'): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value) + ' %'
}
