import { readCsv } from './csv'
import { ImportFileError, MAX_FILE_BYTES, type RawTable } from './limits'
import { readXlsx } from './xlsx'

/** Lee un CSV/TSV/TXT o .xlsx en el navegador. El fichero no sale del dispositivo. */
export async function readImportFile(file: File, sheetIndex?: number): Promise<RawTable> {
  if (file.size === 0) throw new ImportFileError('El fichero está vacío.')
  if (file.size > MAX_FILE_BYTES) throw new ImportFileError('El fichero pesa más de 5 MB. Divídelo en varios.')
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 8))
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0
  const name = file.name.toLowerCase()

  if (isOle || name.endsWith('.xls')) {
    throw new ImportFileError('El formato antiguo .xls no está soportado. Ábrelo y guárdalo como .xlsx o como CSV.')
  }
  if (isZip || name.endsWith('.xlsx')) {
    const t = readXlsx(buf, sheetIndex)
    if (t.rows.length === 0) throw new ImportFileError('La hoja seleccionada no tiene datos.')
    return t
  }
  const t = readCsv(buf)
  if (t.rows.length === 0) throw new ImportFileError('No se encontraron filas en el fichero.')
  return t
}
