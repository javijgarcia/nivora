/** Límites de seguridad de la importación (evitan bloquear el navegador con ficheros enormes o maliciosos). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MAX_ROWS = 5000
export const MAX_COLS = 60
export const MAX_CELL_CHARS = 2000
/** Tamaño máximo descomprimido del .xlsx (protege frente a «zip bombs»). */
export const MAX_XLSX_UNZIPPED_BYTES = 40 * 1024 * 1024

export class ImportFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportFileError'
  }
}

/** Tabla cruda leída de un fichero: sin interpretar nada todavía. */
export interface RawTable {
  source: 'csv' | 'xlsx'
  rows: string[][]
  /** Solo CSV */
  delimiter?: string
  /** Solo XLSX: nombres de hojas y la que se ha leído */
  sheets?: string[]
  sheetIndex?: number
}
