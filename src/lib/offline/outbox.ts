import {
  quickTransactionSchema,
  transferSchema,
  type QuickTransactionInput,
  type TransferInput,
} from '@/schemas/transaction'
import { getDb, type OutboxItem } from './db'

/** Valida y guarda el movimiento en el dispositivo. Siempre funciona, haya o no conexión. */
export async function enqueueTransaction(userId: string, input: QuickTransactionInput): Promise<OutboxItem> {
  const payload = quickTransactionSchema.parse(input)
  const item: OutboxItem = {
    id: payload.id,
    user_id: userId,
    kind: 'transaction',
    payload,
    status: 'pending',
    attempts: 0,
    created_at: Date.now(),
  }
  // put (no add): si el usuario pulsa dos veces con el mismo id, no se duplica
  await getDb().outbox.put(item)
  return item
}

/** Guarda un traspaso en el dispositivo (válido sin conexión). */
export async function enqueueTransfer(userId: string, input: TransferInput): Promise<OutboxItem> {
  const payload = transferSchema.parse(input)
  const item: OutboxItem = {
    id: payload.id,
    user_id: userId,
    kind: 'transfer',
    payload,
    status: 'pending',
    attempts: 0,
    created_at: Date.now(),
  }
  await getDb().outbox.put(item)
  return item
}

export async function listOutbox(userId: string): Promise<OutboxItem[]> {
  const items = await getDb().outbox.where('user_id').equals(userId).toArray()
  return items.sort((a, b) => a.created_at - b.created_at)
}

export async function countOutbox(userId: string): Promise<{ pending: number; failed: number }> {
  const items = await getDb().outbox.where('user_id').equals(userId).toArray()
  return {
    pending: items.filter((i) => i.status === 'pending').length,
    failed: items.filter((i) => i.status === 'failed').length,
  }
}

export async function retryOutboxItem(id: string) {
  await getDb().outbox.update(id, { status: 'pending', error: undefined })
}

export async function discardOutboxItem(id: string) {
  await getDb().outbox.delete(id)
}

/** Borra todo lo local (cierre de sesión). */
export async function clearLocalData() {
  const db = getDb()
  await db.transaction('rw', db.outbox, db.accounts, db.categories, db.meta, async () => {
    await Promise.all([db.outbox.clear(), db.accounts.clear(), db.categories.clear(), db.meta.clear()])
  })
}
