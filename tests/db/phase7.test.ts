import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const shim = readFileSync(join(__dirname, 'supabase-shim.sql'), 'utf8')
const migrations = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFileSync(join(root, 'supabase/migrations', f), 'utf8'))

const ALICE = '11111111-1111-1111-1111-111111111111'
const CARLA = '33333333-3333-3333-3333-333333333333'
const TODAY = '2026-12-22'

// Tablas que exporta/restaura la copia (mismo orden que la app)
const TABLES = ['accounts', 'categories', 'transfers', 'transactions', 'recurring_rules', 'scheduled_transactions', 'budgets',
  'savings_goals', 'goal_contributions', 'debts', 'debt_payments', 'instruments', 'investment_trades', 'investment_prices', 'fx_rates'] as const

async function makeDb() {
  const d = new PGlite()
  await d.exec(shim)
  for (const m of migrations) await d.exec(m)
  return d
}
type Db = PGlite
async function as<T>(d: Db, uid: string, fn: () => Promise<T>): Promise<T> {
  await d.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`)
  try { return await fn() } finally { await d.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`) }
}
const q = async <T = Record<string, unknown>>(d: Db, sql: string, p: unknown[] = []) => (await d.query<T>(sql, p)).rows
const count = async (d: Db, sql: string, p: unknown[] = []) => Number((await q<{ c: string }>(d, `select count(*) c from ${sql}`, p))[0]!.c)

let seq = 0
const uuid = () => `dddddddd-0000-4000-8000-${String(++seq).padStart(12, '0')}`

/** Lo que haría la app al exportar: leer cada tabla con RLS y volcarla como JSON. */
async function exportTables(d: Db, uid: string): Promise<Record<string, unknown[]>> {
  return as(d, uid, async () => {
    const out: Record<string, unknown[]> = {}
    for (const t of TABLES) {
      const rows = await q<{ j: unknown }>(d, `select to_jsonb(t) j from public.${t} t order by 1`)
      out[t] = rows.map((r) => r.j)
    }
    return out
  })
}
const restore = (d: Db, uid: string, tables: unknown, dry = false) =>
  as(d, uid, async () => (await q<{ r: Record<string, { total: number; inserted: number; skipped: number }> }>(d, `select public.restore_backup($1::jsonb, $2) r`, [JSON.stringify(tables), dry]))[0]!.r)

let A: Db, B: Db
let BANK: string, BROKER: string, FOOD: string, SALARY: string
let backup: Record<string, unknown[]>

beforeAll(async () => {
  A = await makeDb()
  B = await makeDb()
  await A.query(`insert into auth.users (id, email) values ($1, 'a@t.dev')`, [ALICE])
  await B.query(`insert into auth.users (id, email) values ($1, 'c@t.dev'), ($2, 'a2@t.dev')`, [CARLA, ALICE])

  await as(A, ALICE, async () => {
    const acc = async (name: string, bal: number) =>
      (await q<{ id: string }>(A, `insert into public.accounts (name, initial_balance, initial_balance_date) values ($1, $2, '2026-01-01') returning id`, [name, bal]))[0]!.id
    BANK = await acc('Banco', 5000)
    BROKER = await acc('Broker', 2000)
    const cats = await q<{ id: string; name: string; kind: string }>(A, `select id, name, kind from public.categories`)
    FOOD = cats.find((c) => c.kind === 'expense')!.id
    SALARY = cats.find((c) => c.kind === 'income')!.id
    const tx = (acc_: string, type: string, amount: number, on: string, cat: string | null, desc: string) =>
      q(A, `insert into public.transactions (account_id, type, amount, occurred_on, category_id, description) values ($1,$2::public.transaction_type,$3,$4,$5,$6)`, [acc_, type, amount, on, cat, desc])
    await tx(BANK, 'income', 2500, '2026-12-01', SALARY, 'Nómina')
    await tx(BANK, 'expense', 123.45, '2026-12-05', FOOD, 'Compra "especial"; con coma, y ñ')
    await tx(BANK, 'expense', 60, '2026-11-20', FOOD, 'Noviembre')
    await q(A, `select public.create_transfer($1, $2, $3, 300, '2026-12-10', 'Ahorro')`, [uuid(), BANK, BROKER])
    await q(A, `select public.save_recurring_rule($1::uuid,$2::uuid,null,$3::uuid,'expense',50,'Gimnasio',null,'monthly',null,'2026-12-01',null,true,$4::date)`, [uuid(), BANK, FOOD, TODAY])
    await q(A, `insert into public.budgets (category_id, amount) values ($1, 400)`, [FOOD])
    const goal = (await q<{ id: string }>(A, `insert into public.savings_goals (name, target_amount) values ('Viaje', 1000) returning id`))[0]!.id
    await q(A, `insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 200, '2026-12-02')`, [goal])
    await q(A, `select public.save_debt($1::uuid,'Banco Test','personal_loan',10000,8000,'2026-06-01',3.6,500,'monthly','2026-01-15','2030-01-15','2027-01-15',$2::uuid,null)`, [uuid(), BANK])
    const inst = (await q<{ id: string }>(A, `insert into public.instruments (kind, name, symbol) values ('stock','Acme','ACME') returning id`))[0]!.id
    await q(A, `select public.record_trade($1::uuid,$2::uuid,'buy',10,100,1,1,'2026-12-01',$3::uuid,null)`, [uuid(), inst, BROKER])
    await q(A, `insert into public.investment_prices (instrument_id, price, as_of, source) values ($1, 120, '2026-12-20T10:00:00Z', 'manual')`, [inst])
    await q(A, `insert into public.fx_rates (currency, rate, as_of, source) values ('USD', 0.92, '2026-12-20T10:00:00Z', 'frankfurter')`)
  })
  backup = await exportTables(A, ALICE)
})
afterAll(async () => { await A.close(); await B.close() })

const balances = async (d: Db, uid: string) =>
  as(d, uid, async () => Object.fromEntries((await q<{ name: string; balance: string }>(d,
    `select a.name, b.balance from public.account_balances b join public.accounts a on a.id = b.account_id order by a.name`)).map((r) => [r.name, Number(r.balance)])))
const netWorth = async (d: Db, uid: string) =>
  as(d, uid, async () => { const r = (await q<{ assets: string; liabilities: string; investments: string }>(d, `select * from public.net_worth_history($1::date, 1)`, [TODAY]))[0]!; return [Number(r.assets), Number(r.liabilities), Number(r.investments)] })

describe('copia de seguridad: restaurar en una base nueva', () => {
  it('la copia contiene datos de todas las tablas relevantes', () => {
    for (const t of ['accounts', 'categories', 'transfers', 'transactions', 'recurring_rules', 'scheduled_transactions', 'budgets', 'savings_goals', 'goal_contributions', 'debts', 'instruments', 'investment_trades', 'investment_prices', 'fx_rates'] as const)
      expect(backup[t]!.length, t).toBeGreaterThan(0)
  })

  it('SIMULACRO: valida con las restricciones reales, devuelve el resumen y NO modifica nada', async () => {
    const before = await count(B, 'public.transactions')
    await expect(restore(B, CARLA, backup, true)).rejects.toMatchObject({ code: 'OBDRY' })
    let summary: Record<string, { total: number; inserted: number }> | null = null
    try { await restore(B, CARLA, backup, true) } catch (e) { summary = JSON.parse((e as Error).message) }
    expect(summary!.transactions!.inserted).toBe(backup.transactions!.length)
    expect(summary!.accounts!.inserted).toBe(backup.accounts!.length)
    expect(await count(B, 'public.transactions')).toBe(before)
    expect(await count(B, 'public.accounts')).toBe(0)
  })

  it('restaura todo: mismos saldos por cuenta, mismo patrimonio, mismos recuentos', async () => {
    const r = await restore(B, CARLA, backup)
    expect(r.transactions!.inserted).toBe(backup.transactions!.length)
    expect(r.investment_trades!.inserted).toBe(1)
    expect(await balances(B, CARLA)).toEqual(await balances(A, ALICE))
    expect(await netWorth(B, CARLA)).toEqual(await netWorth(A, ALICE))
    for (const t of ['transfers', 'recurring_rules', 'scheduled_transactions', 'budgets', 'savings_goals', 'goal_contributions', 'debts', 'instruments', 'investment_trades', 'investment_prices', 'fx_rates'])
      expect(await as(B, CARLA, () => count(B, `public.${t}`)), t).toBe(backup[t]!.length)
  })

  it('NO duplica las categorías por defecto: las equivalentes se reutilizan y los movimientos siguen con su categoría', async () => {
    const ca = await as(A, ALICE, () => count(A, 'public.categories'))
    const cb = await as(B, CARLA, () => count(B, 'public.categories'))
    expect(cb).toBe(ca)
    const names = (d: Db, uid: string) => as(d, uid, async () => (await q<{ d: string; c: string }>(d,
      `select t.description d, c.name c from public.transactions t left join public.categories c on c.id = t.category_id where t.type <> 'transfer' order by t.description`)).map((r) => `${r.d}→${r.c}`))
    expect(await names(B, CARLA)).toEqual(await names(A, ALICE))
    // el presupuesto apunta a una categoría existente de Carla
    expect(await as(B, CARLA, () => count(B, 'public.budgets b join public.categories c on c.id = b.category_id'))).toBe(1)
  })

  it('los datos restaurados son del usuario que restaura (user_id forzado), no del de la copia', async () => {
    const own = await as(B, CARLA, () => count(B, 'public.transactions'))
    const wrong = await q<{ c: string }>(B, `select count(*) c from public.transactions where user_id <> $1`, [CARLA])
    expect(Number(wrong[0]!.c)).toBe(0)
    expect(own).toBe(backup.transactions!.length)
  })

  it('es idempotente: restaurar dos veces no duplica nada (todo se omite)', async () => {
    const r = await restore(B, CARLA, backup)
    for (const t of Object.keys(r)) {
      if (t === 'categories') continue
      expect(r[t]!.inserted, t).toBe(0)
      expect(r[t]!.skipped, t).toBe(r[t]!.total)
    }
    expect(await as(B, CARLA, () => count(B, 'public.transactions'))).toBe(backup.transactions!.length)
  })

  it('NO sobrescribe: una fila existente con el mismo id pero distinto contenido se conserva', async () => {
    const t0 = backup.transactions!.find((t) => (t as { description: string }).description === 'Nómina') as { id: string }
    await as(B, CARLA, () => q(B, `update public.transactions set description = 'EDITADA' where id = $1`, [t0.id]))
    await restore(B, CARLA, backup)
    expect((await q<{ description: string }>(B, `select description from public.transactions where id = $1`, [t0.id]))[0]!.description).toBe('EDITADA')
  })
})

describe('copia de seguridad: validación y atomicidad', () => {
  const clone = () => JSON.parse(JSON.stringify(backup)) as Record<string, Record<string, unknown>[]>

  it('un movimiento con cuenta inexistente aborta TODO (nada queda a medias)', async () => {
    const bad = clone()
    bad.transactions!.push({ ...bad.transactions![0]!, id: uuid(), account_id: uuid() })
    const before = await count(B, 'public.transactions')
    await expect(restore(B, CARLA, bad)).rejects.toThrow()
    expect(await count(B, 'public.transactions')).toBe(before)
  })

  it('un importe negativo viola las restricciones y aborta todo, incluidas las tablas anteriores', async () => {
    const C = await makeDb()
    await C.query(`insert into auth.users (id, email) values ($1, 'x@t.dev')`, [CARLA])
    const bad = clone()
    bad.transactions![0]!.amount = -5
    await expect(restore(C, CARLA, bad)).rejects.toThrow()
    expect(await count(C, 'public.accounts')).toBe(0)
    expect(await count(C, 'public.transactions')).toBe(0)
    await C.close()
  })

  it('una copia de OTRO usuario en la misma base falla limpiamente y no toca los datos de nadie', async () => {
    const ca = await as(A, ALICE, () => count(A, 'public.transactions'))
    await A.query(`insert into auth.users (id, email) values ($1, 'z@t.dev')`, [CARLA])
    await expect(restore(A, CARLA, backup)).rejects.toThrow()
    expect(await as(A, CARLA, () => count(A, 'public.accounts'))).toBe(0)
    expect(await as(A, ALICE, () => count(A, 'public.transactions'))).toBe(ca)
  })

  it('rechaza entradas que no son un objeto de listas', async () => {
    await expect(as(B, CARLA, () => q(B, `select public.restore_backup('[]'::jsonb)`))).rejects.toThrow(/no válida/)
    await expect(as(B, CARLA, () => q(B, `select public.restore_backup('{"accounts": 5}'::jsonb)`))).rejects.toThrow(/lista/)
  })

  it('exige sesión: anon no puede ejecutarla', async () => {
    await expect(q(B, `select public.restore_backup('{}'::jsonb)`)).rejects.toThrow(/Sesión requerida/)
    await B.exec(`set role anon`)
    try { await expect(q(B, `select public.restore_backup('{}'::jsonb)`)).rejects.toThrow(/permission denied/) } finally { await B.exec(`reset role`) }
  })
})
