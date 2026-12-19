/** Fechas financieras = fecha civil 'YYYY-MM-DD' en la zona horaria del usuario (sin hora). */

export const DEFAULT_TIMEZONE = 'Europe/Madrid'

/** Hoy en 'YYYY-MM-DD' para la zona horaria dada. */
export function todayISO(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** Día anterior/posterior en ISO sin depender de la zona horaria del equipo. */
export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

/** "Hoy", "Ayer" o "10 dic" (con año si no es el actual). */
export function formatDayLabel(iso: string, today: string, locale = 'es-ES'): string {
  if (iso === today) return 'Hoy'
  if (iso === addDaysISO(today, -1)) return 'Ayer'
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const sameYear = iso.slice(0, 4) === today.slice(0, 4)
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

export function formatLongDate(now: Date, timeZone: string = DEFAULT_TIMEZONE, locale = 'es-ES'): string {
  const text = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone,
  }).format(now)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function greeting(now: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone }).format(now),
  )
  if (hour >= 6 && hour < 13) return 'Buenos días'
  if (hour >= 13 && hour < 21) return 'Buenas tardes'
  return 'Buenas noches'
}
