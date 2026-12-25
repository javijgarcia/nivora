/**
 * Formato de la copia de seguridad de Óbolos (JSON) y su validación previa.
 * Esta validación es la PRIMERA barrera (rápida, en el navegador, antes de enviar nada).
 * La SEGUNDA la hace la propia base de datos con un simulacro (restore_backup(..., true)),
 * con las mismas restricciones, triggers y RLS que la restauración real.
 */
export const BACKUP_FORMAT = 'obolos-backup'
export const BACKUP_VERSION = 1
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024

/** Orden de exportación (la restauración sigue su propio orden de dependencias en SQL). */
export const BACKUP_TABLES = [
  'accounts', 'categories', 'transfers', 'transactions', 'recurring_rules', 'scheduled_transactions', 'budgets',
  'savings_goals', 'goal_contributions', 'debts', 'debt_payments', 'instruments', 'investment_trades', 'investment_prices', 'fx_rates',
] as const
export type BackupTable = (typeof BACKUP_TABLES)[number]

export const TABLE_LABELS: Record<BackupTable, string> = {
  accounts: 'Cuentas', categories: 'Categorías', transfers: 'Traspasos', transactions: 'Movimientos',
  recurring_rules: 'Reglas recurrentes', scheduled_transactions: 'Movimientos programados', budgets: 'Presupuestos',
  savings_goals: 'Objetivos', goal_contributions: 'Aportaciones a objetivos', debts: 'Deudas', debt_payments: 'Pagos de deudas',
  instruments: 'Activos', investment_trades: 'Operaciones', investment_prices: 'Cotizaciones', fx_rates: 'Tipos de cambio',
}

export type BackupTables = Record<BackupTable, Record<string, unknown>[]>
export interface BackupFile {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: string
  appVersion: string
  counts: Record<string, number>
  /** SHA-256 (hex) de JSON.stringify(tables): detecta archivos truncados o editados a mano. */
  checksum: string
  tables: BackupTables
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function serializeBackup(tables: BackupTables, meta: { exportedAt: string; appVersion: string }): Promise<string> {
  const counts = Object.fromEntries(BACKUP_TABLES.map((t) => [t, tables[t].length]))
  const file: BackupFile = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: meta.exportedAt, appVersion: meta.appVersion, counts, checksum: await sha256Hex(JSON.stringify(tables)), tables }
  return JSON.stringify(file)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Referencias entre tablas: [tabla, columna, tabla destino, ¿obligatoria?]. */
const REFS: Array<[BackupTable, string, BackupTable, boolean]> = [
  ['categories', 'parent_id', 'categories', false],
  ['transfers', 'from_account_id', 'accounts', true],
  ['transfers', 'to_account_id', 'accounts', true],
  ['transactions', 'account_id', 'accounts', true],
  ['transactions', 'category_id', 'categories', false],
  ['transactions', 'transfer_id', 'transfers', false],
  ['recurring_rules', 'account_id', 'accounts', true],
  ['recurring_rules', 'to_account_id', 'accounts', false],
  ['recurring_rules', 'category_id', 'categories', false],
  ['scheduled_transactions', 'rule_id', 'recurring_rules', false],
  ['scheduled_transactions', 'account_id', 'accounts', true],
  ['scheduled_transactions', 'to_account_id', 'accounts', false],
  ['scheduled_transactions', 'category_id', 'categories', false],
  ['scheduled_transactions', 'transaction_id', 'transactions', false],
  ['scheduled_transactions', 'transfer_id', 'transfers', false],
  ['budgets', 'category_id', 'categories', true],
  ['savings_goals', 'account_id', 'accounts', false],
  ['goal_contributions', 'goal_id', 'savings_goals', true],
  ['debts', 'account_id', 'accounts', true],
  ['debts', 'payment_account_id', 'accounts', false],
  ['debt_payments', 'debt_id', 'debts', true],
  ['debt_payments', 'from_account_id', 'accounts', true],
  ['debt_payments', 'transfer_id', 'transfers', false],
  ['debt_payments', 'interest_tx_id', 'transactions', false],
  ['investment_trades', 'instrument_id', 'instruments', true],
  ['investment_trades', 'account_id', 'accounts', false],
  ['investment_prices', 'instrument_id', 'instruments', true],
  ['investment_prices', 'trade_id', 'investment_trades', false],
]

export type BackupCheck = { ok: true; file: BackupFile; warnings: string[] } | { ok: false; errors: string[] }

/** Valida un texto JSON como copia de Óbolos. No toca la red ni la base de datos. */
export async function validateBackup(text: string): Promise<BackupCheck> {
  const errors: string[] = []
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, errors: ['El archivo es demasiado grande (máximo 50 MB).'] }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, errors: ['El archivo no es un JSON válido (¿está incompleto o es otro tipo de archivo?).'] }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: ['El archivo no tiene el formato de una copia de Óbolos.'] }
  const f = raw as Record<string, unknown>
  if (f.format !== BACKUP_FORMAT) return { ok: false, errors: ['No es una copia de seguridad de Óbolos (formato desconocido).'] }
  if (f.version !== BACKUP_VERSION) {
    return { ok: false, errors: [`Versión de copia no compatible (${String(f.version)}). Esta versión de la app entiende la ${BACKUP_VERSION}.`] }
  }
  if (typeof f.tables !== 'object' || f.tables === null || Array.isArray(f.tables)) return { ok: false, errors: ['La copia no contiene tablas.'] }
  const tables = f.tables as Record<string, unknown>

  const warnings: string[] = []
  const ids = {} as Record<BackupTable, Set<string>>
  for (const t of BACKUP_TABLES) {
    const rows = tables[t]
    ids[t] = new Set()
    if (rows === undefined) {
      errors.push(`Falta la tabla «${TABLE_LABELS[t]}».`)
      continue
    }
    if (!Array.isArray(rows)) {
      errors.push(`«${TABLE_LABELS[t]}» no es una lista.`)
      continue
    }
    rows.forEach((r, i) => {
      if (typeof r !== 'object' || r === null || Array.isArray(r)) return void errors.push(`${TABLE_LABELS[t]}: la fila ${i + 1} no es un objeto.`)
      const id = (r as Record<string, unknown>).id
      if (typeof id !== 'string' || !UUID.test(id)) return void errors.push(`${TABLE_LABELS[t]}: la fila ${i + 1} no tiene un id válido.`)
      if (ids[t].has(id)) return void errors.push(`${TABLE_LABELS[t]}: id repetido (${id}).`)
      ids[t].add(id)
    })
  }
  for (const k of Object.keys(tables)) if (!(BACKUP_TABLES as readonly string[]).includes(k)) warnings.push(`Se ignora la tabla desconocida «${k}».`)
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) }

  // integridad referencial dentro de la copia
  for (const [from, col, to, required] of REFS) {
    let bad = 0
    for (const r of tables[from] as Record<string, unknown>[]) {
      const v = r[col]
      if (v === null || v === undefined) {
        if (required) bad++
        continue
      }
      if (typeof v !== 'string' || !ids[to].has(v)) bad++
    }
    if (bad) errors.push(`${TABLE_LABELS[from]}: ${bad} fila(s) apuntan a «${TABLE_LABELS[to]}» (${col}) que no está en la copia.`)
  }
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) }

  const checksum = await sha256Hex(JSON.stringify(tables))
  if (checksum !== f.checksum) {
    return { ok: false, errors: ['La suma de comprobación no coincide: el archivo está incompleto o se ha modificado. No se restaurará nada.'] }
  }
  return { ok: true, file: f as unknown as BackupFile, warnings }
}
