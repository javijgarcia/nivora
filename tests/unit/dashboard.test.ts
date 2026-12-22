import { describe, expect, it } from 'vitest'
import { DASHBOARD_MODULES, DEFAULT_LAYOUT, moveItem, normalizeLayout, setVisible } from '@/lib/dashboard-layout'
import { buildMonthly, buildNetWorth, formatPercent, monthLabel } from '@/lib/net-worth'

describe('normalizeLayout', () => {
  it('null / basura → layout por defecto completo', () => {
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT)
    expect(normalizeLayout('x')).toEqual(DEFAULT_LAYOUT)
    expect(normalizeLayout([1, null, 'a'])).toEqual(DEFAULT_LAYOUT)
  })
  it('respeta orden y visibilidad, descarta ids desconocidos y duplicados, y añade los que faltan al final', () => {
    const out = normalizeLayout([
      { id: 'goals', visible: false },
      { id: 'spent_today', visible: true },
      { id: 'hack', visible: true },
      { id: 'net_worth', visible: true },
      { id: 'goals', visible: true },
    ])
    expect(out.map((x) => x.id)).toEqual(['goals', 'spent_today', 'net_worth', 'accounts', 'monthly_summary', 'investments', 'upcoming', 'recent_transactions'])
    expect(out[0]).toEqual({ id: 'goals', visible: false })
    expect(out).toHaveLength(DASHBOARD_MODULES.length)
  })
  it('visible ausente se considera visible; solo false oculta', () => {
    expect(normalizeLayout([{ id: 'accounts' }, { id: 'spent_today' }])[0]).toEqual({ id: 'accounts', visible: true })
  })
  it('el inicio por defecto es sencillo: patrimonio, gastado hoy y actividad; el resto, oculto pero disponible', () => {
    expect(DEFAULT_LAYOUT.filter((x) => x.visible).map((x) => x.id)).toEqual(['net_worth', 'spent_today', 'recent_transactions'])
    expect(DEFAULT_LAYOUT).toHaveLength(DASHBOARD_MODULES.length)
  })
  it('un layout guardado antes de «Gastado hoy» (inicio antiguo cargado) se sustituye por el sencillo; uno ya personalizado se respeta', () => {
    const legacy = [{ id: 'net_worth', visible: true }, { id: 'accounts', visible: true }, { id: 'goals', visible: true }]
    expect(normalizeLayout(legacy)).toEqual(DEFAULT_LAYOUT)
    const custom = normalizeLayout([{ id: 'accounts', visible: true }, { id: 'spent_today', visible: false }])
    expect(custom[0]).toEqual({ id: 'accounts', visible: true })
    expect(custom[1]).toEqual({ id: 'spent_today', visible: false })
    expect(custom.find((x) => x.id === 'net_worth')!.visible).toBe(true) // módulo que faltaba: visibilidad por defecto
    expect(custom.find((x) => x.id === 'goals')!.visible).toBe(false)
  })
  it('moveItem y setVisible son puros y respetan los extremos', () => {
    const l = DEFAULT_LAYOUT
    expect(moveItem(l, 'net_worth', 'up')).toBe(l)
    expect(moveItem(l, l[l.length - 1]!.id, 'down')).toBe(l)
    expect(moveItem(l, 'spent_today', 'up').map((x) => x.id).slice(0, 2)).toEqual(['spent_today', 'net_worth'])
    expect(l[0]!.id).toBe('net_worth') // no muta
    expect(setVisible(l, 'goals', false).find((x) => x.id === 'goals')!.visible).toBe(false)
  })
})

const row = (m: string, cur: boolean, accounts: number, a: number | string, l: number | string) => ({ month_start: m, is_current: cur, accounts, assets: a, liabilities: l })

describe('buildNetWorth', () => {
  it('activos − pasivos, variación respecto al mes anterior (en céntimos exactos)', () => {
    const s = buildNetWorth([row('2026-11-01', false, 2, '1000.10', '200'), row('2026-12-01', true, 2, '1150.30', '0')])
    expect(s).toMatchObject({ assetsCents: 115030, liabilitiesCents: 0, netCents: 115030, accountCount: 2 })
    expect(s.previous?.netCents).toBe(80010)
    expect(s.changeCents).toBe(35020)
    expect(s.changePct).toBeCloseTo(43.77, 1)
  })
  it('los meses sin cuentas no entran en la serie y no hay variación si el mes anterior no existía', () => {
    const s = buildNetWorth([row('2026-10-01', false, 0, 0, 0), row('2026-11-01', false, 0, 0, 0), row('2026-12-01', true, 1, 500, 0)])
    expect(s.series).toHaveLength(1)
    expect(s.previous).toBeNull()
    expect(s.changeCents).toBeNull()
    expect(s.changePct).toBeNull()
  })
  it('porcentaje: null si el mes anterior valía 0; usa el valor absoluto si era negativo', () => {
    expect(buildNetWorth([row('2026-11-01', false, 1, 0, 0), row('2026-12-01', true, 1, 100, 0)]).changePct).toBeNull()
    const neg = buildNetWorth([row('2026-11-01', false, 1, 0, 200), row('2026-12-01', true, 1, 0, 100)])
    expect(neg.changeCents).toBe(10000)
    expect(neg.changePct).toBe(50) // pasó de −200 a −100: mejora del 50 %
  })
  it('sin datos → todo a cero, sin explotar', () => {
    expect(buildNetWorth([])).toMatchObject({ netCents: 0, series: [], previous: null })
  })
  it('ordena por mes aunque lleguen desordenados', () => {
    const s = buildNetWorth([row('2026-12-01', true, 1, 10, 0), row('2026-10-01', false, 1, 5, 0), row('2026-11-01', false, 1, 7, 0)])
    expect(s.series.map((p) => p.month)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
  })
})

describe('buildMonthly', () => {
  it('balance y tasa de ahorro; sin ingresos → tasa null; gasto mayor que ingreso → tasa negativa', () => {
    const [a, b, c] = buildMonthly([
      { month_start: '2026-10-01', income: '1000', expense: '250.50' },
      { month_start: '2026-11-01', income: 0, expense: 80 },
      { month_start: '2026-12-01', income: 100, expense: 150 },
    ])
    expect(a).toMatchObject({ balanceCents: 74950, savingsRate: 0.7495 })
    expect(b).toMatchObject({ balanceCents: -8000, savingsRate: null })
    expect(c!.savingsRate).toBe(-0.5)
  })
})

describe('formato', () => {
  it('monthLabel en español sin depender de la zona horaria', () => {
    expect(monthLabel('2026-12-01')).toBe('dic')
    expect(monthLabel('2026-01-01', 'long')).toBe('enero de 2026')
  })
  it('formatPercent usa coma decimal', () => {
    expect(formatPercent(43.77)).toBe('43,8 %')
    expect(formatPercent(50)).toBe('50 %')
  })
})
