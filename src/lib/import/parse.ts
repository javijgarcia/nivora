import { MAX_CENTS, parseAmountToCents } from '@/lib/money'
import { isValidISODate } from '@/lib/dates'

export type DateOrder = 'dmy' | 'mdy'
export type DecimalMode = 'auto' | 'comma' | 'dot'

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** minúsculas, sin acentos, solo letras/números y espacios simples. */
export function normalizeDescription(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8,
  sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
}

function iso(y: number, m: number, d: number): string | null {
  if (y < 1970 || y > 2100) return null
  const s = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return isValidISODate(s) ? s : null
}

/** Soporta 2026-03-05 · 05/03/2026 · 5-3-26 · 05.03.2026 · 20260305 · «5 mar 2026» · «05-Mar-2026» y cualquiera de ellos seguido de hora. */
export function parseDateCell(input: string, order: DateOrder = 'dmy'): string | null {
  const s = input.trim()
  if (!s) return null
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s,].*)?$/.exec(s)
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!)
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T\s,].*)?$/.exec(s)
  if (m) {
    const a = +m[1]!
    const b = +m[2]!
    let y = +m[3]!
    if (m[3]!.length === 2) y += 2000
    return order === 'dmy' ? iso(y, b, a) : iso(y, a, b)
  }
  m = /^(19\d{2}|20\d{2})(\d{2})(\d{2})$/.exec(s)
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!)
  m = /^(\d{1,2})[\s\-/.]+([A-Za-zÁÉÍÓÚáéíóú]{3,})\.?[\s\-/.,]+(\d{4}|\d{2})(?:[T\s,].*)?$/.exec(s)
  if (m) {
    const mon = MONTHS[normalizeDescription(m[2]!).slice(0, 3)]
    let y = +m[3]!
    if (m[3]!.length === 2) y += 2000
    return mon ? iso(y, mon, +m[1]!) : null
  }
  return null
}

/** Si alguna fecha tiene un «mes» >12 en la primera parte → d/m; si en la segunda → m/d. */
export function detectDateOrder(samples: string[]): DateOrder {
  let dmy = 0
  let mdy = 0
  for (const s of samples) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(s.trim())
    if (!m) continue
    if (+m[1]! > 12) dmy++
    else if (+m[2]! > 12) mdy++
  }
  return mdy > dmy ? 'mdy' : 'dmy'
}

// ---------------------------------------------------------------------------
// Importes
// ---------------------------------------------------------------------------

/**
 * Importe de una celda → céntimos CON signo. null = no válido.
 * Acepta «-12,50» · «(12,50)» · «12,50-» · «1.234,56» · «1,234.56» · «12,50 EUR» · «€ 12.5».
 * `decimal` fuerza el separador decimal cuando el formato es ambiguo («1.234»).
 */
export function parseAmountCell(input: string, decimal: DecimalMode = 'auto', numericCell = false): number | null {
  let s = input.replace(/[\u00a0\u202f]/g, ' ').trim()
  if (!s) return null
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1).trim()
  }
  if (/[-−]$/.test(s)) {
    negative = !negative
    s = s.slice(0, -1).trim()
  }
  s = s.replace(/\b(?:EUR|USD|GBP|€|\$|£)\b|[€$£]/gi, '').trim()

  if (decimal === 'comma') s = s.replace(/\./g, '').replace(',', '.')
  else if (decimal === 'dot') s = s.replace(/,/g, '')
  else if (numericCell && /^[-+]?\d+(\.\d+)?$/.test(s)) {
    // número de una celda de Excel: el punto es siempre decimal
  } else {
    const cents = parseAmountToCents(s)
    if (cents === null) return null
    return negative ? -Math.abs(cents) : cents
  }

  const m = /^([-+−])?(\d+)(?:\.(\d{1,2}))?$/.exec(s.replace(/\s/g, ''))
  if (!m) return null
  const cents = Number(m[2]) * 100 + Number(((m[3] ?? '') + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null
  const neg = negative !== (m[1] === '-' || m[1] === '−')
  return neg ? -cents : cents
}

// ---------------------------------------------------------------------------
// Mapeo de columnas
// ---------------------------------------------------------------------------

export interface ColumnMapping {
  /** Índice (0-based) de la fila de cabecera; -1 si el fichero no tiene cabecera. */
  headerRow: number
  date: number | null
  description: number | null
  /** Segunda columna de texto opcional (p. ej. «Concepto» + «Movimiento»), se concatena. */
  description2: number | null
  amountMode: 'single' | 'split'
  amount: number | null
  debit: number | null
  credit: number | null
  currency: number | null
  dateOrder: DateOrder
  decimal: DecimalMode
  /** Extractos de tarjeta de crédito: los gastos vienen en positivo. */
  invertSign: boolean
}

export const EMPTY_MAPPING: ColumnMapping = {
  headerRow: 0,
  date: null,
  description: null,
  description2: null,
  amountMode: 'single',
  amount: null,
  debit: null,
  credit: null,
  currency: null,
  dateOrder: 'dmy',
  decimal: 'auto',
  invertSign: false,
}

const nonEmpty = (r: string[]) => r.filter((c) => c.trim() !== '').length

/** Primera fila «de títulos»: ≥2 celdas, todas texto (ni fechas ni importes) y seguida de una fila con datos. */
export function guessHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length - 1, 30)
  for (let i = 0; i < limit; i++) {
    const r = rows[i]!
    const filled = r.filter((c) => c.trim() !== '')
    if (filled.length < 2) continue
    const allText = filled.every((c) => parseDateCell(c) === null && parseAmountCell(c) === null)
    if (allText && nonEmpty(rows[i + 1] ?? []) >= Math.max(2, filled.length - 2)) return i
  }
  return 0
}

type Matcher = RegExp[]
const H = {
  date: [/^fecha (de )?(la )?operacion/, /^f\.? ?operacion/, /^fecha (de )?(contabilizacion|cargo)/, /^fecha$/, /^date$/, /^fecha/, /date/, /^f\.? ?valor/],
  description: [/^concepto/, /^descripcion/, /descripcion/, /concepto/, /^detalle/, /^description/, /^memo/, /^movimiento$/, /beneficiario|comercio|referencia/],
  amount: [/^importe$/, /^importe \(/, /^importe/, /^amount/, /^cantidad/, /^monto/, /^valor$/],
  debit: [/cargo|debe|debito|debit|salida|gasto|retirada/],
  credit: [/abono|haber|credito|credit|entrada|ingreso|deposito/],
  currency: [/^moneda|divisa|currency|^cur$|^ccy$/],
  balance: [/saldo|balance/],
} satisfies Record<string, Matcher>

function findColumn(headers: string[], patterns: Matcher, exclude: Set<number>): number | null {
  const norm = headers.map((h) => normalizeDescription(h))
  for (const re of patterns) {
    const i = norm.findIndex((h, idx) => h !== '' && !exclude.has(idx) && re.test(h))
    if (i !== -1) return i
  }
  return null
}

/** Propone un mapeo a partir de los títulos y de unas filas de muestra. El usuario siempre puede cambiarlo. */
export function guessMapping(rows: string[][], headerRow: number): ColumnMapping {
  const headers = headerRow >= 0 ? (rows[headerRow] ?? []) : []
  const data = rows.slice(headerRow + 1, headerRow + 41)
  const used = new Set<number>()
  const balance = new Set<number>()
  headers.forEach((h, i) => {
    if (H.balance.some((re) => re.test(normalizeDescription(h)))) balance.add(i)
  })
  const pick = (p: Matcher) => {
    const i = findColumn(headers, p, new Set([...used, ...balance]))
    if (i !== null) used.add(i)
    return i
  }

  const m: ColumnMapping = { ...EMPTY_MAPPING, headerRow }
  m.date = pick(H.date)
  m.description = pick(H.description)
  m.amount = pick(H.amount)
  m.debit = pick(H.debit)
  m.credit = pick(H.credit)
  m.currency = pick(H.currency)

  if (m.amount === null && m.debit !== null && m.credit !== null) m.amountMode = 'split'
  else {
    m.amountMode = 'single'
    if (m.amount === null && (m.debit !== null || m.credit !== null)) m.amount = m.debit ?? m.credit
    m.debit = null
    m.credit = null
  }

  // Sin cabecera reconocible: deducir por el contenido de las columnas
  const cols = Math.max(0, ...rows.slice(0, 40).map((r) => r.length))
  const colValues = (c: number) => data.map((r) => r[c] ?? '').filter((v) => v !== '')
  if (m.date === null) {
    for (let c = 0; c < cols; c++) {
      const v = colValues(c)
      if (v.length > 0 && v.filter((x) => parseDateCell(x) !== null).length / v.length >= 0.8) {
        m.date = c
        break
      }
    }
  }
  if (m.amount === null && m.amountMode === 'single') {
    for (let c = cols - 1; c >= 0; c--) {
      if (c === m.date || balance.has(c) || used.has(c)) continue
      const v = colValues(c)
      if (v.length > 0 && v.filter((x) => parseAmountCell(x) !== null && parseDateCell(x) === null).length / v.length >= 0.8) {
        m.amount = c
        break
      }
    }
  }
  if (m.description === null) {
    let best = -1
    let bestLen = 0
    for (let c = 0; c < cols; c++) {
      if (c === m.date || c === m.amount || c === m.debit || c === m.credit || c === m.currency || balance.has(c)) continue
      const v = colValues(c)
      const avg = v.length ? v.reduce((a, x) => a + x.length, 0) / v.length : 0
      if (avg > bestLen) {
        bestLen = avg
        best = c
      }
    }
    if (best !== -1) m.description = best
  }

  m.dateOrder = detectDateOrder(m.date !== null ? colValues(m.date) : [])
  return m
}

// ---------------------------------------------------------------------------
// Filas interpretadas
// ---------------------------------------------------------------------------

export interface ParsedRow {
  /** Nº de fila en el fichero (1-based, como lo ve la persona en Excel). */
  rowNumber: number
  date: string | null
  /** Céntimos con signo (+ ingreso, − gasto). */
  cents: number | null
  description: string
  error: string | null
}

export function validateMapping(m: ColumnMapping): string | null {
  if (m.date === null) return 'Indica qué columna contiene la fecha.'
  if (m.amountMode === 'single' && m.amount === null) return 'Indica qué columna contiene el importe.'
  if (m.amountMode === 'split' && m.debit === null && m.credit === null) return 'Indica la columna de cargos o la de abonos.'
  return null
}

export function parseRows(
  rows: string[][],
  m: ColumnMapping,
  opts: { source: 'csv' | 'xlsx'; accountCurrency: string },
): ParsedRow[] {
  const out: ParsedRow[] = []
  const start = m.headerRow + 1
  for (let i = start; i < rows.length; i++) {
    const r = rows[i] ?? []
    if (r.every((c) => c.trim() === '')) continue
    const cell = (c: number | null) => (c === null ? '' : (r[c] ?? '').trim())
    const numeric = opts.source === 'xlsx'
    const row: ParsedRow = { rowNumber: i + 1, date: null, cents: null, description: '', error: null }

    const rawDate = cell(m.date)
    row.date = parseDateCell(rawDate, m.dateOrder)
    row.description = [cell(m.description), cell(m.description2)].filter(Boolean).join(' · ').replace(/\s+/g, ' ').slice(0, 200)

    const fail = (msg: string) => {
      row.error ??= msg
    }
    if (!rawDate) fail('Falta la fecha')
    else if (!row.date) fail(`Fecha no válida: «${rawDate.slice(0, 30)}»`)

    if (m.amountMode === 'single') {
      const raw = cell(m.amount)
      if (!raw) fail('Falta el importe')
      else {
        const c = parseAmountCell(raw, m.decimal, numeric)
        if (c === null) fail(`Importe no válido: «${raw.slice(0, 30)}»`)
        else row.cents = m.invertSign ? -c : c
      }
    } else {
      const rawD = cell(m.debit)
      const rawC = cell(m.credit)
      const d = rawD ? parseAmountCell(rawD, m.decimal, numeric) : 0
      const c = rawC ? parseAmountCell(rawC, m.decimal, numeric) : 0
      if (!rawD && !rawC) fail('Falta el importe')
      else if (d === null) fail(`Cargo no válido: «${rawD.slice(0, 30)}»`)
      else if (c === null) fail(`Abono no válido: «${rawC.slice(0, 30)}»`)
      else if (d !== 0 && c !== 0) fail('Tiene cargo y abono a la vez')
      else row.cents = Math.abs(c) - Math.abs(d)
    }
    if (row.cents === 0) {
      row.cents = null
      fail('Importe cero')
    }

    if (m.currency !== null) {
      const cur = cell(m.currency).toUpperCase().replace('€', 'EUR')
      if (cur && cur !== opts.accountCurrency) fail(`Moneda ${cur.slice(0, 6)} distinta de la de la cuenta (${opts.accountCurrency})`)
    }
    out.push(row)
  }
  return out
}
