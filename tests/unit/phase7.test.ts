import { describe, expect, it } from 'vitest'
import { BACKUP_TABLES, serializeBackup, validateBackup, type BackupTables } from '@/lib/backup/format'
import { buildClose } from '@/lib/reports/close'
import { buildReport, sumTotals, type CategoryLite, type ReportTx } from '@/lib/reports/report'
import { customPeriod, daysBetween, previousPeriod, resolvePeriod, shiftPeriod } from '@/lib/reports/period'
import { date, money, neutralizeFormula, toCsv } from '@/lib/export/csv'
import { writeXlsx } from '@/lib/export/xlsx'
import { readXlsx } from '@/lib/import/xlsx'
import { readCsv } from '@/lib/import/csv'

describe('periodos', () => {
  it('semana: de lunes a domingo, también si el ancla es domingo', () => {
    const p = resolvePeriod('week', '2026-12-23') // miércoles
    expect([p.from, p.to]).toEqual(['2026-12-21', '2026-12-27'])
    expect(resolvePeriod('week', '2026-12-27').from).toBe('2026-12-21')
    expect(resolvePeriod('week', '2026-12-21').from).toBe('2026-12-21')
  })
  it('mes, trimestre y año (bisiesto incluido)', () => {
    expect(resolvePeriod('month', '2028-02-10')).toMatchObject({ from: '2028-02-01', to: '2028-02-29' })
    expect(resolvePeriod('quarter', '2026-11-15')).toMatchObject({ from: '2026-10-01', to: '2026-12-31', label: 'T4 2026' })
    expect(resolvePeriod('year', '2026-06-01')).toMatchObject({ from: '2026-01-01', to: '2026-12-31', label: '2026' })
    expect(resolvePeriod('month', '2026-12-01').label).toBe('Diciembre de 2026')
  })
  it('navegar atrás/adelante cruza años y meses de distinta longitud', () => {
    const m = resolvePeriod('month', '2026-01-15')
    expect(previousPeriod(m)).toMatchObject({ from: '2025-12-01', to: '2025-12-31' })
    expect(shiftPeriod(resolvePeriod('month', '2026-03-31'), -1)).toMatchObject({ from: '2026-02-01', to: '2026-02-28' })
    expect(shiftPeriod(resolvePeriod('quarter', '2026-01-01'), -1)).toMatchObject({ from: '2025-10-01', to: '2025-12-31' })
    expect(shiftPeriod(resolvePeriod('year', '2026-05-05'), 1)).toMatchObject({ from: '2027-01-01', to: '2027-12-31' })
    expect(shiftPeriod(resolvePeriod('week', '2026-12-23'), -1)).toMatchObject({ from: '2026-12-14', to: '2026-12-20' })
  })
  it('personalizado: ordena extremos, acota a ~5 años y el anterior tiene la misma duración', () => {
    expect(customPeriod('2026-12-31', '2026-12-01')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
    const big = customPeriod('2000-01-01', '2026-12-31')
    expect(daysBetween(big.from, big.to)).toBe(1830)
    const p = customPeriod('2026-12-10', '2026-12-19')
    const prev = previousPeriod(p)
    expect(daysBetween(prev.from, prev.to)).toBe(10)
    expect(prev.to).toBe('2026-12-09')
  })
  it('fechas imposibles lanzan error', () => {
    expect(() => resolvePeriod('month', '2026-02-31')).toThrow()
  })
})

const cats: CategoryLite[] = [
  { id: 'food', name: 'Alimentación', color: '#0a0', parent_id: null },
  { id: 'super', name: 'Supermercado', color: null, parent_id: 'food' },
  { id: 'fun', name: 'Ocio', color: '#a0a', parent_id: null },
  { id: 'pay', name: 'Nómina', color: null, parent_id: null },
]
const tx = (type: ReportTx['type'], amountCents: number, categoryId: string | null = null): ReportTx => ({ type, amountCents, categoryId })

describe('informe', () => {
  it('ingresos, gastos, balance y tasa de ahorro; los traspasos no cuentan', () => {
    const t = sumTotals([tx('income', 250000, 'pay'), tx('expense', 100000, 'food'), tx('transfer', 99999)])
    expect(t).toMatchObject({ incomeCents: 250000, expenseCents: 100000, balanceCents: 150000, count: 2 })
    expect(t.savingsRatePct).toBeCloseTo(60)
  })
  it('sin ingresos no hay tasa de ahorro (null, no 0 ni infinito)', () => {
    expect(sumTotals([tx('expense', 500)]).savingsRatePct).toBeNull()
    expect(sumTotals([]).savingsRatePct).toBeNull()
  })
  it('las subcategorías se agrupan bajo la principal y la suma coincide con el total', () => {
    const p = resolvePeriod('month', '2026-12-10')
    const r = buildReport(p, previousPeriod(p), [tx('expense', 3000, 'super'), tx('expense', 2000, 'food'), tx('expense', 1000, 'fun'), tx('expense', 500, null)], [], cats)
    expect(r.expenseByCategory.map((c) => [c.name, c.cents])).toEqual([['Alimentación', 5000], ['Ocio', 1000], ['Sin categoría', 500]])
    expect(r.expenseByCategory.reduce((s, c) => s + c.cents, 0)).toBe(r.totals.expenseCents)
    expect(r.expenseByCategory[0]!.sharePct).toBeCloseTo((5000 / 6500) * 100)
  })
  it('comparativa con el periodo anterior: variación y categorías que solo existían antes', () => {
    const p = resolvePeriod('month', '2026-12-10')
    const r = buildReport(p, previousPeriod(p), [tx('expense', 15000, 'fun')], [tx('expense', 10000, 'fun'), tx('expense', 4000, 'food')], cats)
    const fun = r.expenseByCategory.find((c) => c.name === 'Ocio')!
    expect([fun.deltaCents, fun.deltaPct]).toEqual([5000, 50])
    const food = r.expenseByCategory.find((c) => c.name === 'Alimentación')!
    expect([food.cents, food.prevCents, food.deltaCents]).toEqual([0, 4000, -4000])
    expect(r.expenseDelta).toMatchObject({ cur: 15000, prev: 14000, deltaCents: 1000 })
    expect(buildReport(p, previousPeriod(p), [tx('expense', 100)], [], cats).expenseDelta.deltaPct).toBeNull()
  })
  it('gasto medio diario con los días reales del periodo', () => {
    const p = resolvePeriod('month', '2026-12-10') // 31 días
    expect(buildReport(p, previousPeriod(p), [tx('expense', 31000)], [], cats).avgDailyExpenseCents).toBe(1000)
  })
})

describe('cierre mensual: solo frases basadas en cálculos', () => {
  const dec = resolvePeriod('month', '2026-12-10')
  const build = (cur: ReportTx[], prev: ReportTx[], nw = { startCents: 100000, endCents: 120000 }, goals: { name: string; contributedCents: number }[] = []) =>
    buildClose({ report: buildReport(dec, previousPeriod(dec), cur, prev, cats), prevLabel: 'noviembre', netWorth: nw, goals })
  const text = (h: { text: string }[]) => h.map((x) => x.text).join('\n').replace(/[\u00a0\u202f]/g, ' ')

  it('resume ingresos, gasto con variación, ahorro, mayor gasto y patrimonio con importes exactos', () => {
    const h = build([tx('income', 250000, 'pay'), tx('expense', 60000, 'food'), tx('expense', 20000, 'fun')], [tx('income', 250000, 'pay'), tx('expense', 50000, 'food')])
    const t = text(h)
    expect(t).toMatch(/Han entrado 2500,00 €/)
    expect(t).toMatch(/Has gastado 800,00 €, un 60 % más que en noviembre/)
    expect(t).toMatch(/Has ahorrado 1700,00 €: el 68 %/)
    expect(t).toMatch(/mayor gasto fue Alimentación: 600,00 € \(75 % del total\)/)
    expect(t).toMatch(/de 1000,00 € a 1200,00 € \(\+200,00 €\)/)
  })
  it('categorías que suben: solo las que superan 20 € y 10 %; una nueva se marca como nueva', () => {
    const t = text(build([tx('expense', 30000, 'fun'), tx('expense', 10500, 'food')], [tx('expense', 10000, 'food'), tx('income', 1, 'pay')]))
    expect(t).toMatch(/Han subido: Ocio \(\+300,00 €, nueva\)/)
    expect(t).not.toMatch(/Alimentación \(\+/)
  })
  it('sin subidas relevantes lo dice, con el umbral', () => {
    expect(text(build([tx('expense', 10500, 'food')], [tx('expense', 10000, 'food')]))).toMatch(/Ninguna categoría ha subido de forma relevante/)
  })
  it('déficit: no inventa ahorro', () => {
    const t = text(build([tx('income', 1000, 'pay'), tx('expense', 3500, 'food')], []))
    expect(t).toMatch(/Has gastado 25,00 € más de lo que has ingresado/)
    expect(t).not.toMatch(/Has ahorrado/)
  })
  it('mes vacío y objetivos con aportaciones reales', () => {
    expect(text(build([], [], { startCents: null, endCents: null }))).toMatch(/No hay ingresos ni gastos/)
    expect(text(build([tx('income', 100, 'pay')], [], undefined, [{ name: 'Viaje', contributedCents: 20000 }, { name: 'Coche', contributedCents: 0 }]))).toMatch(/Objetivos: Viaje \+200,00 €\./)
    expect(text(build([tx('income', 100, 'pay')], [], undefined, [{ name: 'Viaje', contributedCents: 0 }]))).toMatch(/No has registrado aportaciones/)
  })
})

describe('exportación CSV', () => {
  it('BOM, separador «;», decimales con coma, fechas ISO y CRLF', () => {
    const csv = toCsv(['Fecha', 'Importe', 'Concepto'], [[date('2026-12-05'), money(-12345), 'Café'], [date('2026-12-06'), money(100000), 'Nómina']])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toBe('\uFEFFFecha;Importe;Concepto\r\n2026-12-05;-123,45;Café\r\n2026-12-06;1000,00;Nómina\r\n')
  })
  it('escapa comillas, punto y coma y saltos de línea', () => {
    const csv = toCsv(['A'], [['dijo "hola"; adiós\nfin']])
    expect(csv).toContain('"dijo ""hola""; adiós\nfin"')
  })
  it('neutraliza fórmulas en texto pero NO toca los importes negativos', () => {
    expect(neutralizeFormula('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(neutralizeFormula('+34 600')).toBe(`'+34 600`)
    expect(neutralizeFormula('@cmd')).toBe(`'@cmd`)
    expect(neutralizeFormula('Normal')).toBe('Normal')
    expect(toCsv(['I', 'T'], [[money(-500), '-5 devolución']])).toContain('-5,00;\'-5 devolución')
  })
  it('se puede volver a leer con el lector de importación (ida y vuelta)', () => {
    const csv = toCsv(['Fecha', 'Importe', 'Concepto'], [[date('2026-12-05'), money(-12345), 'Compra; "rara" ñ']])
    const t = readCsv(new TextEncoder().encode(csv).buffer as ArrayBuffer)
    expect(t.rows[1]).toEqual(['2026-12-05', '-123,45', 'Compra; "rara" ñ'])
  })
})

describe('exportación Excel (.xlsx)', () => {
  const sheets = [
    { name: 'Movimientos', headers: ['Fecha', 'Importe', 'Concepto', 'Nota'], rows: [[date('2026-12-05'), money(-12345), '=1+1', 'a & b <c>'], [date('2026-12-06'), money(100000), 'Ñandú "x"', null]] },
    { name: 'Resumen/Año:1', headers: ['K', 'V'], rows: [['Ingresos', 7.5]] },
  ]
  it('genera un .xlsx que el lector de importación entiende: valores, fechas y texto exactos', () => {
    const bytes = writeXlsx(sheets)
    expect(bytes[0]).toBe(0x50) // zip "PK"
    const t = readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    expect(t.rows[1]).toEqual(['2026-12-05', '-123.45', '=1+1', 'a & b <c>'])
    expect(t.rows[2]![0]).toBe('2026-12-06')
    expect(t.rows[2]![1]).toBe('1000')
    expect(t.rows[2]![2]).toBe('Ñandú "x"')
    const t2 = readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, 1)
    expect(t2.rows[1]).toEqual(['Ingresos', '7.5'])
  })
  it('la fórmula del texto queda como TEXTO (no hay <f> en el XML)', async () => {
    const { unzipSync, strFromU8 } = await import('fflate')
    const files = unzipSync(writeXlsx(sheets))
    const xml = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(xml).not.toMatch(/<f>/)
    expect(xml).toContain('=1+1')
  })
  it('nombres de hoja saneados (sin caracteres prohibidos y ≤ 31)', async () => {
    const { unzipSync, strFromU8 } = await import('fflate')
    const wb = strFromU8(unzipSync(writeXlsx([{ name: 'a/b:c*d?[e]'.repeat(5), headers: ['x'], rows: [] }]))['xl/workbook.xml']!)
    const name = /sheet name="([^"]*)"/.exec(wb)![1]!
    expect(name.length).toBeLessThanOrEqual(31)
    expect(name).not.toMatch(/[\[\]:*?/\\]/)
  })
})

describe('copia de seguridad: formato y validación', () => {
  const empty = (): BackupTables => Object.fromEntries(BACKUP_TABLES.map((t) => [t, []])) as unknown as BackupTables
  const A = 'aaaaaaaa-0000-4000-8000-000000000001'
  const T = 'bbbbbbbb-0000-4000-8000-000000000001'
  const sample = (): BackupTables => {
    const t = empty()
    t.accounts = [{ id: A, name: 'Banco' }]
    t.transactions = [{ id: T, account_id: A, category_id: null, transfer_id: null, amount: 5 }]
    return t
  }
  const make = (t: BackupTables) => serializeBackup(t, { exportedAt: '2026-12-24T10:00:00Z', appVersion: '0.7.0' })

  it('una copia íntegra valida', async () => {
    const r = await validateBackup(await make(sample()))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.file.counts.transactions).toBe(1)
  })
  it('detecta archivo manipulado (suma de comprobación) y truncado', async () => {
    const text = await make(sample())
    const tampered = text.replace('"amount":5', '"amount":5000')
    const r = await validateBackup(tampered)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]).toMatch(/suma de comprobación/)
    expect((await validateBackup(text.slice(0, text.length - 40))).ok).toBe(false)
  })
  it('rechaza otros formatos, versiones futuras y tablas ausentes', async () => {
    expect((await validateBackup('{"a":1}')).ok).toBe(false)
    const f = JSON.parse(await make(sample()))
    f.version = 99
    const r = await validateBackup(JSON.stringify(f))
    expect(!r.ok && r.errors[0]).toMatch(/Versión/)
    const g = JSON.parse(await make(sample()))
    delete g.tables.budgets
    const r2 = await validateBackup(JSON.stringify(g))
    expect(!r2.ok && r2.errors.join()).toMatch(/Falta la tabla «Presupuestos»/)
  })
  it('detecta referencias rotas entre tablas e ids repetidos o no válidos', async () => {
    const t = sample()
    t.transactions[0]!.account_id = 'cccccccc-0000-4000-8000-00000000ffff'
    const r = await validateBackup(await make(t))
    expect(!r.ok && r.errors.join()).toMatch(/Movimientos: 1 fila\(s\) apuntan a «Cuentas»/)
    const d = sample()
    d.accounts.push({ id: A, name: 'Dup' })
    expect((await validateBackup(await make(d))).ok).toBe(false)
    const n = sample()
    n.accounts[0]!.id = 'no-uuid'
    expect((await validateBackup(await make(n))).ok).toBe(false)
  })
})
