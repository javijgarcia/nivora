import { ImportFileError, MAX_CELL_CHARS, MAX_COLS, MAX_ROWS, type RawTable } from './limits'

/** Decodifica bytes a texto: BOM UTF-16/UTF-8, UTF-8 estricto y, si falla, Windows-1252 (típico de bancos españoles). */
export function decodeText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const CANDIDATES = [';', ',', '\t', '|'] as const

/** Cuenta separadores fuera de comillas en una línea. */
function countOutsideQuotes(line: string, sep: string): number {
  let inQ = false
  let n = 0
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') inQ = !inQ
    else if (!inQ && c === sep) n++
  }
  return n
}

/**
 * Detecta el separador. Gana el que da un número de columnas estable en más líneas
 * (una coma decimal dentro de "1,5" no engaña: se pondera por consistencia).
 */
export function detectDelimiter(text: string): string {
  const sepLine = /^sep=(.)\r?\n/i.exec(text)
  if (sepLine?.[1]) return sepLine[1]
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 30)
  let best = ','
  let bestScore = 0
  for (const sep of CANDIDATES) {
    const counts = lines.map((l) => countOutsideQuotes(l, sep))
    const freq = new Map<number, number>()
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1)
    let mode = 0
    let modeLines = 0
    for (const [c, f] of freq) {
      if (f > modeLines || (f === modeLines && c > mode)) {
        mode = c
        modeLines = f
      }
    }
    const score = modeLines * (1 + Math.min(mode, 10) / 20)
    if (score > bestScore) {
      bestScore = score
      best = sep
    }
  }
  return best
}

/** Analizador CSV (RFC 4180): comillas, comillas escapadas ("") y saltos de línea dentro de campos. */
export function parseCsvText(text: string, delimiter: string): string[][] {
  text = text.replace(/^sep=.\r?\n/i, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQ = false
  let i = 0
  const n = text.length

  const pushCell = () => {
    if (cell.length > MAX_CELL_CHARS) throw new ImportFileError('Hay una celda demasiado larga; el fichero no parece un extracto.')
    row.push(cell)
    if (row.length > MAX_COLS) throw new ImportFileError(`El fichero tiene más de ${MAX_COLS} columnas.`)
    cell = ''
  }
  const pushRow = () => {
    pushCell()
    if (row.some((c) => c.trim() !== '')) rows.push(row)
    if (rows.length > MAX_ROWS + 50) throw new ImportFileError(`El fichero tiene más de ${MAX_ROWS} filas. Divídelo en varios.`)
    row = []
  }

  while (i < n) {
    const c = text[i]!
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQ = false
      } else {
        cell += c
      }
      i++
      continue
    }
    if (c === '"' && cell === '') {
      inQ = true
    } else if (c === delimiter) {
      pushCell()
    } else if (c === '\r') {
      if (text[i + 1] === '\n') i++
      pushRow()
    } else if (c === '\n') {
      pushRow()
    } else {
      cell += c
    }
    i++
  }
  if (inQ) throw new ImportFileError('El CSV tiene unas comillas sin cerrar.')
  if (cell !== '' || row.length > 0) pushRow()
  return rows
}

export function readCsv(buf: ArrayBuffer): RawTable {
  const text = decodeText(buf)
  const delimiter = detectDelimiter(text)
  const rows = parseCsvText(text, delimiter).map((r) => r.map((c) => c.trim()))
  return { source: 'csv', rows, delimiter }
}
