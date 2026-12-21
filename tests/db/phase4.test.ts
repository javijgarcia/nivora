import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const shim = readFileSync(join(__dirname, 'supabase-shim.sql'), 'utf8')
const migrations = readdirSync(join(root, 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(root, 'supabase/migrations', f), 'utf8'))

let db: PGlite
const ALICE = '11111111-1111-1111-1111-111111111111'
const BOB = '22222222-2222-2222-2222-222222222222'

async function asUser<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
}
const alice = <T>(fn: () => Promise<T>) => asUser(ALICE, fn)
const bob = <T>(fn: () => Promise<T>) => asUser(BOB, fn)

let ACC: string, ACC2: string, ARCH: string, FOOD: string, INCOME: string, BOB_ACC: string
let seq = 0
const uuid = () => `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, '0')}`

interface Row { row: number; date: string; type: string; amount: string; description?: string; category_id?: string | null; fingerprint?: string | null }
interface Skipped { row: number; status: string; reason?: string; date?: string | null; amount?: string | null; description?: string }

const doImport = (batch: string, rows: Row[], skipped: Skipped[] = [], account = ACC, source = 'csv') =>
  db.query<{ r: { batch_id: string; imported: number; duplicates: number; rejected: number; already_done: boolean } }>(
    `select public.import_transactions($1, $2, $3, 'extracto.csv', $4::jsonb, $5::jsonb) as r`,
    [batch, account, source, JSON.stringify(rows), JSON.stringify(skipped)],
  )
const count = async (sql: string, params: unknown[] = []) => Number((await db.query<{ c: string }>(`select count(*) c from ${sql}`, params)).rows[0]!.c)
const balance = async (acc: string) =>
  Number((await db.query<{ balance: string }>(`select balance from public.account_balances where account_id = $1`, [acc])).rows[0]!.balance)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  for (const m of migrations) await db.exec(m)
  await db.query(`insert into auth.users (id, email) values ($1, 'a@t.dev'), ($2, 'b@t.dev')`, [ALICE, BOB])
  await alice(async () => {
    const acc = async (name: string, extra = '') =>
      (await db.query<{ id: string }>(`insert into public.accounts (name, initial_balance, initial_balance_date ${extra ? ', is_archived' : ''}) values ($1, 100, '2026-01-01' ${extra ? ', true' : ''}) returning id`, [name])).rows[0]!.id
    ACC = await acc('Corriente')
    ACC2 = await acc('Otra')
    ARCH = await acc('Archivada', 'x')
    FOOD = (await db.query<{ id: string }>(`insert into public.categories (name, kind) values ('Comida import', 'expense') returning id`)).rows[0]!.id
    INCOME = (await db.query<{ id: string }>(`insert into public.categories (name, kind) values ('Nómina import', 'income') returning id`)).rows[0]!.id
  })
  await bob(async () => {
    BOB_ACC = (await db.query<{ id: string }>(`insert into public.accounts (name) values ('Bob') returning id`)).rows[0]!.id
  })
})
afterAll(async () => db.close())

describe('import_transactions', () => {
  it('importa todo en una transacción y registra lote + filas', async () => {
    const b = uuid()
    const before = await alice(() => balance(ACC))
    const res = await alice(() =>
      doImport(
        b,
        [
          { row: 2, date: '2026-03-01', type: 'expense', amount: '12.50', description: 'Mercadona', category_id: FOOD, fingerprint: 'fp1#1' },
          { row: 3, date: '2026-03-02', type: 'income', amount: '1500.00', description: 'Nómina', category_id: INCOME, fingerprint: 'fp2#1' },
        ],
        [
          { row: 4, status: 'duplicate', reason: 'Ya existe', date: '2026-03-03', amount: '-3.00', description: 'dup' },
          { row: 5, status: 'rejected', reason: 'Falta la fecha', description: 'Total' },
        ],
      ),
    )
    expect(res.rows[0]!.r).toEqual({ batch_id: b, imported: 2, duplicates: 1, rejected: 1, already_done: false })

    const batch = (await db.query<Record<string, unknown>>(`select * from public.import_batches where id = $1`, [b])).rows[0]!
    expect(batch).toMatchObject({ status: 'completed', total_rows: 4, imported_count: 2, duplicate_count: 1, rejected_count: 1, source: 'csv', file_name: 'extracto.csv' })

    const rows = (await db.query<{ row_number: number; status: string; amount: string | null; transaction_id: string | null }>(
      `select row_number, status, amount, transaction_id from public.import_rows where batch_id = $1 order by row_number`, [b])).rows
    expect(rows.map((r) => [r.row_number, r.status])).toEqual([[2, 'imported'], [3, 'imported'], [4, 'duplicate'], [5, 'rejected']])
    expect(rows.map((r) => (r.amount === null ? null : Number(r.amount)))).toEqual([-12.5, 1500, -3, null]) // con signo
    // cada fila importada apunta a SU movimiento
    const tx = (await db.query<{ id: string; description: string; status: string; amount: string }>(
      `select id, description, status, amount from public.transactions where import_batch_id = $1 order by occurred_on`, [b])).rows
    expect(tx.map((t) => t.description)).toEqual(['Mercadona', 'Nómina'])
    expect(tx.every((t) => t.status === 'posted')).toBe(true)
    expect(rows[0]!.transaction_id).toBe(tx[0]!.id)
    expect(rows[1]!.transaction_id).toBe(tx[1]!.id)
    expect(rows[2]!.transaction_id).toBeNull()

    // el saldo se concilia con los movimientos: +1500 −12,50
    expect((await alice(() => balance(ACC))) - before).toBeCloseTo(1487.5, 2)
  })

  it('es idempotente: reenviar el mismo lote no duplica nada', async () => {
    const b = uuid()
    const rows: Row[] = [{ row: 2, date: '2026-04-01', type: 'expense', amount: '5.00', description: 'x', fingerprint: 'idem#1' }]
    await alice(() => doImport(b, rows))
    const again = await alice(() => doImport(b, rows))
    expect(again.rows[0]!.r).toMatchObject({ imported: 1, already_done: true })
    expect(await count(`public.transactions where import_batch_id = $1`, [b])).toBe(1)
    expect(await count(`public.import_rows where batch_id = $1`, [b])).toBe(1)
  })

  it('es TODO O NADA: una fila inválida revierte el lote completo', async () => {
    const b = uuid()
    const txBefore = await count('public.transactions')
    await expect(
      alice(() =>
        doImport(b, [
          { row: 2, date: '2026-05-01', type: 'expense', amount: '5.00', description: 'ok', fingerprint: 'atom#1' },
          { row: 3, date: '2026-05-02', type: 'expense', amount: '-5.00', description: 'importe negativo' }, // viola amount > 0
        ]),
      ),
    ).rejects.toThrow()
    expect(await count('public.transactions')).toBe(txBefore)
    expect(await count(`public.import_batches where id = $1`, [b])).toBe(0)
    expect(await count(`public.import_rows where batch_id = $1`, [b])).toBe(0)
  })

  it.each([
    ['tipo transfer', { type: 'transfer', amount: '5.00' }],
    ['tipo desconocido', { type: 'otro', amount: '5.00' }],
    ['importe cero', { type: 'expense', amount: '0' }],
    ['fecha inválida', { type: 'expense', amount: '5', date: '2026-02-31' }],
  ])('rechaza y no deja nada a medias: %s', async (_name, patch) => {
    const b = uuid()
    const txBefore = await count('public.transactions')
    await expect(
      alice(() => doImport(b, [{ row: 2, date: '2026-05-01', type: 'expense', amount: '1', description: 'x', ...patch } as Row])),
    ).rejects.toThrow()
    expect(await count('public.transactions')).toBe(txBefore)
    expect(await count(`public.import_batches where id = $1`, [b])).toBe(0)
  })

  it('la huella única impide duplicar un movimiento de extracto (y aborta el lote entero)', async () => {
    const a = uuid()
    await alice(() => doImport(a, [{ row: 2, date: '2026-06-01', type: 'expense', amount: '9.99', description: 'Netflix', fingerprint: 'uniq#1' }]))
    const b = uuid()
    const txBefore = await count('public.transactions')
    await expect(
      alice(() =>
        doImport(b, [
          { row: 2, date: '2026-06-09', type: 'expense', amount: '1.00', description: 'nuevo', fingerprint: 'otro#1' },
          { row: 3, date: '2026-06-01', type: 'expense', amount: '9.99', description: 'Netflix', fingerprint: 'uniq#1' }, // repetido
        ]),
      ),
    ).rejects.toThrow(/unique|duplicate/i)
    expect(await count('public.transactions')).toBe(txBefore)
    expect(await count(`public.import_batches where id = $1`, [b])).toBe(0)
  })

  it('la misma huella es válida en otra cuenta, y varias filas sin huella (duplicados forzados) conviven', async () => {
    await alice(() => doImport(uuid(), [{ row: 2, date: '2026-06-01', type: 'expense', amount: '9.99', description: 'Netflix', fingerprint: 'uniq#1' }], [], ACC2))
    await alice(() =>
      doImport(uuid(), [
        { row: 2, date: '2026-06-01', type: 'expense', amount: '9.99', description: 'forzado', fingerprint: null },
        { row: 3, date: '2026-06-01', type: 'expense', amount: '9.99', description: 'forzado', fingerprint: null },
      ]),
    )
  })

  it('las dos filas idénticas del mismo extracto (huellas #1 y #2) se importan', async () => {
    const b = uuid()
    await alice(() =>
      doImport(b, [
        { row: 2, date: '2026-07-01', type: 'expense', amount: '1.50', description: 'Café', fingerprint: 'cafe#1' },
        { row: 3, date: '2026-07-01', type: 'expense', amount: '1.50', description: 'Café', fingerprint: 'cafe#2' },
      ]),
    )
    expect(await count(`public.transactions where import_batch_id = $1`, [b])).toBe(2)
  })

  it('valida la cuenta: ajena, archivada o inexistente', async () => {
    const row: Row = { row: 2, date: '2026-05-01', type: 'expense', amount: '1', description: 'x' }
    await expect(alice(() => doImport(uuid(), [row], [], BOB_ACC))).rejects.toThrow(/account/)
    await expect(alice(() => doImport(uuid(), [row], [], ARCH))).rejects.toThrow(/account/)
    await expect(alice(() => doImport(uuid(), [row], [], uuid()))).rejects.toThrow(/account/)
  })

  it('valida la entrada: vacío, no-array, estado raro, demasiadas filas, fuente inválida', async () => {
    await expect(alice(() => doImport(uuid(), [], []))).rejects.toThrow(/nothing/)
    await expect(alice(() => db.query(`select public.import_transactions($1,$2,'csv','f','{}'::jsonb,'[]'::jsonb)`, [uuid(), ACC]))).rejects.toThrow(/arrays/)
    await expect(alice(() => doImport(uuid(), [], [{ row: 1, status: 'imported' }]))).rejects.toThrow(/status/)
    const many = Array.from({ length: 10001 }, (_, i) => ({ row: i + 1, status: 'rejected' }))
    await expect(alice(() => doImport(uuid(), [], many))).rejects.toThrow(/too many/)
    await expect(alice(() => doImport(uuid(), [{ row: 2, date: '2026-05-01', type: 'expense', amount: '1' }], [], ACC, 'pdf'))).rejects.toThrow()
  })

  it('una categoría de otro tipo se rechaza (trigger) y revierte todo', async () => {
    const b = uuid()
    await expect(
      alice(() => doImport(b, [{ row: 2, date: '2026-05-01', type: 'expense', amount: '1', description: 'x', category_id: INCOME }])),
    ).rejects.toThrow(/kind/i)
    expect(await count(`public.import_batches where id = $1`, [b])).toBe(0)
  })

  it('trunca descripciones largas a 200 en vez de fallar', async () => {
    const b = uuid()
    await alice(() => doImport(b, [{ row: 2, date: '2026-08-01', type: 'expense', amount: '1', description: 'x'.repeat(400) }]))
    const d = (await db.query<{ description: string }>(`select description from public.transactions where import_batch_id = $1`, [b])).rows[0]!.description
    expect(d).toHaveLength(200)
  })

  it('RLS: otro usuario no ve lotes ni filas, ni puede importar con el id de otro', async () => {
    const b = uuid()
    await alice(() => doImport(b, [{ row: 2, date: '2026-09-01', type: 'expense', amount: '1', description: 'privado', fingerprint: 'rls#1' }]))
    expect(await bob(() => count('public.import_batches'))).toBe(0)
    expect(await bob(() => count('public.import_rows'))).toBe(0)
    // Bob reenvía el id de Alice con SU cuenta: no ve el lote ajeno, intenta crearlo y choca con la PK; no filtra nada
    await expect(
      bob(() => doImport(b, [{ row: 2, date: '2026-09-01', type: 'expense', amount: '1' }], [], BOB_ACC)),
    ).rejects.toThrow()
    expect(await count(`public.transactions where import_batch_id = $1`, [b])).toBe(1)
  })

  it('anon no puede ejecutar las funciones ni leer las tablas', async () => {
    await db.exec(`set role anon`)
    try {
      await expect(db.query(`select public.import_transactions($1,$2,'csv','f','[]'::jsonb,'[]'::jsonb)`, [uuid(), ACC])).rejects.toThrow(/permission/)
      await expect(db.query(`select public.revert_import($1)`, [uuid()])).rejects.toThrow(/permission/)
      await expect(db.query(`select * from public.import_batches`)).rejects.toThrow(/permission/)
    } finally {
      await db.exec(`reset role`)
    }
  })

  it('el historial no se puede borrar desde la app (sin DELETE)', async () => {
    await expect(alice(() => db.query(`delete from public.import_batches`))).rejects.toThrow(/permission/)
    await expect(alice(() => db.query(`delete from public.import_rows`))).rejects.toThrow(/permission/)
  })

  it('el lote CHECK de coherencia: total = importadas + duplicadas + rechazadas', async () => {
    await expect(
      alice(() => db.query(`insert into public.import_batches (account_id, source, file_name, total_rows, imported_count, duplicate_count, rejected_count) values ($1,'csv','f',5,1,1,1)`, [ACC])),
    ).rejects.toThrow(/check/)
  })
})

describe('revert_import', () => {
  it('borra los movimientos del lote, mantiene el historial y restaura el saldo', async () => {
    const before = await alice(() => balance(ACC))
    const b = uuid()
    await alice(() =>
      doImport(b, [
        { row: 2, date: '2026-10-01', type: 'expense', amount: '40.00', description: 'a', fingerprint: 'rev#1' },
        { row: 3, date: '2026-10-02', type: 'income', amount: '10.00', description: 'b', fingerprint: 'rev#2' },
      ]),
    )
    expect(await alice(() => balance(ACC))).toBeCloseTo(before - 30, 2)

    const res = await alice(() => db.query<{ n: number }>(`select public.revert_import($1) as n`, [b]))
    expect(res.rows[0]!.n).toBe(2)
    expect(await alice(() => balance(ACC))).toBeCloseTo(before, 2)
    expect(await count(`public.transactions where import_batch_id = $1`, [b])).toBe(0)

    const batch = (await db.query<{ status: string; reverted_at: string | null }>(`select status, reverted_at from public.import_batches where id = $1`, [b])).rows[0]!
    expect(batch.status).toBe('reverted')
    expect(batch.reverted_at).not.toBeNull()
    // las filas siguen en el historial, con la referencia al movimiento anulada
    const r = (await db.query<{ status: string; transaction_id: string | null }>(`select status, transaction_id from public.import_rows where batch_id = $1`, [b])).rows
    expect(r).toHaveLength(2)
    expect(r.every((x) => x.status === 'imported' && x.transaction_id === null)).toBe(true)
  })

  it('es idempotente y permite reimportar el mismo extracto tras revertir', async () => {
    const b = uuid()
    const rows: Row[] = [{ row: 2, date: '2026-11-01', type: 'expense', amount: '3.00', description: 'z', fingerprint: 'again#1' }]
    await alice(() => doImport(b, rows))
    await alice(() => db.query(`select public.revert_import($1)`, [b]))
    expect((await alice(() => db.query<{ n: number }>(`select public.revert_import($1) as n`, [b]))).rows[0]!.n).toBe(0)
    await alice(() => doImport(uuid(), rows)) // la huella quedó libre
    expect(await count(`public.transactions where import_fingerprint = 'again#1'`)).toBe(1)
  })

  it('no se puede revertir el lote de otra persona ni uno inexistente', async () => {
    const b = uuid()
    await alice(() => doImport(b, [{ row: 2, date: '2026-11-02', type: 'expense', amount: '3.00', description: 'z', fingerprint: 'own#1' }]))
    await expect(bob(() => db.query(`select public.revert_import($1)`, [b]))).rejects.toThrow(/not found/)
    await expect(alice(() => db.query(`select public.revert_import($1)`, [uuid()]))).rejects.toThrow(/not found/)
    expect(await count(`public.transactions where import_batch_id = $1`, [b])).toBe(1)
  })

  it('si se borra a mano un movimiento importado, el historial lo conserva sin enlace', async () => {
    const b = uuid()
    await alice(() => doImport(b, [{ row: 2, date: '2026-11-03', type: 'expense', amount: '3.00', description: 'borrame', fingerprint: 'del#1' }]))
    await alice(() => db.query(`delete from public.transactions where import_batch_id = $1`, [b]))
    const r = (await db.query<{ transaction_id: string | null }>(`select transaction_id from public.import_rows where batch_id = $1`, [b])).rows
    expect(r).toEqual([{ transaction_id: null }])
  })
})

describe('integridad', () => {
  it('una cuenta con importaciones no se puede borrar (se archiva)', async () => {
    const acc = await alice(async () => (await db.query<{ id: string }>(`insert into public.accounts (name) values ('Temporal') returning id`)).rows[0]!.id)
    await alice(() => doImport(uuid(), [{ row: 2, date: '2026-11-05', type: 'expense', amount: '1', description: 'x' }], [], acc))
    await expect(alice(() => db.query(`delete from public.accounts where id = $1`, [acc]))).rejects.toThrow(/foreign key|violates/i)
  })
  it('los movimientos importados cuentan en las vistas (resumen mensual y patrimonio) como cualquier otro', async () => {
    const m = await alice(() => db.query<{ expense: string }>(`select expense from public.monthly_summary('2026-12-20', 12) where month_start = '2026-03-01'`))
    expect(Number(m.rows[0]!.expense)).toBeGreaterThanOrEqual(12.5)
  })
})
