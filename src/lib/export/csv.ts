import { centsToDecimalString } from '@/lib/money'

/** Celdas tipadas: así CSV y Excel representan igual cada dato (importes, fechas, números, texto). */
export interface Money { kind: 'money'; cents: number }
export interface DateCell { kind: 'date'; iso: string }
export type Cell = string | number | boolean | null | undefined | Money | DateCell
export interface Table { name: string; headers: string[]; rows: Cell[][] }

export const money = (cents: number): Money => ({ kind: 'money', cents })
export const date = (iso: string | null | undefined): DateCell | null => (iso ? { kind: 'date', iso } : null)
export const isMoney = (c: Cell): c is Money => typeof c === 'object' && c !== null && (c as Money).kind === 'money'
export const isDate = (c: Cell): c is DateCell => typeof c === 'object' && c !== null && (c as DateCell).kind === 'date'

/**
 * Texto que Excel/Sheets interpretaría como fórmula (= + - @ o tabulador/retorno al inicio).
 * Se neutraliza con un apóstrofo para evitar «inyección de fórmulas» al abrir el archivo.
 * Solo afecta a TEXTO; los importes y números van como valores numéricos y no se tocan.
 */
export function neutralizeFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

const SEP = ';' // Excel en español abre bien «;» con coma decimal
function cellToCsv(c: Cell): string {
  let s: string
  if (c === null || c === undefined) s = ''
  else if (isMoney(c)) s = centsToDecimalString(c.cents).replace('.', ',')
  else if (isDate(c)) s = c.iso
  else if (typeof c === 'number') s = String(c).replace('.', ',')
  else if (typeof c === 'boolean') s = c ? 'Sí' : 'No'
  else s = neutralizeFormula(c)
  return /[";\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV en UTF-8 con BOM (Excel lo abre con tildes bien), separador «;», decimales con coma, fechas ISO. */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers.map(cellToCsv).join(SEP), ...rows.map((r) => r.map(cellToCsv).join(SEP))]
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
