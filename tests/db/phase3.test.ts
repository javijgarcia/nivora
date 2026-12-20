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
const TODAY = '2026-12-20'

async function asUser<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
}
const alice = <T>(fn: () => Promise<T>) => asUser(ALICE, fn)
const n = (v: unknown) => Number(v)

let A: string, B: string, C: string, D: string, E: string

async function history(months = 6, as = ALICE) {
  const r = await asUser(as, () =>
    db.query<{ month_start: Date | string; is_current: boolean; accounts: number; assets: string; liabilities: string }>(
      `select * from public.net_worth_history($1::date, $2)`, [TODAY, months]))
  return r.rows.map((x) => ({
    month: String(x.month_start instanceof Date ? x.month_start.toISOString().slice(0, 10) : x.month_start),
    current: x.is_current,
    accounts: n(x.accounts),
    assets: n(x.assets),
    liabilities: n(x.liabilities),
  }))
}
async function summary(months = 6, as = ALICE) {
  const r = await asUser(as, () =>
    db.query<{ month_start: Date | string; income: string; expense: string }>(
      `select * from public.monthly_summary($1::date, $2)`, [TODAY, months]))
  return r.rows.map((x) => ({
    month: String(x.month_start instanceof Date ? x.month_start.toISOString().slice(0, 10) : x.month_start),
    income: n(x.income),
    expense: n(x.expense),
  }))
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  for (const m of migrations) await db.exec(m)
  await db.query(`insert into auth.users (id, email) values ($1, 'a@t.dev'), ($2, 'b@t.dev')`, [ALICE, BOB])

  await alice(async () => {
    const ins = async (name: string, initial: number, date: string, extra = '') =>
      (await db.query<{ id: string }>(
        `insert into public.accounts (name, initial_balance, initial_balance_date ${extra ? ', ' + extra.split('=')[0] : ''})
         values ($1, $2, $3 ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [name, initial, date])).rows[0]!.id
    A = await ins('A corriente', 1000, '2026-01-01')
    B = await ins('B nueva', 0, '2026-10-15')
    C = await ins('C tarjeta', -200, '2026-01-01')
    D = await ins('D excluida', 0, '2026-01-01', 'include_in_net_worth=false')
    E = await ins('E archivada', 5000, '2026-01-01')

    const tx = (acc: string, type: string, amount: number, date: string, status = 'posted') =>
      db.query(`insert into public.transactions (account_id, type, amount, occurred_on, status, description) values ($1,$2,$3,$4,$5,'t')`, [acc, type, amount, date, status])
    await tx(A, 'income', 500, '2026-10-31')
    await tx(A, 'expense', 100, '2026-11-01')
    await tx(A, 'expense', 1, '2026-11-30')
    await tx(A, 'expense', 999, '2026-11-10', 'pending')
    await tx(A, 'expense', 77, '2025-12-31') // anterior al saldo inicial: no cuenta
    await tx(A, 'expense', 2, '2026-12-01')
    await tx(A, 'expense', 50, '2026-12-05')
    await tx(A, 'expense', 30, '2026-12-28') // realizado con fecha futura
    await tx(B, 'income', 40, '2026-11-20')
    await tx(D, 'expense', 13, '2026-12-02')
    await tx(E, 'income', 7, '2026-12-01')
    await db.query(`select public.create_transfer(gen_random_uuid(), $1, $2, 10, '2026-11-15', 'a D')`, [A, D])
    await db.query(`select public.create_transfer(gen_random_uuid(), $1, $2, 200, '2026-12-10', 'paga tarjeta')`, [A, C])
    await db.query(`update public.accounts set is_archived = true where id = $1`, [E])
  })
})
afterAll(async () => {
  await db.close()
})

describe('net_worth_history', () => {
  it('devuelve p_months puntos en orden, el último es «ahora»', async () => {
    const h = await history(6)
    expect(h.map((p) => p.month)).toEqual(['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'])
    expect(h.map((p) => p.current)).toEqual([false, false, false, false, false, true])
  })

  it('cada mes refleja el saldo a fin de mes (cuenta nueva, pendientes, traspaso a cuenta excluida)', async () => {
    const h = await history(6)
    // jul–sep: A 1000, tarjeta -200 (B aún no existe)
    for (const p of h.slice(0, 3)) expect(p).toMatchObject({ accounts: 2, assets: 1000, liabilities: 200 })
    // oct: A 1500, B 0 (existe desde el 15/10), tarjeta -200
    expect(h[3]).toMatchObject({ accounts: 3, assets: 1500, liabilities: 200 })
    // nov: A 1500 -100 -1 -10 (traspaso a D excluida) = 1389 · B 40 · pendiente de 999 ignorado
    expect(h[4]).toMatchObject({ accounts: 3, assets: 1429, liabilities: 200 })
    // dic (ahora): A 1389 -2 -50 -30 -200 = 1107 · B 40 · tarjeta -200 +200 = 0 (el movimiento anterior a su saldo inicial no cuenta)
    expect(h[5]).toMatchObject({ accounts: 3, assets: 1147, liabilities: 0 })
  })

  it('el punto actual coincide EXACTAMENTE con la vista account_balances', async () => {
    const cur = (await history(1))[0]!
    const bal = await alice(() => db.query<{ s: string }>(
      `select sum(b.balance) as s from public.account_balances b join public.accounts a on a.id = b.account_id
        where not a.is_archived and a.include_in_net_worth and a.currency = 'EUR'`))
    expect(cur.assets - cur.liabilities).toBeCloseTo(n(bal.rows[0]!.s), 2)
  })

  it('un traspaso entre cuentas incluidas no cambia el patrimonio', async () => {
    const before = (await history(1))[0]!
    await alice(() => db.query(`select public.create_transfer(gen_random_uuid(), $1, $2, 15, '2026-12-11', 'x')`, [A, B]))
    const after = (await history(1))[0]!
    expect(after.assets - after.liabilities).toBeCloseTo(before.assets - before.liabilities, 2)
  })

  it('limita p_months a 1..36', async () => {
    expect((await history(0)).length).toBe(1)
    expect((await history(1000)).length).toBe(36)
  })

  it('RLS: otro usuario no ve nada; anon no puede ejecutar', async () => {
    const h = await history(3, BOB)
    expect(h.every((p) => p.accounts === 0 && p.assets === 0 && p.liabilities === 0)).toBe(true)
    await db.exec('set role anon')
    await expect(db.query(`select * from public.net_worth_history('2026-12-20', 3)`)).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
  })
})

describe('monthly_summary', () => {
  it('ingresos y gastos realizados por mes; meses vacíos a 0; orden ascendente', async () => {
    const s = await summary(6)
    expect(s.map((x) => x.month)).toEqual(['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'])
    for (const x of s.slice(0, 3)) expect(x).toMatchObject({ income: 0, expense: 0 })
    expect(s[3]).toMatchObject({ income: 500, expense: 0 })
    // nov: ingreso 40 · gastos 100 + 1 (el del día 30 cuenta en noviembre); el pendiente y los traspasos no cuentan
    expect(s[4]).toMatchObject({ income: 40, expense: 101 })
    // dic: ingreso 7 (cuenta archivada, sí cuenta: el ingreso ocurrió) · gastos 2 + 50 + 30 · la cuenta excluida (13) no cuenta
    expect(s[5]).toMatchObject({ income: 7, expense: 82 })
  })

  it('los traspasos nunca son ingreso ni gasto', async () => {
    const total = (await summary(6)).reduce((a, x) => a + x.income + x.expense, 0)
    expect(total).toBe(500 + 40 + 101 + 7 + 82)
  })

  it('RLS: otro usuario ve ceros', async () => {
    expect((await summary(6, BOB)).every((x) => x.income === 0 && x.expense === 0)).toBe(true)
  })
})

describe('dashboard_preferences.layout', () => {
  const set = (layout: string) =>
    alice(() => db.query(`update public.dashboard_preferences set layout = $1::jsonb where user_id = $2`, [layout, ALICE]))

  it('acepta un layout válido', async () => {
    const r = await set('[{"id":"accounts","visible":true},{"id":"net_worth","visible":false}]')
    expect(r.affectedRows).toBe(1)
  })
  it('rechaza formas inválidas', async () => {
    await expect(set('{"id":"x"}')).rejects.toThrow()
    await expect(set('[{"id":"x"}]')).rejects.toThrow()
    await expect(set('[{"id":1,"visible":true}]')).rejects.toThrow()
    await expect(set('[{"id":"","visible":true}]')).rejects.toThrow()
    await expect(set(JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ id: `m${i}`, visible: true }))))).rejects.toThrow()
  })
  it('un usuario no puede tocar el layout de otro', async () => {
    const r = await asUser(BOB, () => db.query(`update public.dashboard_preferences set layout = '[]'::jsonb where user_id = $1`, [ALICE]))
    expect(r.affectedRows).toBe(0)
  })
})
