import { addDaysISO, isValidISODate } from './dates'

export const PAGE_SIZE = 40
export const MAX_PAGE = 5000

export type ActivityType = 'income' | 'expense' | 'transfer'
export type ActivityStatus = 'posted' | 'pending'

export interface ActivityFilters {
  q: string
  type: ActivityType | null
  account: string | null
  category: string | null
  status: ActivityStatus | null
  from: string | null
  to: string | null
  page: number
}

export const EMPTY_FILTERS: ActivityFilters = {
  q: '',
  type: null,
  account: null,
  category: null,
  status: null,
  from: null,
  to: null,
  page: 1,
}

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function first(params: RawParams, key: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(key) ?? undefined
  const v = params[key]
  return Array.isArray(v) ? v[0] : v
}

/**
 * Lee los filtros de la URL. NUNCA se fía de ella: todo valor desconocido o mal formado se ignora
 * (la URL la puede escribir cualquiera), así que el resultado es siempre seguro para pasar a la BD.
 */
export function parseFilters(params: RawParams): ActivityFilters {
  const q = (first(params, 'q') ?? '').trim().slice(0, 100)
  const typeRaw = first(params, 'type')
  const statusRaw = first(params, 'status')
  const uuid = (key: string) => {
    const v = first(params, key)
    return v && UUID_RE.test(v) ? v.toLowerCase() : null
  }
  const date = (key: string) => {
    const v = first(params, key)
    return v && isValidISODate(v) ? v : null
  }
  let from = date('from')
  let to = date('to')
  if (from && to && from > to) [from, to] = [to, from]

  const pageNum = Number.parseInt(first(params, 'page') ?? '1', 10)
  const page = Number.isFinite(pageNum) ? Math.min(Math.max(pageNum, 1), MAX_PAGE) : 1

  return {
    q,
    type: typeRaw === 'income' || typeRaw === 'expense' || typeRaw === 'transfer' ? typeRaw : null,
    account: uuid('account'),
    category: uuid('category'),
    status: statusRaw === 'posted' || statusRaw === 'pending' ? statusRaw : null,
    from,
    to,
    page,
  }
}

/** Query string canónica (omite lo vacío y la página 1). Sin «?» inicial. */
export function filtersToQuery(f: Partial<ActivityFilters>): string {
  const sp = new URLSearchParams()
  if (f.q?.trim()) sp.set('q', f.q.trim())
  if (f.type) sp.set('type', f.type)
  if (f.account) sp.set('account', f.account)
  if (f.category) sp.set('category', f.category)
  if (f.status) sp.set('status', f.status)
  if (f.from) sp.set('from', f.from)
  if (f.to) sp.set('to', f.to)
  if (f.page && f.page > 1) sp.set('page', String(f.page))
  return sp.toString()
}

export function activityHref(f: Partial<ActivityFilters>): string {
  const qs = filtersToQuery(f)
  return qs ? `/activity?${qs}` : '/activity'
}

/** Número de filtros activos (sin contar la búsqueda ni la página). */
export function activeFilterCount(f: ActivityFilters): number {
  return [f.type, f.account, f.category, f.status].filter(Boolean).length + (f.from || f.to ? 1 : 0)
}

export function hasAnyFilter(f: ActivityFilters): boolean {
  return f.q !== '' || activeFilterCount(f) > 0
}

function lastDayOfMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate()
}

/** Rangos rápidos a partir de «hoy» (YYYY-MM-DD en la zona horaria del usuario). */
export function monthRange(today: string, offset: 0 | -1): { from: string; to: string } {
  let year = Number(today.slice(0, 4))
  let month = Number(today.slice(5, 7)) + offset
  if (month < 1) {
    month = 12
    year -= 1
  }
  const mm = String(month).padStart(2, '0')
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(lastDayOfMonth(year, month)).padStart(2, '0')}` }
}

export function last30Days(today: string): { from: string; to: string } {
  return { from: addDaysISO(today, -29), to: today }
}

export type RangePreset = 'month' | 'lastmonth' | 'last30' | 'all'

export function presetRange(preset: RangePreset, today: string): { from: string | null; to: string | null } {
  if (preset === 'all') return { from: null, to: null }
  if (preset === 'month') return monthRange(today, 0)
  if (preset === 'lastmonth') return monthRange(today, -1)
  return last30Days(today)
}

export function activePreset(f: ActivityFilters, today: string): RangePreset | null {
  for (const p of ['month', 'lastmonth', 'last30'] as const) {
    const r = presetRange(p, today)
    if (f.from === r.from && f.to === r.to) return p
  }
  return !f.from && !f.to ? 'all' : null
}
