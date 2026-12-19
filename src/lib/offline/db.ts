import Dexie, { type Table } from 'dexie'
import type { AccountType, CategoryKind } from '@/types/db'

/** Movimiento pendiente de enviar al servidor. Contiene todo lo necesario para el INSERT. */
export interface TransactionPayload {
  id: string // UUID generado en el cliente = clave de idempotencia
  type: 'income' | 'expense'
  amountCents: number
  accountId: string
  categoryId: string | null
  description: string
  notes: string | null
  occurredOn: string // YYYY-MM-DD
}

export interface OutboxItem {
  id: string // = payload.id
  user_id: string
  kind: 'transaction'
  payload: TransactionPayload
  status: 'pending' | 'failed'
  error?: string
  attempts: number
  created_at: number // epoch ms (orden de envío)
}

export interface CachedAccount {
  id: string
  user_id: string
  name: string
  type: AccountType
  color: string
  currency: string
  initial_balance_date: string
}

export interface CachedCategory {
  id: string
  user_id: string
  name: string
  kind: CategoryKind
  icon: string
  color: string
  sort_order: number
}

export interface MetaRow {
  key: string
  value: unknown
}

/**
 * Base local (IndexedDB). Contiene datos financieros del usuario: se borra al cerrar sesión.
 * Nunca se guardan contraseñas ni tokens aquí (los gestiona Supabase en cookies).
 */
export class NivoraDB extends Dexie {
  outbox!: Table<OutboxItem, string>
  accounts!: Table<CachedAccount, string>
  categories!: Table<CachedCategory, string>
  meta!: Table<MetaRow, string>

  constructor() {
    super('nivora')
    this.version(1).stores({
      outbox: 'id, user_id, status, created_at',
      accounts: 'id, user_id',
      categories: 'id, user_id',
      meta: 'key',
    })
  }
}

let instance: NivoraDB | undefined

/** Instancia perezosa: nunca se toca IndexedDB durante el render en servidor. */
export function getDb(): NivoraDB {
  if (!instance) instance = new NivoraDB()
  return instance
}

/** Solo para tests: descarta la instancia para empezar con una base limpia. */
export async function resetDbForTests() {
  if (instance) {
    instance.close()
    await Dexie.delete('nivora')
    instance = undefined
  }
}
