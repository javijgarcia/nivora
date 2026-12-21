import { unzipSync } from 'fflate'
import { ImportFileError, MAX_CELL_CHARS, MAX_COLS, MAX_ROWS, MAX_XLSX_UNZIPPED_BYTES, type RawTable } from './limits'

/**
 * Lector mínimo de .xlsx (Office Open XML). Un .xlsx es un ZIP con XML:
 *   xl/workbook.xml · xl/_rels/workbook.xml.rels · xl/sharedStrings.xml · xl/styles.xml · xl/worksheets/*.xml
 *
 * Por qué propio y no SheetJS: el paquete `xlsx` de npm está abandonado (0.18.5) con
 * vulnerabilidades conocidas. Aquí solo hace falta leer valores, no fórmulas ni macros.
 * Las celdas de fecha se convierten a ISO (AAAA-MM-DD); los números salen con punto decimal.
 */

const td = new TextDecoder('utf-8')

function entities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] ?? ''
  })
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)
  return m ? entities(m[1]!) : undefined
}

/** Texto de <si> / <is>: concatena todos los <t> (también los de texto enriquecido <r>), ignora fonéticos <rPh>. */
function richText(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  let out = ''
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean))) out += entities(m[1] ?? '')
  return out
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return []
  const out: string[] = []
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) out.push(richText(m[1] ?? ''))
  return out
}

const BUILTIN_DATE_FMT = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

function isDateFormatCode(code: string): boolean {
  // quita literales entre comillas, corchetes ([Red], [$-409]) y escapes
  const stripped = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '')
  return /[dmyhs]/i.test(stripped)
}

/** Índices de estilo (cellXfs) que representan fechas. */
function parseDateStyles(xml: string | undefined): Set<number> {
  const result = new Set<number>()
  if (!xml) return result
  const custom = new Map<number, string>()
  const fmts = /<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(xml)?.[1] ?? ''
  const fre = /<numFmt\b[^>]*\/?>/g
  let m: RegExpExecArray | null
  while ((m = fre.exec(fmts))) {
    const id = Number(attr(m[0], 'numFmtId'))
    const code = attr(m[0], 'formatCode')
    if (Number.isFinite(id) && code !== undefined) custom.set(id, code)
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? ''
  const xre = /<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g
  let idx = 0
  while ((m = xre.exec(xfs))) {
    const id = Number(attr(m[0], 'numFmtId') ?? 0)
    const code = custom.get(id)
    if (code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FMT.has(id)) result.add(idx)
    idx++
  }
  return result
}

/** Número de serie de Excel (sistema 1900, con el error del 29-feb-1900) → AAAA-MM-DD. */
export function excelSerialToISO(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null
  const days = Math.floor(serial)
  if (!date1904 && days === 60) return null // 29/02/1900 no existe (error heredado de Lotus 1-2-3)
  // Hasta el 28/02/1900 el serial 1 = 01/01/1900; desde el 01/03/1900 hay que compensar el día fantasma.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)
  const ms = epoch + days * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

/** "A", "B", …, "AA" → índice 0-based */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref.toUpperCase())?.[0] ?? ''
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function numberToText(raw: string): string {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  // evita notación científica y ruido binario (0.1+0.2): 10 decimales máx. y sin ceros finales
  const s = n.toFixed(10).replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

function parseSheet(xml: string, shared: string[], dateStyles: Set<number>, date1904: boolean): string[][] {
  const rows: string[][] = []
  const rre = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
  let rm: RegExpExecArray | null
  let lastRow = 0
  while ((rm = rre.exec(xml))) {
    const rowNum = Number(attr(rm[1] ?? '', 'r') ?? lastRow + 1)
    lastRow = rowNum
    if (rowNum > MAX_ROWS + 60) throw new ImportFileError(`La hoja tiene más de ${MAX_ROWS} filas. Divídela en varias.`)
    const body = rm[2] ?? ''
    const cells: string[] = []
    const cre = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cm: RegExpExecArray | null
    let nextCol = 0
    while ((cm = cre.exec(body))) {
      const tag = cm[1] ?? ''
      const ref = attr(tag, 'r')
      const col = ref ? colIndex(ref) : nextCol
      nextCol = col + 1
      if (col < 0 || col >= MAX_COLS) {
        if (col >= MAX_COLS) throw new ImportFileError(`La hoja tiene más de ${MAX_COLS} columnas.`)
        continue
      }
      const inner = cm[2] ?? ''
      const t = attr(tag, 't')
      const s = Number(attr(tag, 's') ?? 0)
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let value = ''
      if (t === 's') value = shared[Number(v)] ?? ''
      else if (t === 'inlineStr') value = richText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '')
      else if (t === 'str') value = entities(v ?? '')
      else if (t === 'b') value = v === '1' ? 'TRUE' : 'FALSE'
      else if (t === 'e') value = ''
      else if (v !== undefined && v !== '') {
        value = dateStyles.has(s) ? (excelSerialToISO(Number(v), date1904) ?? numberToText(v)) : numberToText(v)
      }
      if (value.length > MAX_CELL_CHARS) throw new ImportFileError('Hay una celda demasiado larga; el fichero no parece un extracto.')
      while (cells.length < col) cells.push('')
      cells[col] = value.trim()
    }
    while (rows.length < rowNum - 1) rows.push([])
    rows[rowNum - 1] = cells
  }
  return rows.filter((r) => r.some((c) => c !== ''))
}

function resolvePath(target: string): string {
  return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
}

/** Lee la hoja `sheetIndex` (por defecto, la primera con datos) de un .xlsx. */
export function readXlsx(buf: ArrayBuffer, sheetIndex?: number): RawTable {
  let files: Record<string, Uint8Array>
  let total = 0
  try {
    files = unzipSync(new Uint8Array(buf), {
      filter: (f) => {
        total += f.originalSize
        if (total > MAX_XLSX_UNZIPPED_BYTES) throw new ImportFileError('El Excel es demasiado grande una vez descomprimido.')
        return /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(f.name)
      },
    })
  } catch (e) {
    if (e instanceof ImportFileError) throw e
    throw new ImportFileError('No se pudo abrir el Excel. ¿Es un .xlsx válido? (el formato antiguo .xls no está soportado: guárdalo como .xlsx o CSV).')
  }
  const text = (name: string) => (files[name] ? td.decode(files[name]) : undefined)

  const workbook = text('xl/workbook.xml')
  if (!workbook) throw new ImportFileError('El fichero no parece un Excel (.xlsx) válido.')
  const rels = text('xl/_rels/workbook.xml.rels') ?? ''
  const relTarget = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) relTarget.set(id, resolvePath(target))
  }
  const sheets: { name: string; path: string }[] = []
  for (const m of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = attr(m[0], 'name') ?? `Hoja ${sheets.length + 1}`
    const rid = /\sr:id="([^"]*)"/.exec(m[0])?.[1]
    const path = rid ? relTarget.get(rid) : undefined
    if (path) sheets.push({ name, path })
  }
  if (sheets.length === 0) throw new ImportFileError('El Excel no tiene hojas con datos.')

  const date1904 = /<workbookPr\b[^>]*date1904="(?:1|true)"/.test(workbook)
  const shared = parseSharedStrings(text('xl/sharedStrings.xml'))
  const dateStyles = parseDateStyles(text('xl/styles.xml'))

  const readSheet = (i: number) => {
    const sheet = sheets[i]
    const xml = sheet ? text(sheet.path) : undefined
    return xml ? parseSheet(xml, shared, dateStyles, date1904) : []
  }

  let index = sheetIndex ?? 0
  let rows = readSheet(index)
  if (sheetIndex === undefined && rows.length === 0) {
    for (let i = 1; i < sheets.length && rows.length === 0; i++) {
      rows = readSheet(i)
      index = i
    }
  }
  return { source: 'xlsx', rows, sheets: sheets.map((s) => s.name), sheetIndex: index }
}
