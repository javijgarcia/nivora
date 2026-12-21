import { centsToDecimalString } from '@/lib/money'
import { normalizeDescription, type ParsedRow } from './parse'

export type ReviewState = 'new' | 'duplicate' | 'possible' | 'rejected'

export interface ExistingTx {
  occurredOn: string
  /** Céntimos con signo (+ ingreso, − gasto, traspaso según dirección). */
  cents: number
  description: string
  importFingerprint: string | null
}

export interface HistoryTx {
  description: string
  type: 'income' | 'expense'
  categoryId: string
}

export interface CategoryLite {
  id: string
  kind: 'income' | 'expense'
  isArchived: boolean
}

export interface ReviewRow {
  /** Identificador estable dentro de la revisión. */
  key: number
  rowNumber: number
  date: string
  cents: number
  type: 'income' | 'expense'
  description: string
  categoryId: string | null
  suggestedCategoryId: string | null
  state: ReviewState
  include: boolean
  fingerprint: string
  match: { date: string; description: string } | null
  reason: string | null
}

/** Clave canónica de un movimiento (sin cuenta: se añade al calcular la huella). */
export function fingerprintBase(date: string, cents: number, description: string): string {
  return `${date}|${cents}|${normalizeDescription(description)}`
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Huella almacenada: sha256(cuenta|fecha|importe|descripción normalizada) (32 hex) + «#n» de ocurrencia. */
export async function storedFingerprint(accountId: string, base: string, occurrence: number): Promise<string> {
  return `${(await sha256Hex(`${accountId}|${base}`)).slice(0, 32)}#${occurrence}`
}

// ---------------------------------------------------------------------------
// Sugerencia de categorías (aprende del historial real de la persona; nada inventado)
// ---------------------------------------------------------------------------

const STOP = new Set(['pago', 'compra', 'tarjeta', 'recibo', 'transferencia', 'bizum', 'cargo', 'abono', 'trf', 'comision', 'movimiento', 'tpv', 'visa', 'sepa'])

function tokens(norm: string): string[] {
  return norm.split(' ').filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !STOP.has(t))
}

export type Suggester = (description: string, type: 'income' | 'expense') => string | null

export function buildSuggester(history: HistoryTx[], categories: CategoryLite[]): Suggester {
  const valid = new Map(categories.filter((c) => !c.isArchived).map((c) => [c.id, c.kind]))
  const exact = new Map<string, Map<string, number>>() // `${type}|${norm}` → cat → n
  const byToken = new Map<string, Map<string, number>>() // `${type}|${token}` → cat → n
  const bump = (m: Map<string, Map<string, number>>, k: string, cat: string) => {
    let inner = m.get(k)
    if (!inner) m.set(k, (inner = new Map()))
    inner.set(cat, (inner.get(cat) ?? 0) + 1)
  }
  for (const h of history) {
    if (valid.get(h.categoryId) !== h.type) continue
    const norm = normalizeDescription(h.description)
    if (!norm) continue
    bump(exact, `${h.type}|${norm}`, h.categoryId)
    for (const t of new Set(tokens(norm))) bump(byToken, `${h.type}|${t}`, h.categoryId)
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]

  return (description, type) => {
    const norm = normalizeDescription(description)
    if (!norm) return null
    const e = exact.get(`${type}|${norm}`)
    if (e) return top(e)![0]
    const score = new Map<string, number>()
    for (const t of new Set(tokens(norm))) {
      const m = byToken.get(`${type}|${t}`)
      if (!m) continue
      let total = 0
      for (const n of m.values()) total += n
      for (const [cat, n] of m) score.set(cat, (score.get(cat) ?? 0) + n / total)
    }
    const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0]
    return best && best[1] >= 0.6 ? best[0] : null
  }
}

// ---------------------------------------------------------------------------
// Construcción de la revisión
// ---------------------------------------------------------------------------

/**
 * Convierte las filas interpretadas en filas a revisar, marcando duplicados.
 *
 * Duplicado EXACTO  → misma fecha + importe + descripción normalizada que un movimiento ya existente.
 *   Se cuentan ocurrencias: si el extracto trae 2 filas idénticas y ya hay 1 en la cuenta, la 1.ª es
 *   duplicado y la 2.ª es nueva (dos cafés iguales el mismo día no son un duplicado).
 * Duplicado POSIBLE → misma fecha + importe pero distinta descripción (p. ej. lo apuntaste a mano).
 * Ambos se dejan EXCLUIDOS por defecto; la persona decide.
 */
export async function buildReview(args: {
  accountId: string
  parsed: ParsedRow[]
  existing: ExistingTx[]
  suggest: Suggester
}): Promise<ReviewRow[]> {
  const { accountId, parsed, existing, suggest } = args

  const exactPool = new Map<string, number>() // base → disponibles
  const usedFingerprints = new Set<string>()
  const byFingerprint = new Map<string, ExistingTx>()
  const byDateAmount = new Map<string, ExistingTx[]>() // `${date}|${cents}` → existentes
  for (const e of existing) {
    const base = fingerprintBase(e.occurredOn, e.cents, e.description)
    exactPool.set(base, (exactPool.get(base) ?? 0) + 1)
    if (e.importFingerprint) {
      usedFingerprints.add(e.importFingerprint)
      byFingerprint.set(e.importFingerprint, e)
    }
    const k = `${e.occurredOn}|${e.cents}`
    const list = byDateAmount.get(k)
    if (list) list.push(e)
    else byDateAmount.set(k, [e])
  }

  const rows: ReviewRow[] = []
  const valid = parsed.filter((p) => p.error === null && p.date !== null && p.cents !== null)
  const validIndex = new Map(valid.map((p, i) => [p, i]))

  // 1.ª pasada: duplicados exactos.
  //  a) por HUELLA guardada: sigue detectando filas ya importadas aunque se editara su descripción;
  //  b) por contenido (fecha + importe + descripción normalizada): movimientos manuales u otras importaciones.
  const exactIdx = new Map<number, ExistingTx | null>()
  const consumed = new Map<ExistingTx, boolean>()
  const claimed = new Set<string>()
  const bases = valid.map((p) => fingerprintBase(p.date!, p.cents!, p.description))
  const baseCount = new Map<string, number>()
  for (const b of bases) baseCount.set(b, (baseCount.get(b) ?? 0) + 1)
  for (let i = 0; i < valid.length; i++) {
    const base = bases[i]!
    if (byFingerprint.size === 0) break
    for (let n = 1; n <= baseCount.get(base)!; n++) {
      const fp = await storedFingerprint(accountId, base, n)
      const ex = byFingerprint.get(fp)
      if (!ex || claimed.has(fp)) continue
      claimed.add(fp)
      consumed.set(ex, true)
      exactIdx.set(i, ex)
      break
    }
  }
  valid.forEach((p, i) => {
    if (exactIdx.has(i)) return
    const base = fingerprintBase(p.date!, p.cents!, p.description)
    const n = exactPool.get(base) ?? 0
    if (n > 0) {
      const list = byDateAmount.get(`${p.date}|${p.cents}`) ?? []
      const ex = list.find((e) => !consumed.has(e) && fingerprintBase(e.occurredOn, e.cents, e.description) === base)
      if (!ex) return // todas las coincidencias ya fueron reclamadas por huella
      exactPool.set(base, n - 1)
      consumed.set(ex, true)
      exactIdx.set(i, ex)
    }
  })

  // 2.ª pasada: posibles + huellas
  const occurrence = new Map<string, number>() // base → nº de filas NUEVAS ya asignadas
  let key = 0
  for (const p of parsed) {
    if (p.error !== null || p.date === null || p.cents === null) {
      rows.push({
        key: key++, rowNumber: p.rowNumber, date: p.date ?? '', cents: p.cents ?? 0,
        type: (p.cents ?? 0) >= 0 ? 'income' : 'expense', description: p.description,
        categoryId: null, suggestedCategoryId: null, state: 'rejected', include: false,
        fingerprint: '', match: null, reason: p.error ?? 'Datos incompletos',
      })
      continue
    }
    const i = validIndex.get(p)!
    const type = p.cents > 0 ? 'income' : 'expense'
    const base = fingerprintBase(p.date, p.cents, p.description)
    let state: ReviewState = 'new'
    let match: ReviewRow['match'] = null
    let reason: string | null = null

    if (exactIdx.has(i)) {
      state = 'duplicate'
      const ex = exactIdx.get(i) ?? null
      match = ex ? { date: ex.occurredOn, description: ex.description } : null
      reason = 'Ya existe un movimiento igual en esta cuenta'
    } else {
      const cand = (byDateAmount.get(`${p.date}|${p.cents}`) ?? []).find((e) => !consumed.has(e))
      if (cand) {
        consumed.set(cand, true)
        state = 'possible'
        match = { date: cand.occurredOn, description: cand.description }
        reason = 'Mismo día e importe que un movimiento existente'
      }
    }

    // huella almacenada: la ocurrencia libre más baja (evita choques con importaciones anteriores)
    let fingerprint = ''
    if (state !== 'duplicate') {
      let n = (occurrence.get(base) ?? 0) + 1
      let fp = await storedFingerprint(accountId, base, n)
      while (usedFingerprints.has(fp)) fp = await storedFingerprint(accountId, base, ++n)
      occurrence.set(base, n)
      usedFingerprints.add(fp)
      fingerprint = fp
    }

    const suggested = suggest(p.description, type)
    rows.push({
      key: key++, rowNumber: p.rowNumber, date: p.date, cents: p.cents, type,
      description: p.description, categoryId: suggested, suggestedCategoryId: suggested,
      state, include: state === 'new', fingerprint, match, reason,
    })
  }
  return rows
}

// ---------------------------------------------------------------------------
// Carga útil para la RPC import_transactions
// ---------------------------------------------------------------------------

export interface ImportPayload {
  rows: { row: number; date: string; type: 'income' | 'expense'; amount: string; description: string; category_id: string | null; fingerprint: string | null }[]
  skipped: { row: number; status: 'duplicate' | 'rejected'; reason: string; date: string | null; amount: string | null; description: string }[]
}

export function buildPayload(review: ReviewRow[]): ImportPayload {
  const rows: ImportPayload['rows'] = []
  const skipped: ImportPayload['skipped'] = []
  for (const r of review) {
    if (r.state === 'rejected') {
      skipped.push({
        row: r.rowNumber, status: 'rejected', reason: r.reason ?? 'Datos incompletos',
        date: r.date || null, amount: r.cents !== 0 ? centsToDecimalString(r.cents) : null, description: r.description,
      })
    } else if (!r.include) {
      skipped.push({
        row: r.rowNumber, status: r.state === 'new' ? 'rejected' : 'duplicate',
        reason: r.state === 'new' ? 'Excluido manualmente' : (r.reason ?? 'Posible duplicado'),
        date: r.date, amount: centsToDecimalString(r.cents), description: r.description,
      })
    } else {
      rows.push({
        row: r.rowNumber, date: r.date, type: r.type, amount: centsToDecimalString(Math.abs(r.cents)),
        description: r.description, category_id: r.categoryId,
        // Un duplicado que la persona fuerza se importa SIN huella: ya hay otro igual y la huella única lo impediría.
        fingerprint: r.state === 'new' ? r.fingerprint : null,
      })
    }
  }
  return { rows, skipped }
}
