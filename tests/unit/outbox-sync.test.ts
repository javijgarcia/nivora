import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { getDb, resetDbForTests } from '@/lib/offline/db'
import { clearLocalData, countOutbox, enqueueTransaction, listOutbox, retryOutboxItem } from '@/lib/offline/outbox'
import { classifyError, flushOutbox, type SyncClient } from '@/lib/offline/sync'
import { loadReferenceData, saveReferenceData } from '@/lib/offline/reference'
import type { QuickTransactionInput } from '@/schemas/transaction'

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ACCOUNT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function tx(overrides: Partial<QuickTransactionInput> = {}): QuickTransactionInput {
  return {
    id: crypto.randomUUID(),
    type: 'expense',
    amountCents: 1250,
    accountId: ACCOUNT,
    categoryId: null,
    description: 'Café',
    notes: null,
    occurredOn: '2026-12-10',
    ...overrides,
  }
}

type Outcome = { error: { message: string; code?: string } | null; status?: number }

/** Cliente simulado que imita un servidor con ON CONFLICT DO NOTHING. */
function fakeClient(script: (n: number, row: Record<string, unknown>) => Outcome | Error) {
  const stored = new Map<string, Record<string, unknown>>()
  let calls = 0
  const client: SyncClient = {
    from: () => ({
      upsert: async (row) => {
        const out = script(++calls, row)
        if (out instanceof Error) throw out
        if (!out.error && !stored.has(String(row.id))) stored.set(String(row.id), row)
        return out
      },
    }),
    rpc: async () => ({ error: null, status: 200 }),
  }
  return { client, stored, calls: () => calls }
}
const OK: Outcome = { error: null, status: 201 }

beforeEach(async () => {
  await resetDbForTests()
})

describe('outbox (registrar sin conexión)', () => {
  it('guarda el movimiento localmente y lo deja pendiente', async () => {
    const item = await enqueueTransaction(USER, tx())
    expect(item.status).toBe('pending')
    expect(await countOutbox(USER)).toEqual({ pending: 1, failed: 0 })
  })

  it('valida antes de guardar (importe 0, fecha inválida, cuenta inválida)', async () => {
    await expect(enqueueTransaction(USER, tx({ amountCents: 0 }))).rejects.toThrow()
    await expect(enqueueTransaction(USER, tx({ occurredOn: '2026-02-30' }))).rejects.toThrow()
    await expect(enqueueTransaction(USER, tx({ accountId: 'no-uuid' }))).rejects.toThrow()
    await expect(enqueueTransaction(USER, tx({ description: 'x'.repeat(201) }))).rejects.toThrow()
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
  })

  it('pulsar dos veces con el mismo id no duplica', async () => {
    const t = tx()
    await enqueueTransaction(USER, t)
    await enqueueTransaction(USER, t)
    expect((await listOutbox(USER)).length).toBe(1)
  })

  it('lista solo los movimientos del usuario actual, en orden de creación', async () => {
    const a = await enqueueTransaction(USER, tx({ description: 'primero' }))
    await new Promise((r) => setTimeout(r, 3))
    const b = await enqueueTransaction(USER, tx({ description: 'segundo' }))
    await enqueueTransaction(OTHER, tx({ description: 'ajeno' }))
    const list = await listOutbox(USER)
    expect(list.map((i) => i.id)).toEqual([a.id, b.id])
  })
})

describe('sincronización', () => {
  it('envía los pendientes en orden, con importe exacto como texto, y los borra del outbox', async () => {
    await enqueueTransaction(USER, tx({ description: 'uno', amountCents: 5 }))
    await new Promise((r) => setTimeout(r, 3))
    await enqueueTransaction(USER, tx({ description: 'dos', amountCents: 123456, type: 'income' }))

    const { client, stored } = fakeClient(() => OK)
    const res = await flushOutbox(client, USER)

    expect(res).toMatchObject({ synced: 2, failed: 0, stopped: false })
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
    const rows = [...stored.values()]
    expect(rows.map((r) => r.description)).toEqual(['uno', 'dos'])
    expect(rows.map((r) => r.amount)).toEqual(['0.05', '1234.56'])
    expect(rows[1]).toMatchObject({ type: 'income', status: 'posted', occurred_on: '2026-12-10' })
    // el cliente no manda user_id: lo fija la base de datos
    expect(rows[0]).not.toHaveProperty('user_id')
  })

  it('sin conexión: conserva todo y para (no pierde nada)', async () => {
    await enqueueTransaction(USER, tx())
    await enqueueTransaction(USER, tx())
    const { client, calls } = fakeClient(() => ({ error: { message: 'TypeError: Failed to fetch' }, status: 0 }))
    const res = await flushOutbox(client, USER)
    expect(res).toMatchObject({ synced: 0, failed: 0, stopped: true, stopReason: 'network' })
    expect(calls()).toBe(1) // no sigue golpeando la red
    expect(await countOutbox(USER)).toEqual({ pending: 2, failed: 0 })
  })

  it('si fetch lanza una excepción también se trata como falta de conexión', async () => {
    await enqueueTransaction(USER, tx())
    const { client } = fakeClient(() => new TypeError('Failed to fetch'))
    const res = await flushOutbox(client, USER)
    expect(res.stopReason).toBe('network')
    expect(await countOutbox(USER)).toEqual({ pending: 1, failed: 0 })
  })

  it('al volver la conexión se envía lo acumulado (flujo completo offline → online)', async () => {
    await enqueueTransaction(USER, tx({ description: 'metro' }))
    await enqueueTransaction(USER, tx({ description: 'comida' }))

    let online = false
    const { client, stored } = fakeClient(() => (online ? OK : { error: { message: 'Failed to fetch' }, status: 0 }))

    await flushOutbox(client, USER)
    expect(stored.size).toBe(0)
    expect(await countOutbox(USER)).toEqual({ pending: 2, failed: 0 })

    online = true
    const res = await flushOutbox(client, USER)
    expect(res.synced).toBe(2)
    expect(stored.size).toBe(2)
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
  })

  it('idempotencia: reintentar tras un fallo de respuesta no duplica en el servidor', async () => {
    const t = tx({ description: 'una sola vez' })
    await enqueueTransaction(USER, t)
    // 1er intento: el servidor lo guarda pero la respuesta se pierde (red cae justo después)
    let n = 0
    const { client, stored } = fakeClient(() => (++n === 1 ? { error: { message: 'Failed to fetch' }, status: 0 } : OK))
    // simulamos que el servidor ya lo tiene
    stored.set(t.id, { id: t.id })
    await flushOutbox(client, USER)
    await flushOutbox(client, USER)
    expect(stored.size).toBe(1)
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
  })

  it('error permanente (p. ej. cuenta eliminada): marca fallido, muestra el motivo y sigue con los demás', async () => {
    await enqueueTransaction(USER, tx({ description: 'malo' }))
    await new Promise((r) => setTimeout(r, 3))
    await enqueueTransaction(USER, tx({ description: 'bueno' }))
    const { client, stored } = fakeClient((_, row) =>
      row.description === 'malo'
        ? { error: { message: 'violates foreign key constraint', code: '23503' }, status: 409 }
        : OK,
    )
    const res = await flushOutbox(client, USER)
    expect(res).toMatchObject({ synced: 1, failed: 1, stopped: false })
    expect([...stored.values()].map((r) => r.description)).toEqual(['bueno'])
    const [failed] = await listOutbox(USER)
    expect(failed).toMatchObject({ status: 'failed', error: 'violates foreign key constraint', attempts: 1 })

    // un fallido no se reenvía solo…
    const again = fakeClient(() => OK)
    expect((await flushOutbox(again.client, USER)).synced).toBe(0)
    // …pero sí tras "Reintentar"
    await retryOutboxItem(failed!.id)
    expect((await flushOutbox(again.client, USER)).synced).toBe(1)
  })

  it('sesión caducada (401) y errores 5xx se tratan como transitorios', async () => {
    await enqueueTransaction(USER, tx())
    expect((await flushOutbox(fakeClient(() => ({ error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 })).client, USER)).stopReason).toBe('auth')
    expect((await flushOutbox(fakeClient(() => ({ error: { message: 'Bad gateway' }, status: 502 })).client, USER)).stopReason).toBe('server')
    expect(await countOutbox(USER)).toEqual({ pending: 1, failed: 0 })
  })

  it('no envía movimientos de otro usuario', async () => {
    await enqueueTransaction(OTHER, tx())
    const { client, calls } = fakeClient(() => OK)
    const res = await flushOutbox(client, USER)
    expect(res.synced).toBe(0)
    expect(calls()).toBe(0)
    expect(await countOutbox(OTHER)).toEqual({ pending: 1, failed: 0 })
  })

  it('llamadas concurrentes comparten una sola ejecución', async () => {
    await enqueueTransaction(USER, tx())
    const { client, calls } = fakeClient(() => OK)
    const [a, b] = await Promise.all([flushOutbox(client, USER), flushOutbox(client, USER)])
    expect(a).toBe(b)
    expect(calls()).toBe(1)
  })
})

describe('classifyError', () => {
  it.each([
    [{ message: 'TypeError: Failed to fetch' }, 0, 'network'],
    [{ message: 'Load failed' }, undefined, 'network'],
    [{ message: 'JWT expired', code: 'PGRST301' }, 401, 'auth'],
    [{ message: 'oops' }, 503, 'server'],
    [{ message: 'new row violates row-level security policy', code: '42501' }, 403, 'permanent'],
    [{ message: 'duplicate', code: '23505' }, 409, 'permanent'],
  ] as const)('%j (status %s) → %s', (error, status, expected) => {
    expect(classifyError(error, status)).toBe(expected)
  })
})

describe('datos de referencia y cierre de sesión', () => {
  it('guarda cuentas/categorías activas del usuario para usarlas offline', async () => {
    await saveReferenceData(
      USER,
      [
        { id: ACCOUNT, name: 'BBVA', type: 'checking', institution: null, icon: 'landmark', color: '#238B70', initial_balance: 0, initial_balance_date: '2026-01-01', currency: 'EUR', is_archived: false, include_in_net_worth: true, sort_order: 0 },
        { id: crypto.randomUUID(), name: 'Vieja', type: 'cash', institution: null, icon: 'banknote', color: '#238B70', initial_balance: 0, initial_balance_date: '2026-01-01', currency: 'EUR', is_archived: true, include_in_net_worth: true, sort_order: 0 },
      ],
      [{ id: crypto.randomUUID(), parent_id: null, name: 'Ocio', kind: 'expense', icon: 'ticket', color: '#C65F8A', sort_order: 1, is_archived: false }],
    )
    const ref = await loadReferenceData()
    expect(ref.userId).toBe(USER)
    expect(ref.accounts.map((a) => a.name)).toEqual(['BBVA'])
    expect(ref.categories.map((c) => c.name)).toEqual(['Ocio'])
  })

  it('clearLocalData borra todo (outbox incluido)', async () => {
    await enqueueTransaction(USER, tx())
    await saveReferenceData(USER, [], [])
    await clearLocalData()
    const db = getDb()
    expect(await db.outbox.count()).toBe(0)
    expect(await db.meta.count()).toBe(0)
    expect((await loadReferenceData()).userId).toBeNull()
  })
})

describe('traspasos y etiquetas en el outbox (Fase 2)', () => {
  const B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const transfer = (o: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(),
    fromAccountId: ACCOUNT,
    toAccountId: B,
    amountCents: 10000,
    occurredOn: '2026-12-10',
    description: 'Ahorro',
    notes: null,
    ...o,
  })

  it('un traspaso se guarda sin conexión y se envía con la RPC create_transfer (importe como texto exacto)', async () => {
    const { enqueueTransfer } = await import('@/lib/offline/outbox')
    await enqueueTransfer(USER, transfer({ amountCents: 1234 }))
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
    const client: SyncClient = {
      from: () => ({ upsert: async () => ({ error: null }) }),
      rpc: async (fn, args) => {
        calls.push({ fn, args })
        return { error: null, status: 200 }
      },
    }
    const r = await flushOutbox(client, USER)
    expect(r.synced).toBe(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.fn).toBe('create_transfer')
    expect(calls[0]!.args).toMatchObject({ p_amount: '12.34', p_from_account_id: ACCOUNT, p_to_account_id: B })
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
  })

  it('rechaza traspasos entre la misma cuenta antes de guardarlos', async () => {
    const { enqueueTransfer } = await import('@/lib/offline/outbox')
    await expect(enqueueTransfer(USER, transfer({ toAccountId: ACCOUNT }))).rejects.toThrow()
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 0 })
  })

  it('un fallo de red en un traspaso lo conserva y para la cola; un rechazo del servidor lo marca como fallido', async () => {
    const { enqueueTransfer } = await import('@/lib/offline/outbox')
    await enqueueTransfer(USER, transfer())
    const net: SyncClient = {
      from: () => ({ upsert: async () => ({ error: null }) }),
      rpc: async () => ({ error: { message: 'Failed to fetch' }, status: 0 }),
    }
    const r1 = await flushOutbox(net, USER)
    expect(r1).toMatchObject({ synced: 0, stopped: true, stopReason: 'network' })
    expect(await countOutbox(USER)).toEqual({ pending: 1, failed: 0 })

    const rejected: SyncClient = {
      from: () => ({ upsert: async () => ({ error: null }) }),
      rpc: async () => ({ error: { message: 'violates foreign key', code: '23503' }, status: 409 }),
    }
    const r2 = await flushOutbox(rejected, USER)
    expect(r2.failed).toBe(1)
    expect(await countOutbox(USER)).toEqual({ pending: 0, failed: 1 })
  })

  it('el orden de envío se respeta entre movimientos y traspasos mezclados', async () => {
    const { enqueueTransfer } = await import('@/lib/offline/outbox')
    await enqueueTransaction(USER, tx({ description: 'primero' }))
    await new Promise((r) => setTimeout(r, 3))
    await enqueueTransfer(USER, transfer({ description: 'segundo' }))
    const order: string[] = []
    const client: SyncClient = {
      from: () => ({ upsert: async (row) => (order.push(String(row.description)), { error: null }) }),
      rpc: async (_fn, args) => (order.push(String(args.p_description)), { error: null }),
    }
    await flushOutbox(client, USER)
    expect(order).toEqual(['primero', 'segundo'])
  })

  it('un movimiento antiguo sin etiquetas se envía con tags vacías', async () => {
    const { getDb } = await import('@/lib/offline/db')
    const old = tx()
    await getDb().outbox.put({ id: old.id, user_id: USER, kind: 'transaction', payload: old as never, status: 'pending', attempts: 0, created_at: Date.now() })
    let sent: Record<string, unknown> = {}
    const client: SyncClient = {
      from: () => ({ upsert: async (row) => ((sent = row), { error: null }) }),
      rpc: async () => ({ error: null }),
    }
    await flushOutbox(client, USER)
    expect(sent.tags).toEqual([])
  })
})
