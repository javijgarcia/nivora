import { describe, expect, it } from 'vitest'
import { addDaysISO, formatDayLabel, greeting, isValidISODate, todayISO } from '@/lib/dates'
import { safeNextPath } from '@/lib/utils'

describe('fechas', () => {
  it('todayISO respeta la zona horaria (cambio de día)', () => {
    // 23:30 UTC del 10 dic = 00:30 del 11 dic en Madrid (UTC+1)
    const instant = new Date('2026-12-10T23:30:00Z')
    expect(todayISO('Europe/Madrid', instant)).toBe('2026-12-11')
    expect(todayISO('UTC', instant)).toBe('2026-12-10')
    expect(todayISO('America/Mexico_City', instant)).toBe('2026-12-10')
  })
  it('isValidISODate', () => {
    expect(isValidISODate('2026-02-28')).toBe(true)
    expect(isValidISODate('2028-02-29')).toBe(true)
    expect(isValidISODate('2026-02-29')).toBe(false)
    expect(isValidISODate('2026-13-01')).toBe(false)
    expect(isValidISODate('26-01-01')).toBe(false)
    expect(isValidISODate('')).toBe(false)
  })
  it('addDaysISO cruza meses y años', () => {
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysISO('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('formatDayLabel', () => {
    expect(formatDayLabel('2026-12-10', '2026-12-10')).toBe('Hoy')
    expect(formatDayLabel('2026-12-09', '2026-12-10')).toBe('Ayer')
    expect(formatDayLabel('2026-11-05', '2026-12-10')).toMatch(/5 nov/)
    expect(formatDayLabel('2025-11-05', '2026-12-10')).toMatch(/2025/)
  })
  it('saludo según la hora local', () => {
    expect(greeting(new Date('2026-12-10T07:00:00Z'), 'Europe/Madrid')).toBe('Buenos días')
    expect(greeting(new Date('2026-12-10T15:00:00Z'), 'Europe/Madrid')).toBe('Buenas tardes')
    expect(greeting(new Date('2026-12-10T23:00:00Z'), 'Europe/Madrid')).toBe('Buenas noches')
  })
})

describe('safeNextPath (anti open-redirect)', () => {
  it('acepta rutas internas y rechaza externas', () => {
    expect(safeNextPath('/activity')).toBe('/activity')
    expect(safeNextPath('/activity?x=1')).toBe('/activity?x=1')
    expect(safeNextPath('//evil.com')).toBe('/')
    expect(safeNextPath('https://evil.com')).toBe('/')
    expect(safeNextPath('/\\evil.com')).toBe('/')
    expect(safeNextPath(null)).toBe('/')
    expect(safeNextPath('javascript:alert(1)')).toBe('/')
  })
})
