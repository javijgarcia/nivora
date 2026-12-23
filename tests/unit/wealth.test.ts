import { describe, expect, it } from 'vitest'
import { computePosition, marketValueCents, positionMetrics, sumPositions, toScaled, type TradeInput } from '@/lib/investments/positions'
import { addPeriod, buildSchedule, estimatedPayoffDate, periodsPerYear, suggestInterest } from '@/lib/debts/amortization'
import { twelvedata, splitExternalId } from '@/lib/quotes/twelvedata'
import { coingecko } from '@/lib/quotes/coingecko'
import { fetchFxRates, parseFrankfurter } from '@/lib/quotes/fx'
import { isStale, shouldAutoRefresh } from '@/lib/quotes/staleness'
import type { FetchLike } from '@/lib/quotes/types'

let n = 0
const t = (side: 'buy' | 'sell', quantity: number | string, unitPrice: number | string, tradedOn: string, extra: Partial<TradeInput> = {}): TradeInput =>
  ({ id: `t${++n}`, side, quantity, unitPrice, fee: 0, fxToEur: 1, tradedOn, ...extra })

describe('posiciones (FIFO, BigInt)', () => {
  it('toScaled es exacto y rechaza basura', () => {
    expect(toScaled('0.1') + toScaled('0.2')).toBe(toScaled('0.3'))
    expect(toScaled(0.1 + 0.2)).toBe(toScaled('0.3'))
    expect(() => toScaled('abc')).toThrow()
    expect(() => toScaled(NaN)).toThrow()
  })

  it('compra simple: coste con comisión y precio medio', () => {
    const p = computePosition([t('buy', 10, 100, '2026-01-01', { fee: 5 })])
    expect(p.quantity).toBe('10')
    expect(p.costBasisCents).toBe(100500)
    expect(p.avgPriceEur).toBeCloseTo(100.5, 8)
    expect(p.feesCents).toBe(500)
    expect(p.realizedCents).toBe(0)
  })

  it('FIFO: la venta consume primero las compras más antiguas', () => {
    const p = computePosition([
      t('buy', 10, 100, '2026-01-01'),
      t('buy', 10, 200, '2026-02-01'),
      t('sell', 15, 250, '2026-03-01', { fee: 10 }),
    ])
    // coste vendido = 10×100 + 5×200 = 2000; cobrado = 3750 − 10 = 3740 → +1740
    expect(p.realizedCents).toBe(174000)
    expect(p.quantity).toBe('5')
    expect(p.costBasisCents).toBe(100000) // 5 × 200
    expect(p.avgPriceEur).toBeCloseTo(200, 8)
  })

  it('el orden de entrada no importa y compra va antes que venta el mismo día', () => {
    const list = [t('sell', 2, 12, '2026-01-05'), t('buy', 2, 10, '2026-01-05')]
    expect(computePosition(list).realizedCents).toBe(400)
    expect(computePosition([...list].reverse()).realizedCents).toBe(400)
  })

  it('vender más de lo que hay lanza error', () => {
    expect(() => computePosition([t('buy', 1, 10, '2026-01-01'), t('sell', 2, 10, '2026-01-02')])).toThrow(/superior/)
  })

  it('divisas: coste y valor se convierten con el cambio de cada operación', () => {
    const p = computePosition([t('buy', 10, 100, '2026-01-01', { fxToEur: 0.9, fee: 2 })])
    expect(p.costBasisCents).toBe(90180) // (1000 + 2) × 0.9
    expect(marketValueCents(p, 110, 0.8)).toBe(88000)
    const m = positionMetrics(p, 110, 0.8)
    expect(m.unrealizedCents).toBe(88000 - 90180)
  })

  it('cantidades fraccionarias (cripto) sin errores de coma flotante', () => {
    const p = computePosition([t('buy', '0.00012345', '40000.5', '2026-01-01'), t('sell', '0.00002345', '50000', '2026-02-01')])
    expect(p.quantity).toBe('0.0001')
    expect(p.realizedCents).toBe(Math.round((0.00002345 * 50000 - 0.00002345 * 40000.5) * 100))
  })

  it('métricas sin precio no inventan valor; rentabilidad con precio', () => {
    const p = computePosition([t('buy', 10, 100, '2026-01-01'), t('sell', 5, 120, '2026-02-01')])
    const none = positionMetrics(p, null, null)
    expect(none.valueCents).toBeNull()
    expect(none.unrealizedPct).toBeNull()
    const m = positionMetrics(p, 130, 1)
    expect(m.valueCents).toBe(65000)
    expect(m.unrealizedCents).toBe(15000)
    expect(m.unrealizedPct).toBeCloseTo(30, 8)
    expect(m.totalReturnCents).toBe(15000 + 10000)
  })

  it('computePosition hasta una fecha ignora lo posterior', () => {
    const p = computePosition([t('buy', 1, 10, '2026-01-01'), t('buy', 1, 20, '2026-06-01')], '2026-03-01')
    expect(p.quantity).toBe('1')
  })

  it('sumPositions agrega y cuenta las posiciones sin precio', () => {
    const a = computePosition([t('buy', 1, 100, '2026-01-01')])
    const b = computePosition([t('buy', 1, 50, '2026-01-01')])
    const s = sumPositions([
      { position: a, metrics: positionMetrics(a, 150, 1) },
      { position: b, metrics: positionMetrics(b, null, null) },
    ])
    expect(s.valueCents).toBe(15000)
    expect(s.investedCents).toBe(10000)
    expect(s.unrealizedCents).toBe(5000)
    expect(s.unpriced).toBe(1)
  })
})

describe('deudas', () => {
  it('interés sugerido por periodo', () => {
    expect(periodsPerYear('monthly')).toBe(12)
    expect(suggestInterest(1_000_000, 3.6, 'monthly')).toBe(3000)
    expect(suggestInterest(1_000_000, 0, 'monthly')).toBe(0)
    expect(suggestInterest(1_000_000, null, 'monthly')).toBe(0)
    expect(suggestInterest(0, 5, 'monthly')).toBe(0)
  })

  it('cuadro: liquida, suma intereses y la última cuota se ajusta', () => {
    const s = buildSchedule(100_000, 12, 30_000, 'monthly')
    expect(s.completes).toBe(true)
    expect(s.rows[s.rows.length - 1]!.balanceCents).toBe(0)
    expect(s.rows.reduce((a, r) => a + r.principalCents, 0)).toBe(100_000)
    expect(s.totalInterestCents).toBe(s.rows.reduce((a, r) => a + r.interestCents, 0))
    expect(s.rows[0]!.interestCents).toBe(1000)
    expect(s.rows[s.rows.length - 1]!.paymentCents).toBeLessThanOrEqual(30_000)
  })

  it('cuota que no cubre intereses: no completa y no se queda en bucle', () => {
    const s = buildSchedule(1_000_000, 12, 5_000, 'monthly')
    expect(s.completes).toBe(false)
    expect(s.rows.length).toBe(0)
  })

  it('sin cuota o sin pendiente no hay cuadro; tope de filas', () => {
    expect(buildSchedule(100, 5, null, 'monthly').rows).toEqual([])
    expect(buildSchedule(0, 5, 100, 'monthly').completes).toBe(true)
    expect(buildSchedule(100_000_000, 0, 100, 'monthly').rows.length).toBe(1200)
  })

  it('addPeriod recorta fin de mes y soporta semanas/años', () => {
    expect(addPeriod('2026-01-31', 'monthly')).toBe('2026-02-28')
    expect(addPeriod('2026-12-15', 'monthly')).toBe('2027-01-15')
    expect(addPeriod('2026-11-30', 'quarterly')).toBe('2027-02-28')
    expect(addPeriod('2026-12-22', 'weekly')).toBe('2026-12-29')
    expect(addPeriod('2024-02-29', 'yearly')).toBe('2025-02-28')
  })

  it('fecha estimada de liquidación', () => {
    const s = buildSchedule(30_000, 0, 10_000, 'monthly')
    expect(estimatedPayoffDate('2027-01-15', s, 'monthly')).toBe('2027-03-15')
    expect(estimatedPayoffDate(null, s, 'monthly')).toBeNull()
  })
})

const mockFetch = (handler: (url: string, headers?: Record<string, string>) => { status?: number; body: unknown } | Error): FetchLike & { calls: { url: string; headers?: Record<string, string> }[] } => {
  const calls: { url: string; headers?: Record<string, string> }[] = []
  const f = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers })
    const r = handler(url, init?.headers)
    if (r instanceof Error) throw r
    const status = r.status ?? 200
    return { ok: status >= 200 && status < 300, status, json: async () => r.body }
  }) as FetchLike & { calls: typeof calls }
  f.calls = calls
  return f
}

describe('proveedores de cotizaciones (con fetch simulado; NO verificados contra las APIs reales)', () => {
  const target = { id: 'i1', symbol: 'AAPL', externalId: 'AAPL:NASDAQ', currency: 'USD' }

  it('twelvedata: éxito, cabecera apikey, bolsa en la URL y fecha del proveedor', async () => {
    const f = mockFetch(() => ({ body: { symbol: 'AAPL', currency: 'USD', close: '250.12', timestamp: 1766400000 } }))
    const [r] = await twelvedata.fetchQuotes([target], { fetch: f, apiKey: 'KEY123' })
    expect(r).toMatchObject({ ok: true, price: 250.12, currency: 'USD', asOf: new Date(1766400000 * 1000).toISOString() })
    expect(f.calls[0]!.url).toContain('symbol=AAPL')
    expect(f.calls[0]!.url).toContain('exchange=NASDAQ')
    expect(f.calls[0]!.headers?.Authorization).toBe('apikey KEY123')
    expect(f.calls[0]!.url).not.toContain('KEY123')
  })

  it('twelvedata: sin clave, error de API, límite, precio inválido, sin fecha, divisa distinta y fallo de red — nunca filtran la clave', async () => {
    const run = (h: Parameters<typeof mockFetch>[0], key: string | null = 'SECRETKEY') => twelvedata.fetchQuotes([target], { fetch: mockFetch(h), apiKey: key ?? undefined }).then((x) => x[0]!)
    expect(await run(() => ({ body: {} }), null)).toMatchObject({ ok: false, error: expect.stringContaining('TWELVEDATA_API_KEY') })
    expect(await run(() => ({ body: { code: 404, status: 'error', message: 'x SECRETKEY' } }))).toMatchObject({ ok: false, error: expect.stringContaining('no encontrado') })
    expect(await run(() => ({ body: { code: 429, status: 'error' } }))).toMatchObject({ ok: false, error: expect.stringContaining('Límite') })
    expect(await run(() => ({ status: 429, body: {} }))).toMatchObject({ ok: false })
    expect(await run(() => ({ body: { close: '0', timestamp: 1766400000, currency: 'USD' } }))).toMatchObject({ ok: false })
    expect(await run(() => ({ body: { close: 'abc', timestamp: 1766400000 } }))).toMatchObject({ ok: false })
    expect(await run(() => ({ body: { close: '10', currency: 'USD' } }))).toMatchObject({ ok: false, error: expect.stringContaining('fecha') })
    expect(await run(() => ({ body: { close: '10', timestamp: 1766400000, currency: 'EUR' } }))).toMatchObject({ ok: false, error: expect.stringContaining('divisa') })
    const net = await run(() => new Error('connect ECONNREFUSED https://x?apikey=SECRETKEY'))
    expect(net.ok).toBe(false)
    expect(JSON.stringify(net)).not.toContain('SECRETKEY')
  })

  it('twelvedata: splitExternalId', () => {
    expect(splitExternalId('SAN:BME')).toEqual({ symbol: 'SAN', exchange: 'BME' })
    expect(splitExternalId('AAPL')).toEqual({ symbol: 'AAPL', exchange: null })
  })

  it('coingecko: una sola petición para varios ids, EUR, fecha del proveedor y clave demo opcional', async () => {
    const f = mockFetch(() => ({ body: { bitcoin: { eur: 90000.5, last_updated_at: 1766400000 }, ethereum: { eur: 3000, last_updated_at: 1766400100 } } }))
    const targets = [
      { id: 'b', symbol: 'BTC', externalId: 'bitcoin', currency: 'EUR' },
      { id: 'e', symbol: 'ETH', externalId: 'Ethereum', currency: 'EUR' },
      { id: 'x', symbol: 'XXX', externalId: 'noexiste', currency: 'EUR' },
    ]
    const r = await coingecko.fetchQuotes(targets, { fetch: f })
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0]!.url).toContain('ids=bitcoin%2Cethereum%2Cnoexiste')
    expect(f.calls[0]!.headers).toEqual({})
    expect(r[0]).toMatchObject({ ok: true, price: 90000.5 })
    expect(r[1]).toMatchObject({ ok: true, price: 3000 })
    expect(r[2]).toMatchObject({ ok: false })
    const f2 = mockFetch(() => ({ body: {} }))
    await coingecko.fetchQuotes(targets.slice(0, 1), { fetch: f2, apiKey: 'DEMO' })
    expect(f2.calls[0]!.headers?.['x-cg-demo-api-key']).toBe('DEMO')
  })

  it('coingecko: 429, error HTTP, precio 0, sin fecha y red', async () => {
    const tg = [{ id: 'b', symbol: 'BTC', externalId: 'bitcoin', currency: 'EUR' }]
    expect((await coingecko.fetchQuotes(tg, { fetch: mockFetch(() => ({ status: 429, body: {} })) }))[0]).toMatchObject({ ok: false, error: expect.stringContaining('Límite') })
    expect((await coingecko.fetchQuotes(tg, { fetch: mockFetch(() => ({ status: 500, body: {} })) }))[0]!.ok).toBe(false)
    expect((await coingecko.fetchQuotes(tg, { fetch: mockFetch(() => ({ body: { bitcoin: { eur: 0, last_updated_at: 1766400000 } } })) }))[0]!.ok).toBe(false)
    expect((await coingecko.fetchQuotes(tg, { fetch: mockFetch(() => ({ body: { bitcoin: { eur: 5 } } })) }))[0]!.ok).toBe(false)
    expect((await coingecko.fetchQuotes(tg, { fetch: mockFetch(() => new Error('boom')) }))[0]!.ok).toBe(false)
    expect(await coingecko.fetchQuotes([], { fetch: mockFetch(() => new Error('no se llama')) })).toEqual([])
  })

  it('frankfurter: parser tolerante (v1, v2 en lista, v2 con rates) e inversión a EUR por unidad', async () => {
    expect([...parseFrankfurter({ date: '2026-12-19', rates: { USD: 1.25 } }, ['USD']).entries()]).toEqual([['USD', { perEur: 1.25, date: '2026-12-19' }]])
    expect(parseFrankfurter([{ date: '2026-12-19', base: 'EUR', quote: 'USD', rate: 1.25 }], ['USD']).get('USD')?.perEur).toBe(1.25)
    expect(parseFrankfurter({ rates: [{ quote: 'GBP', rate: 0.8, date: '2026-12-19' }] }, ['GBP']).get('GBP')?.perEur).toBe(0.8)
    expect(parseFrankfurter({ rates: { USD: -1 } }, ['USD']).size).toBe(0)
    expect(parseFrankfurter('basura', ['USD']).size).toBe(0)

    const f = mockFetch(() => ({ body: { date: '2026-12-19', rates: { USD: 1.25 } } }))
    const [r] = await fetchFxRates(['usd', 'EUR'], { fetch: f })
    expect(r).toMatchObject({ currency: 'USD', ok: true, eurPerUnit: 0.8, asOf: '2026-12-19T00:00:00.000Z' })
    expect(await fetchFxRates(['EUR'], { fetch: f })).toEqual([])
  })

  it('frankfurter: si v2 falla prueba v1; si ambos fallan devuelve error por divisa', async () => {
    const f = mockFetch((url) => (url.includes('/v2/') ? { status: 404, body: {} } : { body: { date: '2026-12-19', rates: { USD: 2 } } }))
    expect((await fetchFxRates(['USD'], { fetch: f }))[0]).toMatchObject({ ok: true, eurPerUnit: 0.5 })
    expect(f.calls).toHaveLength(2)
    const bad = await fetchFxRates(['USD', 'GBP'], { fetch: mockFetch(() => ({ status: 500, body: {} })) })
    expect(bad.every((x) => !x.ok)).toBe(true)
  })

  it('antigüedad: umbrales por tipo y fechas ausentes o inválidas cuentan como desactualizadas', () => {
    const now = new Date('2026-12-22T12:00:00Z')
    expect(isStale('crypto', '2026-12-22T00:00:00Z', now)).toBe(false)
    expect(isStale('crypto', '2026-12-20T00:00:00Z', now)).toBe(true)
    expect(isStale('stock', '2026-12-18T12:00:00Z', now)).toBe(false)
    expect(isStale('stock', '2026-12-16T12:00:00Z', now)).toBe(true)
    expect(isStale('fund', '2026-12-15T13:00:00Z', now)).toBe(false)
    expect(isStale('fund', null, now)).toBe(true)
    expect(isStale('fund', 'nope', now)).toBe(true)
    expect(shouldAutoRefresh(null, 1000)).toBe(true)
    expect(shouldAutoRefresh(1000, 1000 + 3_600_000)).toBe(false)
    expect(shouldAutoRefresh(1000, 1000 + 7 * 3_600_000)).toBe(true)
  })
})
