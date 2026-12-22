import { describe, expect, it } from 'vitest'
import { addMonthsISO, daysBetween, dayMarks, groupByDay, monthGrid, shiftAnchor, startOfWeek, viewRange, weekDays, weekdayIndex, type DayEntry } from '@/lib/planning/calendar'
import { budgetProgress } from '@/lib/planning/budget'
import { goalMetrics, monthsLeft, simulateMonthly, simulateMonths } from '@/lib/planning/goals'
import { frequencyText } from '@/lib/planning/labels'

describe('calendario', () => {
  it('semana de lunes a domingo', () => {
    expect(weekdayIndex('2026-12-21')).toBe(0) // lunes
    expect(weekdayIndex('2026-12-27')).toBe(6)
    expect(startOfWeek('2026-12-23')).toBe('2026-12-21')
    expect(weekDays('2026-12-27')[0]).toBe('2026-12-21')
  })
  it('addMonths recorta fin de mes y cruza años', () => {
    expect(addMonthsISO('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsISO('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonthsISO('2026-12-15', 1)).toBe('2027-01-15')
    expect(addMonthsISO('2026-01-15', -2)).toBe('2025-11-15')
    expect(addMonthsISO('2026-03-31', -1)).toBe('2026-02-28')
  })
  it('la cuadrícula mensual cubre el mes completo, lunes primero, 4–6 semanas', () => {
    const g = monthGrid('2026-12-10')
    expect(g[0]![0]).toBe('2026-11-30')
    expect(g.at(-1)![6]).toBe('2027-01-03')
    expect(g.every((w) => w.length === 7)).toBe(true)
    expect(monthGrid('2027-02-10')).toHaveLength(4) // feb-2027: empieza en lunes y tiene 28 días
    expect(monthGrid('2026-08-10')).toHaveLength(6)
    expect(g.flat()).toContain('2026-12-31')
  })
  it('rangos y navegación por vista', () => {
    expect(viewRange('week', '2026-12-23')).toEqual({ from: '2026-12-21', to: '2026-12-27' })
    expect(viewRange('agenda', '2026-12-23')).toEqual({ from: '2026-12-23', to: '2027-01-21' })
    expect(viewRange('month', '2026-12-23')).toEqual({ from: '2026-11-30', to: '2027-01-03' })
    expect(shiftAnchor('month', '2026-12-23', 1)).toBe('2027-01-01')
    expect(shiftAnchor('month', '2026-01-31', -1)).toBe('2025-12-01')
    expect(shiftAnchor('week', '2026-12-23', -1)).toBe('2026-12-16')
    expect(daysBetween('2026-12-21', '2027-01-04')).toBe(14)
  })
  it('agrupa por día poniendo lo previsto antes que lo real y resume marcas sin repetir', () => {
    const e = (kind: 'real' | 'planned', type: DayEntry['type'], date = '2026-12-21'): DayEntry => ({ key: `${kind}${type}${Math.random()}`, kind, type, cents: 1, description: '', date, accountId: 'a', toAccountId: null, categoryId: null })
    const m = groupByDay([e('real', 'expense'), e('planned', 'income'), e('real', 'expense'), e('real', 'income', '2026-12-22')])
    expect(m.get('2026-12-21')!.map((x) => x.kind)).toEqual(['planned', 'real', 'real'])
    expect(dayMarks(m.get('2026-12-21'))).toEqual([{ type: 'income', kind: 'planned' }, { type: 'expense', kind: 'real' }])
    expect(dayMarks(undefined)).toEqual([])
  })
})

describe('presupuestos', () => {
  it('bandas 50/80/100 y restante', () => {
    expect(budgetProgress(4999, 10000, [50, 80, 100])).toMatchObject({ tone: 'ok', remainingCents: 5001, alert: null })
    expect(budgetProgress(5000, 10000, [50, 80, 100])).toMatchObject({ tone: 'mid', alert: 50 })
    expect(budgetProgress(8000, 10000, [50, 80, 100])).toMatchObject({ tone: 'high', alert: 80, reached: [50, 80] })
    expect(budgetProgress(10000, 10000, [50, 80, 100])).toMatchObject({ tone: 'over', alert: 100, remainingCents: 0 })
    expect(budgetProgress(12500, 10000, [50, 80, 100])).toMatchObject({ tone: 'over', remainingCents: -2500, percent: 125 })
  })
  it('umbrales personalizados (desordenados) y presupuesto 0', () => {
    expect(budgetProgress(3000, 10000, [75, 25]).reached).toEqual([25])
    expect(budgetProgress(8000, 10000, [75, 25]).alert).toBe(75)
    expect(budgetProgress(500, 0, [50]).percent).toBe(0)
  })
})

describe('objetivos', () => {
  const base = { targetCents: 200_000, savedCents: 50_000, deadline: null, today: '2026-12-21', contributions: [] }
  it('progreso y pendiente; completado', () => {
    expect(goalMetrics(base)).toMatchObject({ percent: 25, remainingCents: 150_000, done: false, monthlyNeededCents: null, estimatedDate: null })
    expect(goalMetrics({ ...base, savedCents: 250_000 })).toMatchObject({ percent: 100, remainingCents: 0, done: true })
    expect(goalMetrics({ ...base, savedCents: -5 }).percent).toBe(0)
  })
  it('ahorro mensual necesario hasta la fecha límite (redondeo al alza, en céntimos)', () => {
    const m = goalMetrics({ ...base, deadline: '2027-06-21' })
    expect(m.monthsLeft).toBe(6)
    expect(m.monthlyNeededCents).toBe(25_000)
    expect(goalMetrics({ ...base, targetCents: 100_001, savedCents: 0, deadline: '2027-03-21' }).monthlyNeededCents).toBe(33_334)
  })
  it('fecha límite pasada o muy próxima: al menos 1 mes y avisa', () => {
    expect(monthsLeft('2026-12-21', '2026-12-25')).toBe(1)
    const m = goalMetrics({ ...base, deadline: '2026-12-01' })
    expect(m).toMatchObject({ deadlinePassed: true, monthsLeft: 1, monthlyNeededCents: 150_000 })
    expect(goalMetrics({ ...base, savedCents: 250_000, deadline: '2026-12-01' }).deadlinePassed).toBe(false)
  })
  it('fecha estimada por el ritmo de los últimos 3 meses; retiradas restan; sin ritmo positivo → null', () => {
    const c = [
      { occurredOn: '2026-11-01', cents: 30_000 },
      { occurredOn: '2026-12-01', cents: 30_000 },
      { occurredOn: '2026-09-01', cents: 99_999 }, // fuera de la ventana
    ]
    const m = goalMetrics({ ...base, contributions: c })
    expect(m.recentMonthlyCents).toBe(20_000)
    expect(m.estimatedDate).toBe('2027-08-21') // 150000/20000 = 8 meses
    expect(goalMetrics({ ...base, contributions: [{ occurredOn: '2026-12-01', cents: -500 }] }).estimatedDate).toBeNull()
  })
  it('simulador en ambos sentidos', () => {
    expect(simulateMonthly(150_000, 25_000, '2026-12-21')).toEqual({ months: 6, date: '2027-06-21' })
    expect(simulateMonthly(150_001, 25_000, '2026-12-21')?.months).toBe(7)
    expect(simulateMonthly(0, 5, '2026-12-21')).toEqual({ months: 0, date: '2026-12-21' })
    expect(simulateMonthly(100, 0, '2026-12-21')).toBeNull()
    expect(simulateMonthly(10_000_000, 1, '2026-12-21')).toBeNull()
    expect(simulateMonths(150_000, 6)).toBe(25_000)
    expect(simulateMonths(100, 3)).toBe(34)
    expect(simulateMonths(100, 0)).toBeNull()
    expect(simulateMonths(100, 1.5)).toBeNull()
  })
})

describe('etiquetas', () => {
  it('texto de periodicidad', () => {
    expect(frequencyText('monthly', null)).toBe('Cada mes')
    expect(frequencyText('custom', 10)).toBe('Cada 10 días')
    expect(frequencyText('custom', 1)).toBe('Cada 1 día')
  })
})
