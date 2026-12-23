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
  tags?: string[] // ausente en elementos guardados antes de la Fase 2
}

/** Traspaso pendiente de enviar: se crea con la RPC atómica create_transfer. */
export interface TransferPayload {
  id: string
  fromAccountId: string
  toAccountId: string
  amountCents: number
  occurredOn: string
  description: string
  notes: string | null
}

interface OutboxBase {
  id: string // = payload.id
  user_id: string
  status: 'pending' | 'failed'
  error?: string
  attempts: number
  created_at: number // epoch ms (orden de envío)
}

export type OutboxItem =
  | (OutboxBase & { kind: 'transaction'; payload: TransactionPayload })
  | (OutboxBase & { kind: 'transfer'; payload: TransferPayload })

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
  parent_id?: string | null // ausente en copias anteriores a la Fase 2 (se renueva al abrir la app con conexión)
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
    super('nivora') // nombre histórico: NO se renombra para no perder la cola offline de los dispositivos ya instalados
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
