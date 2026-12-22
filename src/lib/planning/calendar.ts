import { addDaysISO } from '@/lib/dates'

/** Utilidades de calendario sobre fechas ISO (AAAA-MM-DD) en UTC: sin sorpresas de zona horaria. */

const MS = 86_400_000
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const toISO = (d: Date) => d.toISOString().slice(0, 10)

/** Lunes = 0 … domingo = 6 */
export function weekdayIndex(iso: string): number {
  return (toDate(iso).getUTCDay() + 6) % 7
}

export function startOfWeek(iso: string): string {
  return addDaysISO(iso, -weekdayIndex(iso))
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

/** Suma meses conservando el día cuando existe y recortando al fin de mes si no (31-ene + 1 = 28/29-feb). */
export function addMonthsISO(iso: string, months: number): string {
  const d = toDate(iso)
  const day = d.getUTCDate()
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(day, last))
  return toISO(first)
}

export function daysBetween(fromISO: string, toISOStr: string): number {
  return Math.round((toDate(toISOStr).getTime() - toDate(fromISO).getTime()) / MS)
}

/** Semanas (lunes→domingo) que cubren el mes de `anchor`; solo las necesarias (4–6). */
export function monthGrid(anchor: string): string[][] {
  const first = startOfMonth(anchor)
  const next = addMonthsISO(first, 1)
  const weeks: string[][] = []
  for (let w = startOfWeek(first); w < next; w = addDaysISO(w, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDaysISO(w, i)))
  }
  return weeks
}

export function weekDays(anchor: string): string[] {
  const s = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, i) => addDaysISO(s, i))
}

export type CalendarView = 'month' | 'week' | 'agenda'
export const VIEWS: CalendarView[] = ['month', 'week', 'agenda']

/** Rango visible [from, to] de cada vista (la agenda cubre 30 días desde la fecha). */
export function viewRange(view: CalendarView, anchor: string): { from: string; to: string } {
  if (view === 'month') {
    const g = monthGrid(anchor)
    return { from: g[0]![0]!, to: g.at(-1)![6]! }
  }
  if (view === 'week') {
    const w = weekDays(anchor)
    return { from: w[0]!, to: w[6]! }
  }
  return { from: anchor, to: addDaysISO(anchor, 29) }
}

/** Fecha anterior/siguiente según la vista. */
export function shiftAnchor(view: CalendarView, anchor: string, dir: 1 | -1): string {
  if (view === 'month') return addMonthsISO(startOfMonth(anchor), dir)
  if (view === 'week') return addDaysISO(anchor, 7 * dir)
  return addDaysISO(anchor, 30 * dir)
}

export interface DayEntry {
  key: string
  kind: 'real' | 'planned'
  type: 'income' | 'expense' | 'transfer'
  cents: number
  description: string
  date: string
  accountId: string
  toAccountId: string | null
  categoryId: string | null
  /** solo realizados */
  pending?: boolean
  /** solo previstos */
  scheduledId?: string
  overdue?: boolean
  fromRule?: boolean
  transactionId?: string
}

export function groupByDay(entries: DayEntry[]): Map<string, DayEntry[]> {
  const m = new Map<string, DayEntry[]>()
  for (const e of entries) {
    const list = m.get(e.date)
    if (list) list.push(e)
    else m.set(e.date, [e])
  }
  for (const list of m.values()) list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'planned' ? -1 : 1))
  return m
}

/** Marcas de un día para la cuadrícula: qué tipos hay y si son reales o previstos. */
export function dayMarks(list: DayEntry[] | undefined) {
  const marks: { type: DayEntry['type']; kind: DayEntry['kind'] }[] = []
  const seen = new Set<string>()
  for (const e of list ?? []) {
    const k = `${e.type}|${e.kind}`
    if (!seen.has(k)) {
      seen.add(k)
      marks.push({ type: e.type, kind: e.kind })
    }
  }
  return marks
}
