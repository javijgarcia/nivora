import { normalizeDescription, type ColumnMapping } from '@/lib/import/parse'

const KEY = 'nivora.import.mappings.v1'
const MAX_SAVED = 12

/** Firma de un formato bancario: los títulos de columna de la cabecera. */
export function headerSignature(rows: string[][], headerRow: number): string | null {
  if (headerRow < 0) return null
  const h = (rows[headerRow] ?? []).map((c) => normalizeDescription(c)).join('|')
  return h.replace(/\|/g, '') === '' ? null : h
}

function read(): Record<string, ColumnMapping> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, ColumnMapping>) : {}
  } catch {
    return {}
  }
}

/** Mapeo recordado para este mismo formato de extracto (comodidad por dispositivo; si falla, no pasa nada). */
export function loadSavedMapping(sig: string | null, headerRow: number): ColumnMapping | null {
  if (!sig) return null
  const m = read()[sig]
  return m && typeof m === 'object' && 'amountMode' in m ? { ...m, headerRow } : null
}

export function saveMapping(sig: string | null, mapping: ColumnMapping): void {
  if (!sig) return
  try {
    const all = read()
    delete all[sig]
    const next = { ...all, [sig]: mapping }
    const keys = Object.keys(next)
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SAVED))) delete next[k]
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* almacenamiento no disponible: se ignora */
  }
}
