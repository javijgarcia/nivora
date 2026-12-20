import { centsToDecimalString } from '@/lib/money'
import { getDb, type OutboxItem } from './db'

/** Subconjunto mínimo del cliente de Supabase que necesitamos (facilita los tests). */
type SyncOutcome = { error: { message: string; code?: string } | null; status?: number }

export interface SyncClient {
  from(table: 'transactions'): {
    upsert(
      values: Record<string, unknown>,
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<SyncOutcome>
  }
  /** Para los traspasos: create_transfer es atómica e idempotente (mismo id → no duplica). */
  rpc(fn: 'create_transfer', args: Record<string, unknown>): PromiseLike<SyncOutcome>
}

export type FailureKind = 'network' | 'auth' | 'server' | 'permanent'

/**
 * Clasifica un error de envío:
 *  - network / auth / server → transitorio: se conserva el movimiento y se reintenta más tarde.
 *  - permanent → rechazado por el servidor (restricción, RLS, cuenta borrada…): queda como "fallido" visible.
 */
export function classifyError(error: { message: string; code?: string }, status?: number): FailureKind {
  if (status === 0 || (!error.code && /fetch|network|load failed|timeout|abort/i.test(error.message))) return 'network'
  if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') return 'auth'
  if (status !== undefined && status >= 500) return 'server'
  return 'permanent'
}

export function toInsertRow(item: Extract<OutboxItem, { kind: 'transaction' }>): Record<string, unknown> {
  const p = item.payload
  return {
    id: p.id,
    account_id: p.accountId,
    category_id: p.categoryId,
    type: p.type,
    status: 'posted',
    amount: centsToDecimalString(p.amountCents), // string → numeric exacto, sin flotantes
    description: p.description,
    notes: p.notes,
    tags: p.tags ?? [],
    occurred_on: p.occurredOn,
    // user_id no se envía: lo fija la BD con auth.uid() y RLS lo comprueba
  }
}

export function toTransferArgs(item: Extract<OutboxItem, { kind: 'transfer' }>): Record<string, unknown> {
  const p = item.payload
  return {
    p_id: p.id,
    p_from_account_id: p.fromAccountId,
    p_to_account_id: p.toAccountId,
    p_amount: centsToDecimalString(p.amountCents),
    p_occurred_on: p.occurredOn,
    p_description: p.description,
    p_notes: p.notes,
  }
}

export interface FlushResult {
  synced: number
  failed: number
  /** true si se interrumpió por un error transitorio (sin conexión, sesión caducada…) */
  stopped: boolean
  stopReason?: FailureKind
}

let flushing: Promise<FlushResult> | null = null

/**
 * Envía los movimientos pendientes del usuario, en orden.
 * - Idempotente: INSERT … ON CONFLICT (id) DO NOTHING → reintentos y varias pestañas no duplican.
 * - Una sola ejecución a la vez por pestaña; entre pestañas lo evita la idempotencia.
 */
export function flushOutbox(client: SyncClient, userId: string): Promise<FlushResult> {
  if (flushing) return flushing
  flushing = doFlush(client, userId).finally(() => {
    flushing = null
  })
  return flushing
}

async function doFlush(client: SyncClient, userId: string): Promise<FlushResult> {
  const db = getDb()
  const items = (await db.outbox.where('user_id').equals(userId).toArray())
    .filter((i) => i.status === 'pending')
    .sort((a, b) => a.created_at - b.created_at)

  const result: FlushResult = { synced: 0, failed: 0, stopped: false }

  for (const item of items) {
    let outcome: { error: { message: string; code?: string } | null; status?: number }
    try {
      outcome =
        item.kind === 'transfer'
          ? await client.rpc('create_transfer', toTransferArgs(item))
          : await client
              .from('transactions')
              .upsert(toInsertRow(item), { onConflict: 'id', ignoreDuplicates: true })
    } catch (e) {
      outcome = { error: { message: e instanceof Error ? e.message : 'network error' }, status: 0 }
    }

    if (!outcome.error) {
      await db.outbox.delete(item.id)
      result.synced++
      continue
    }

    const kind = classifyError(outcome.error, outcome.status)
    if (kind === 'permanent') {
      await db.outbox.update(item.id, {
        status: 'failed',
        error: outcome.error.message,
        attempts: item.attempts + 1,
      })
      result.failed++
      continue // un movimiento rechazado no bloquea a los demás
    }

    // Transitorio: conservar y parar (se mantiene el orden)
    await db.outbox.update(item.id, { attempts: item.attempts + 1 })
    result.stopped = true
    result.stopReason = kind
    break
  }
  return result
}
