import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { decodeText, detectDelimiter, parseCsvText, readCsv } from '@/lib/import/csv'
import { excelSerialToISO, readXlsx } from '@/lib/import/xlsx'
import { ImportFileError } from '@/lib/import/limits'
import {
  EMPTY_MAPPING, detectDateOrder, guessHeaderRow, guessMapping, normalizeDescription,
  parseAmountCell, parseDateCell, parseRows, validateMapping, type ColumnMapping,
} from '@/lib/import/parse'
import { buildPayload, buildReview, buildSuggester, fingerprintBase, storedFingerprint, type ExistingTx } from '@/lib/import/plan'

const enc = (s: string) => strToU8(s).buffer.slice(0) as ArrayBuffer

describe('CSV', () => {
  it('detecta ; , tab y | sin confundirse con la coma decimal', () => {
    expect(detectDelimiter('Fecha;Concepto;Importe\n01/03/2026;Café;-1,50\n02/03/2026;Nómina;1.200,00')).toBe(';')
    expect(detectDelimiter('date,description,amount\n2026-03-01,Coffee,-1.50\n2026-03-02,Salary,1200.00')).toBe(',')
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t')
    expect(detectDelimiter('a|b|c\n1|2|3')).toBe('|')
    expect(detectDelimiter('sep=;\na;b\n1;2')).toBe(';')
  })
  it('respeta comillas, comillas escapadas y saltos de línea dentro de un campo', () => {
    const rows = parseCsvText('a;b;c\r\n"x;y";"di ""hola""";"l1\nl2"\r\n', ';')
    expect(rows).toEqual([['a', 'b', 'c'], ['x;y', 'di "hola"', 'l1\nl2']])
  })
  it('ignora líneas vacías y la línea sep= de Excel', () => {
    expect(parseCsvText('sep=;\na;b\n\n1;2\n', ';')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('falla con comillas sin cerrar', () => {
    expect(() => parseCsvText('a;"b\n1;2', ';')).toThrow(ImportFileError)
  })
  it('decodifica BOM UTF-8, UTF-16 y cae a Windows-1252', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xb1]).buffer)).toBe('añ')
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0xf1, 0x00]).buffer)).toBe('añ')
    // «ñ» = 0xF1 en Windows-1252 (UTF-8 inválido)
    expect(decodeText(new Uint8Array([0x61, 0xf1]).buffer)).toBe('añ')
  })
  it('readCsv recorta espacios', () => {
    const t = readCsv(enc('Fecha;Importe\n 01/03/2026 ; -5,00 '))
    expect(t.rows[1]).toEqual(['01/03/2026', '-5,00'])
    expect(t.delimiter).toBe(';')
  })
  it('limita filas y columnas', () => {
    const big = 'a;b\n' + '1;2\n'.repeat(5100)
    expect(() => parseCsvText(big, ';')).toThrow(/filas/)
    expect(() => parseCsvText(Array(70).fill('x').join(';'), ';')).toThrow(/columnas/)
  })
})

// --- XLSX de prueba -------------------------------------------------------
function makeXlsx(opts: { sheet?: string; shared?: string[]; styles?: string; extra?: Record<string, Uint8Array>; date1904?: boolean } = {}) {
  const shared = opts.shared ?? ['Fecha', 'Concepto', 'Importe', 'Café &amp; tostada']
  return zipSync({
    'xl/workbook.xml': strToU8(
      `<workbook xmlns:r="x"><workbookPr${opts.date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Movimientos" sheetId="1" r:id="rId1"/><sheet name="Otra" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
    'xl/styles.xml': strToU8(
      opts.styles ??
        '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      opts.sheet ??
        `<worksheet><sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
          <row r="2"><c r="A2" s="1"><v>46086</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>-12.5</v></c></row>
          <row r="3"><c r="A3" s="2"><v>46087</v></c><c r="B3" t="inlineStr"><is><r><t>Nómi</t></r><r><t>na</t></r></is></c><c r="C3"><v>1200.1</v></c></row>
          <row r="5"><c r="A5" t="str"><f>1+1</f><v>x</v></c><c r="C5"><v>0.30000000000000004</v></c></row>
        </sheetData></worksheet>`,
    ),
    'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>'),
    ...(opts.extra ?? {}),
  }).buffer.slice(0) as ArrayBuffer
}

describe('XLSX', () => {
  it('lee textos compartidos, inline, fechas (formato 14 y personalizado) y números', () => {
    const t = readXlsx(makeXlsx())
    expect(t.sheets).toEqual(['Movimientos', 'Otra'])
    expect(t.rows[0]).toEqual(['Fecha', 'Concepto', 'Importe'])
    expect(t.rows[1]).toEqual(['2026-03-05', 'Café & tostada', '-12.5'])
    expect(t.rows[2]).toEqual(['2026-03-06', 'Nómina', '1200.1'])
    expect(t.rows[3]).toEqual(['x', '', '0.3']) // ruido binario eliminado
  })
  it('permite elegir otra hoja', () => {
    expect(readXlsx(makeXlsx(), 1).rows).toEqual([['7']])
  })
  it('convierte números de serie (incluido el bisiesto fantasma de 1900 y 1904)', () => {
    expect(excelSerialToISO(1)).toBe('1900-01-01')
    expect(excelSerialToISO(59)).toBe('1900-02-28')
    expect(excelSerialToISO(60)).toBeNull()
    expect(excelSerialToISO(61)).toBe('1900-03-01')
    expect(excelSerialToISO(45000)).toBe('2023-03-15')
    expect(excelSerialToISO(46086.75)).toBe('2026-03-05')
    expect(excelSerialToISO(0, true)).toBe('1904-01-01')
    expect(excelSerialToISO(-1)).toBeNull()
  })
  it('no confunde un formato numérico con fecha', () => {
    const t = readXlsx(
      makeXlsx({
        styles: '<styleSheet><numFmts count="1"><numFmt numFmtId="165" formatCode="#,##0.00 &quot;día&quot;"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="165"/></cellXfs></styleSheet>',
        sheet: '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>46082</v></c></row></sheetData></worksheet>',
      }),
    )
    expect(t.rows[0]).toEqual(['46082'])
  })
  it('rechaza ficheros que no son xlsx y zip bombs', () => {
    expect(() => readXlsx(enc('esto no es un zip'))).toThrow(ImportFileError)
    expect(() => readXlsx(zipSync({ 'otro.txt': strToU8('x') }).buffer.slice(0) as ArrayBuffer)).toThrow(/Excel/)
    const bomb = zipSync({ 'xl/worksheets/big.xml': new Uint8Array(41 * 1024 * 1024) }).buffer.slice(0) as ArrayBuffer
    expect(() => readXlsx(bomb)).toThrow(/grande/)
  })
  it('decodifica entidades numéricas y descarta textos fonéticos', () => {
    const t = readXlsx(makeXlsx({ shared: ['A&#233;', 'B<rPh><t>ignorado</t></rPh>', 'C', 'D'] , sheet: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>' }))
    expect(t.rows[0]).toEqual(['Aé', 'B'])
  })
})

describe('fechas', () => {
  it.each([
    ['2026-03-05', 'dmy', '2026-03-05'],
    ['05/03/2026', 'dmy', '2026-03-05'],
    ['5-3-26', 'dmy', '2026-03-05'],
    ['05.03.2026 14:30', 'dmy', '2026-03-05'],
    ['2026-03-05T10:00:00Z', 'dmy', '2026-03-05'],
    ['03/05/2026', 'mdy', '2026-03-05'],
    ['20260305', 'dmy', '2026-03-05'],
    ['5 mar 2026', 'dmy', '2026-03-05'],
    ['05-Jan-2026', 'dmy', '2026-01-05'],
    ['29/02/2024', 'dmy', '2024-02-29'],
  ] as const)('%s (%s) → %s', (input, order, expected) => {
    expect(parseDateCell(input, order)).toBe(expected)
  })
  it.each(['', '31/02/2026', '32/01/2026', '13/13/2026', 'ayer', '29/02/2025', '01/01/1850', '2026-13-01'])('rechaza %j', (s) => {
    expect(parseDateCell(s)).toBeNull()
  })
  it('detecta d/m vs m/d', () => {
    expect(detectDateOrder(['25/03/2026', '01/04/2026'])).toBe('dmy')
    expect(detectDateOrder(['03/25/2026', '04/01/2026'])).toBe('mdy')
    expect(detectDateOrder(['01/02/2026'])).toBe('dmy')
  })
})

describe('importes', () => {
  it.each([
    ['-12,50', 'auto', -1250],
    ['12,50', 'auto', 1250],
    ['1.234,56', 'auto', 123456],
    ['1,234.56', 'auto', 123456],
    ['(12,50)', 'auto', -1250],
    ['12,50-', 'auto', -1250],
    ['12,50 EUR', 'auto', 1250],
    ['€ -3.5', 'auto', -350],
    ['−4,00', 'auto', -400],
    ['+7', 'auto', 700],
    ['1.234', 'auto', 123400],
    ['1.234', 'comma', 123400],
    ['1,234', 'dot', 123400],
    ['1\u00a0234,5', 'auto', 123450],
  ] as const)('%s (%s) → %d céntimos', (input, mode, expected) => {
    expect(parseAmountCell(input, mode)).toBe(expected)
  })
  it('con el separador forzado, más de 2 decimales no es un importe válido', () => {
    expect(parseAmountCell('1.234', 'dot')).toBeNull()
    expect(parseAmountCell('1,234', 'comma')).toBeNull()
  })
  it('celdas numéricas de Excel: el punto es decimal', () => {
    expect(parseAmountCell('1.23', 'auto', true)).toBe(123)
    expect(parseAmountCell('-12.5', 'auto', true)).toBe(-1250)
  })
  it.each(['', 'abc', '12,345', '1,2,3', '--5', '12.50.30'])('rechaza %j', (s) => {
    expect(parseAmountCell(s)).toBeNull()
  })
  it('no usa coma flotante: 0,1 + 0,2 no acumula error', () => {
    expect((parseAmountCell('0,10')! + parseAmountCell('0,20')!)).toBe(30)
    expect(parseAmountCell('4.35', 'dot')).toBe(435) // 4.35*100 = 434.99999… en flotante
    expect(parseAmountCell('1.15', 'dot')).toBe(115)
  })
})

describe('mapeo', () => {
  const rows = [
    ['Banco X – Extracto', '', '', ''],
    ['Fecha operación', 'Fecha valor', 'Concepto', 'Importe', 'Saldo'],
    ['01/03/2026', '02/03/2026', 'MERCADONA', '-45,10', '1.000,00'],
    ['02/03/2026', '02/03/2026', 'NÓMINA', '1.500,00', '2.500,00'],
  ]
  it('detecta la fila de cabecera tras un preámbulo', () => {
    expect(guessHeaderRow(rows)).toBe(1)
    expect(guessHeaderRow([['Fecha', 'Importe'], ['01/03/2026', '5']])).toBe(0)
  })
  it('propone fecha de operación, concepto e importe (nunca el saldo)', () => {
    const m = guessMapping(rows, 1)
    expect(m).toMatchObject({ date: 0, description: 2, amount: 3, amountMode: 'single', dateOrder: 'dmy' })
  })
  it('detecta cargo/abono separados', () => {
    const r = [['Fecha', 'Descripción', 'Cargo', 'Abono', 'Saldo'], ['01/03/2026', 'x', '5,00', '', '10']]
    expect(guessMapping(r, 0)).toMatchObject({ amountMode: 'split', debit: 2, credit: 3, description: 1 })
  })
  it('deduce por contenido cuando no hay cabecera', () => {
    const r = [['01/03/2026', 'Compra supermercado grande', '-45,10'], ['02/03/2026', 'Nómina marzo', '1.500,00']]
    expect(guessMapping(r, -1)).toMatchObject({ date: 0, description: 1, amount: 2 })
  })
  it('valida el mapeo', () => {
    expect(validateMapping(EMPTY_MAPPING)).toMatch(/fecha/)
    expect(validateMapping({ ...EMPTY_MAPPING, date: 0 })).toMatch(/importe/)
    expect(validateMapping({ ...EMPTY_MAPPING, date: 0, amount: 1 })).toBeNull()
    expect(validateMapping({ ...EMPTY_MAPPING, date: 0, amountMode: 'split' })).toMatch(/cargos/)
  })
})

describe('parseRows', () => {
  const base: ColumnMapping = { ...EMPTY_MAPPING, headerRow: 0, date: 0, description: 1, amount: 2 }
  const opts = { source: 'csv' as const, accountCurrency: 'EUR' }

  it('interpreta filas válidas y rechaza las que no tienen datos esenciales', () => {
    const r = parseRows(
      [
        ['Fecha', 'Concepto', 'Importe'],
        ['01/03/2026', 'Café', '-1,50'],
        ['', 'Sin fecha', '5'],
        ['02/03/2026', 'Sin importe', ''],
        ['31/02/2026', 'Fecha rara', '1'],
        ['03/03/2026', 'Importe raro', 'xx'],
        ['04/03/2026', 'Cero', '0,00'],
        ['', '', ''],
        ['05/03/2026', 'Ok', '10'],
      ],
      base,
      opts,
    )
    expect(r.map((x) => x.error)).toEqual([null, 'Falta la fecha', 'Falta el importe', 'Fecha no válida: «31/02/2026»', 'Importe no válido: «xx»', 'Importe cero', null])
    expect(r[0]).toMatchObject({ rowNumber: 2, date: '2026-03-01', cents: -150, description: 'Café' })
    expect(r.at(-1)!.rowNumber).toBe(9) // número de fila real del fichero
  })
  it('cargo/abono: gasto = −|cargo|, ingreso = +|abono|, ambos a la vez se rechaza', () => {
    const m: ColumnMapping = { ...base, amountMode: 'split', amount: null, debit: 2, credit: 3 }
    const r = parseRows(
      [['F', 'C', 'D', 'A'], ['01/03/2026', 'a', '5,00', ''], ['01/03/2026', 'b', '-7,00', ''], ['01/03/2026', 'c', '', '9,00'], ['01/03/2026', 'd', '1', '1']],
      m,
      opts,
    )
    expect(r.map((x) => x.cents)).toEqual([-500, -700, 900, null])
    expect(r[3]!.error).toMatch(/a la vez/)
  })
  it('invertir signo (tarjetas de crédito)', () => {
    const r = parseRows([['F', 'C', 'I'], ['01/03/2026', 'a', '5,00']], { ...base, invertSign: true }, opts)
    expect(r[0]!.cents).toBe(-500)
  })
  it('moneda distinta de la cuenta → rechazada', () => {
    const m = { ...base, currency: 3 }
    const r = parseRows([['F', 'C', 'I', 'M'], ['01/03/2026', 'a', '5', 'USD'], ['01/03/2026', 'b', '5', '€'], ['01/03/2026', 'c', '5', '']], m, opts)
    expect(r.map((x) => x.error)).toEqual(['Moneda USD distinta de la de la cuenta (EUR)', null, null])
  })
  it('une dos columnas de texto y recorta a 200', () => {
    const r = parseRows([['F', 'C', 'I', 'X'], ['01/03/2026', 'Tienda', '5', 'Madrid']], { ...base, description2: 3 }, opts)
    expect(r[0]!.description).toBe('Tienda · Madrid')
    const long = parseRows([['F', 'C', 'I'], ['01/03/2026', 'x'.repeat(500), '5']], base, opts)
    expect(long[0]!.description).toHaveLength(200)
  })
  it('xlsx: celdas numéricas con punto decimal', () => {
    const r = parseRows([['F', 'C', 'I'], ['2026-03-01', 'a', '1.23']], base, { ...opts, source: 'xlsx' })
    expect(r[0]!.cents).toBe(123)
  })
})

describe('normalización y huella', () => {
  it('normaliza acentos, mayúsculas y signos', () => {
    expect(normalizeDescription('  COMPRA  Café—Bar "Ñandú" 12/03 ')).toBe('compra cafe bar nandu 12 03')
  })
  it('la huella es estable, depende de la cuenta y de la ocurrencia', async () => {
    const base = fingerprintBase('2026-03-01', -150, 'Café  ÑAM')
    expect(base).toBe(fingerprintBase('2026-03-01', -150, 'cafe nam'))
    const a = await storedFingerprint('acc-1', base, 1)
    expect(a).toMatch(/^[0-9a-f]{32}#1$/)
    expect(a).toBe(await storedFingerprint('acc-1', base, 1))
    expect(a).not.toBe(await storedFingerprint('acc-2', base, 1))
    expect(a).not.toBe(await storedFingerprint('acc-1', base, 2))
    expect(a.length).toBeLessThanOrEqual(120)
  })
})

describe('revisión y duplicados', () => {
  const parsed = (items: [string, number, string][]) =>
    items.map(([date, cents, description], i) => ({ rowNumber: i + 2, date, cents, description, error: null }))
  const suggest = () => null
  const ex = (occurredOn: string, cents: number, description: string, importFingerprint: string | null = null): ExistingTx => ({ occurredOn, cents, description, importFingerprint })

  it('todo nuevo cuando no hay nada previo; incluye huellas distintas para filas idénticas del mismo extracto', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [],
      parsed: parsed([['2026-03-01', -150, 'Café'], ['2026-03-01', -150, 'Café'], ['2026-03-02', 1000, 'Nómina']]),
    })
    expect(r.map((x) => x.state)).toEqual(['new', 'new', 'new'])
    expect(r.every((x) => x.include)).toBe(true)
    expect(new Set(r.map((x) => x.fingerprint)).size).toBe(3)
    expect(r.map((x) => x.type)).toEqual(['expense', 'expense', 'income'])
  })
  it('duplicado exacto con descripción normalizada, excluido por defecto', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [ex('2026-03-01', -150, 'CAFÉ')],
      parsed: parsed([['2026-03-01', -150, 'cafe']]),
    })
    expect(r[0]).toMatchObject({ state: 'duplicate', include: false, fingerprint: '' })
    expect(r[0]!.match).toEqual({ date: '2026-03-01', description: 'CAFÉ' })
  })
  it('cuenta ocurrencias: 2 filas iguales con 1 existente → 1 duplicada y 1 nueva', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [ex('2026-03-01', -150, 'Café')],
      parsed: parsed([['2026-03-01', -150, 'Café'], ['2026-03-01', -150, 'Café']]),
    })
    expect(r.map((x) => x.state)).toEqual(['duplicate', 'new'])
  })
  it('reimportar el mismo extracto: todo duplicado', async () => {
    const items: [string, number, string][] = [['2026-03-01', -150, 'Café'], ['2026-03-01', -150, 'Café'], ['2026-03-02', 5000, 'Nómina']]
    const first = await buildReview({ accountId: 'a', suggest, existing: [], parsed: parsed(items) })
    const existing = first.map((x) => ex(x.date, x.cents, x.description, x.fingerprint))
    const second = await buildReview({ accountId: 'a', suggest, existing, parsed: parsed(items) })
    expect(second.map((x) => x.state)).toEqual(['duplicate', 'duplicate', 'duplicate'])
  })
  it('posible duplicado: mismo día e importe con otra descripción; cada existente se usa una sola vez', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [ex('2026-03-01', -450, 'café manual')],
      parsed: parsed([['2026-03-01', -450, 'CAFETERIA LUNA'], ['2026-03-01', -450, 'OTRO BAR']]),
    })
    expect(r.map((x) => x.state)).toEqual(['possible', 'new'])
    expect(r[0]).toMatchObject({ include: false, reason: expect.stringContaining('Mismo día') })
  })
  it('no confunde ingreso con gasto del mismo importe', async () => {
    const r = await buildReview({ accountId: 'a', suggest, existing: [ex('2026-03-01', 450, 'x')], parsed: parsed([['2026-03-01', -450, 'x']]) })
    expect(r[0]!.state).toBe('new')
  })
  it('si se borró a mano la 1.ª de dos filas idénticas: una es duplicado y la otra nueva con la huella #1 libre', async () => {
    const base = fingerprintBase('2026-03-01', -150, 'Café')
    const second = await storedFingerprint('a', base, 2)
    const r = await buildReview({
      accountId: 'a', suggest, existing: [ex('2026-03-01', -150, 'Café editado', second)],
      parsed: parsed([['2026-03-01', -150, 'Café'], ['2026-03-01', -150, 'Café']]),
    })
    expect(r.map((x) => x.state).sort()).toEqual(['duplicate', 'new'])
    expect(r.find((x) => x.state === 'new')!.fingerprint).toBe(await storedFingerprint('a', base, 1))
  })
  it('las filas con error pasan como rechazadas con su motivo', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [],
      parsed: [{ rowNumber: 7, date: null, cents: 100, description: 'x', error: 'Falta la fecha' }],
    })
    expect(r[0]).toMatchObject({ state: 'rejected', include: false, reason: 'Falta la fecha', rowNumber: 7 })
  })

  it('payload: separa importadas, duplicadas/excluidas y rechazadas; duplicado forzado sin huella', async () => {
    const r = await buildReview({
      accountId: 'a', suggest, existing: [ex('2026-03-01', -150, 'Café')],
      parsed: [
        ...parsed([['2026-03-01', -150, 'Café'], ['2026-03-02', 1234, 'Bizum'], ['2026-03-03', -99, 'Pan']]),
        { rowNumber: 9, date: null, cents: null, description: 'Total', error: 'Falta la fecha' },
      ],
    })
    r[2]!.include = false // excluido a mano
    let p = buildPayload(r)
    expect(p.rows).toEqual([expect.objectContaining({ row: 3, type: 'income', amount: '12.34', category_id: null })])
    expect(p.skipped.map((s) => [s.row, s.status, s.reason])).toEqual([
      [2, 'duplicate', 'Ya existe un movimiento igual en esta cuenta'],
      [4, 'rejected', 'Excluido manualmente'],
      [9, 'rejected', 'Falta la fecha'],
    ])
    r[0]!.include = true // forzar el duplicado
    p = buildPayload(r)
    expect(p.rows.find((x) => x.row === 2)).toMatchObject({ type: 'expense', amount: '1.50', fingerprint: null })
  })
})

describe('sugerencia de categorías', () => {
  const cats = [
    { id: 'super', kind: 'expense' as const, isArchived: false },
    { id: 'ocio', kind: 'expense' as const, isArchived: false },
    { id: 'viejo', kind: 'expense' as const, isArchived: true },
    { id: 'nomina', kind: 'income' as const, isArchived: false },
  ]
  const history = [
    { description: 'MERCADONA 0123 MURCIA', type: 'expense' as const, categoryId: 'super' },
    { description: 'Mercadona Murcia', type: 'expense' as const, categoryId: 'super' },
    { description: 'Cine Rex', type: 'expense' as const, categoryId: 'ocio' },
    { description: 'Tienda antigua', type: 'expense' as const, categoryId: 'viejo' },
    { description: 'Nómina empresa', type: 'income' as const, categoryId: 'nomina' },
    { description: 'Mercadona devolución', type: 'income' as const, categoryId: 'super' }, // tipo no coincide: se ignora
  ]
  const s = buildSuggester(history, cats)
  it('coincidencia exacta normalizada y por palabra distintiva', () => {
    expect(s('mercadona murcia', 'expense')).toBe('super')
    expect(s('COMPRA MERCADONA 9988 ALICANTE', 'expense')).toBe('super')
    expect(s('Cine Rex entradas', 'expense')).toBe('ocio')
  })
  it('respeta el tipo, ignora archivadas y no inventa', () => {
    expect(s('mercadona', 'income')).toBeNull()
    expect(s('tienda antigua', 'expense')).toBeNull()
    expect(s('xyz desconocido', 'expense')).toBeNull()
    expect(s('', 'expense')).toBeNull()
  })
})

describe('reimportar tras editar la descripción', () => {
  it('detecta por huella la fila ya importada aunque su texto se editara', async () => {
    const items = [{ rowNumber: 2, date: '2026-03-01', cents: -1091, description: 'Spotify', error: null }]
    const first = await buildReview({ accountId: 'a', suggest: () => null, existing: [], parsed: items })
    const existing: ExistingTx[] = [{ occurredOn: '2026-03-01', cents: -1091, description: 'Spotify Premium', importFingerprint: first[0]!.fingerprint }]
    const again = await buildReview({ accountId: 'a', suggest: () => null, existing, parsed: items })
    expect(again[0]).toMatchObject({ state: 'duplicate', include: false })
    expect(again[0]!.match?.description).toBe('Spotify Premium')
  })
})
