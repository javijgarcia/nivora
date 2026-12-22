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
const TODAY = '2026-12-21'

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

let A: string, B: string, X: string, ARCH: string, GASTO: string, SUB: string, INGRESO: string, BOB_ACC: string
let seq = 0
const uuid = () => `bbbbbbbb-0000-4000-8000-${String(++seq).padStart(12, '0')}`
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
const count = async (sql: string, p: unknown[] = []) => Number((await q<{ c: string }>(`select count(*) c from ${sql}`, p))[0]!.c)
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v))

interface Rule {
  id?: string; account?: string; to?: string | null; category?: string | null; type?: string; amount?: number | string
  description?: string; frequency?: string; custom?: number | null; start?: string; end?: string | null; active?: boolean; today?: string
}
async function saveRule(o: Rule = {}) {
  const id = o.id ?? uuid()
  await q(
    `select public.save_recurring_rule($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::public.transaction_type,$6::numeric,$7,null,$8::public.recurrence_frequency,$9::int,$10::date,$11::date,$12::boolean,$13::date)`,
    [id, o.account ?? A, o.to ?? null, o.category === undefined ? GASTO : o.category, o.type ?? 'expense', o.amount ?? 10, o.description ?? 'Regla', o.frequency ?? 'monthly',
      o.custom ?? null, o.start ?? TODAY, o.end ?? null, o.active ?? true, o.today ?? TODAY],
  )
  return id
}
const occ = async (rule: string, status?: string) =>
  (await q<{ scheduled_on: unknown; status: string; amount: string; is_override: boolean; original_on: unknown }>(
    `select scheduled_on, original_on, status, amount, is_override from public.scheduled_transactions where rule_id = $1 ${status ? `and status = '${status}'` : ''} order by original_on`, [rule]))
const dates = async (rule: string, status?: string) => (await occ(rule, status)).map((r) => day(r.scheduled_on))
const balance = async (acc: string) => Number((await q<{ balance: string }>(`select balance from public.account_balances where account_id = $1`, [acc]))[0]!.balance)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  for (const m of migrations) await db.exec(m)
  await db.query(`insert into auth.users (id, email) values ($1, 'a@t.dev'), ($2, 'b@t.dev')`, [ALICE, BOB])
  await alice(async () => {
    const acc = async (name: string, extra = '') =>
      (await q<{ id: string }>(`insert into public.accounts (name, initial_balance, initial_balance_date ${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, 1000, '2026-01-01' ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [name]))[0]!.id
    A = await acc('P5 A'); B = await acc('P5 B'); X = await acc('P5 excluida', 'include_in_net_worth=false'); ARCH = await acc('P5 archivada', 'is_archived=true')
    GASTO = (await q<{ id: string }>(`insert into public.categories (name, kind) values ('P5 gasto','expense') returning id`))[0]!.id
    SUB = (await q<{ id: string }>(`insert into public.categories (name, kind, parent_id) values ('P5 sub','expense',$1) returning id`, [GASTO]))[0]!.id
    INGRESO = (await q<{ id: string }>(`insert into public.categories (name, kind) values ('P5 ingreso','income') returning id`))[0]!.id
  })
  await bob(async () => {
    BOB_ACC = (await q<{ id: string }>(`insert into public.accounts (name) values ('Bob') returning id`))[0]!.id
  })
})
afterAll(async () => db.close())

describe('occurrence_date', () => {
  const od = async (start: string, f: string, k: number, custom: number | null = null) =>
    day((await q<{ d: unknown }>(`select public.occurrence_date($1::date, $2::public.recurrence_frequency, $3::int, $4::int) d`, [start, f, custom, k]))[0]!.d)
  it('mensual: el día 31 cae en fin de mes corto y VUELVE al 31 (no se arrastra)', async () => {
    expect(await od('2026-01-31', 'monthly', 0)).toBe('2026-01-31')
    expect(await od('2026-01-31', 'monthly', 1)).toBe('2026-02-28')
    expect(await od('2026-01-31', 'monthly', 2)).toBe('2026-03-31')
    expect(await od('2026-01-31', 'monthly', 3)).toBe('2026-04-30')
    expect(await od('2028-01-31', 'monthly', 1)).toBe('2028-02-29')
  })
  it('anual desde 29-feb: 28-feb en años no bisiestos', async () => {
    expect(await od('2024-02-29', 'yearly', 1)).toBe('2025-02-28')
    expect(await od('2024-02-29', 'yearly', 4)).toBe('2028-02-29')
  })
  it('semanal, quincenal, bimestral, trimestral, semestral y personalizada', async () => {
    expect(await od('2026-12-21', 'weekly', 2)).toBe('2027-01-04')
    expect(await od('2026-12-21', 'biweekly', 1)).toBe('2027-01-04')
    expect(await od('2026-11-15', 'bimonthly', 1)).toBe('2027-01-15')
    expect(await od('2026-11-15', 'quarterly', 1)).toBe('2027-02-15')
    expect(await od('2026-11-15', 'semiannual', 1)).toBe('2027-05-15')
    expect(await od('2026-12-21', 'custom', 3, 10)).toBe('2027-01-20')
  })
})

describe('series y generación idempotente', () => {
  it('crea las ocurrencias previstas hasta el horizonte y NINGÚN movimiento real', async () => {
    const txBefore = await count('public.transactions')
    const id = await alice(() => saveRule({ frequency: 'monthly', start: '2026-12-25' }))
    const d = await alice(() => dates(id))
    expect(d[0]).toBe('2026-12-25')
    expect(d).toHaveLength(12) // horizonte de 366 días: hasta el 22-dic-2027
    expect(d.at(-1)).toBe('2027-11-25')
    expect(await count('public.transactions')).toBe(txBefore)
  })
  it('no genera pasado: una regla que empezó hace meses solo genera desde hoy', async () => {
    const id = await alice(() => saveRule({ frequency: 'monthly', start: '2026-06-05' }))
    expect((await alice(() => dates(id)))[0]).toBe('2027-01-05')
  })
  it('materializar muchas veces no duplica (idempotente)', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-22' }))
    const n1 = (await alice(() => dates(id))).length
    await alice(() => q(`select public.materialize_recurring($1::date)`, [TODAY]))
    await alice(() => q(`select public.materialize_recurring($1::date)`, [TODAY]))
    await alice(() => saveRule({ id, frequency: 'weekly', start: '2026-12-22' })) // reguardar igual
    expect((await alice(() => dates(id))).length).toBe(n1)
    expect(await count('public.scheduled_transactions where rule_id = $1', [id])).toBe(n1)
  })
  it('al reabrir la app días después genera lo que faltaba, como vencido', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-21' }))
    await alice(() => q(`select public.materialize_recurring($1::date)`, ['2027-01-12']))
    // simula que no se abrió la app: retrocedemos el marcador y borramos lo posterior
    await q(`delete from public.scheduled_transactions where rule_id = $1 and original_on > '2026-12-21'`, [id])
    await q(`update public.recurring_rules set materialized_through = '2026-12-21' where id = $1`, [id])
    await alice(() => q(`select public.materialize_recurring($1::date)`, ['2027-01-12']))
    const d = await alice(() => dates(id))
    expect(d.slice(0, 4)).toEqual(['2026-12-21', '2026-12-28', '2027-01-04', '2027-01-11'])
  })
  it('respeta la fecha final y las reglas pausadas', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-21', end: '2027-01-10' }))
    expect(await alice(() => dates(id))).toEqual(['2026-12-21', '2026-12-28', '2027-01-04'])
    const paused = await alice(() => saveRule({ active: false, frequency: 'weekly' }))
    expect(await alice(() => dates(paused))).toEqual([])
  })
  it('la cron (materialize_recurring_all) funciona para todos los usuarios y NO la pueden ejecutar los usuarios', async () => {
    const bid = await bob(() => saveRule({ account: BOB_ACC, category: null, frequency: 'weekly', start: '2027-02-01', today: TODAY }))
    await q(`update public.recurring_rules set materialized_through = '2026-12-31' where id = $1`, [bid])
    await q(`select public.materialize_recurring_all($1::date, 400)`, ['2027-03-01'])
    expect(await count('public.scheduled_transactions where rule_id = $1', [bid])).toBeGreaterThan(5)
    await expect(alice(() => q(`select public.materialize_recurring_all($1::date)`, [TODAY]))).rejects.toThrow(/permission/)
  })
  it('validaciones: traspaso necesita destino distinto, gasto no puede tener destino, categoría del tipo correcto, personalizada con días', async () => {
    await expect(alice(() => saveRule({ type: 'transfer', category: null, to: null }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ type: 'transfer', category: null, to: A }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ type: 'expense', to: B }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ type: 'expense', category: INGRESO }))).rejects.toThrow(/kind/)
    await expect(alice(() => saveRule({ frequency: 'custom', custom: null }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ frequency: 'monthly', custom: 5 }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ amount: 0 }))).rejects.toThrow(/check/)
    await expect(alice(() => saveRule({ start: '2026-12-21', end: '2026-12-01' }))).rejects.toThrow(/check/)
  })
})

describe('editar la serie / una ocurrencia', () => {
  it('editar la serie regenera las FUTURAS previstas y no toca lo realizado ni lo pasado', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-21', amount: 10 }))
    const first = (await q<{ id: string }>(`select id from public.scheduled_transactions where rule_id = $1 order by original_on limit 1`, [id]))[0]!.id
    await alice(() => q(`select public.complete_scheduled($1)`, [first]))
    // pasa una semana y se sube el importe
    await alice(() => saveRule({ id, frequency: 'weekly', start: '2026-12-21', amount: 25, today: '2026-12-29' }))
    const rows = await alice(() => occ(id))
    expect(rows[0]).toMatchObject({ status: 'done', amount: '10.00' }) // lo realizado, intacto
    expect(rows[1]).toMatchObject({ status: 'planned', amount: '10.00' }) // 28-dic: pasado, intacto
    expect(rows[2]).toMatchObject({ status: 'planned', amount: '25.00' }) // 4-ene: futuro, nuevo importe
    expect(rows.length).toBe(new Set(rows.map((r) => day(r.original_on))).size) // sin duplicados
  })
  it('editar UNA ocurrencia la marca como override y la serie no la pisa; moverla no genera un duplicado', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2027-01-04', amount: 10 }))
    const second = (await q<{ id: string }>(`select id from public.scheduled_transactions where rule_id = $1 order by original_on offset 1 limit 1`, [id]))[0]!.id
    await alice(() => q(`update public.scheduled_transactions set amount = 99, scheduled_on = '2027-01-13' where id = $1`, [second]))
    const mid = await alice(() => occ(id))
    expect(mid[1]).toMatchObject({ is_override: true, amount: '99.00' })
    expect(day(mid[1]!.original_on)).toBe('2027-01-11')
    await alice(() => saveRule({ id, frequency: 'weekly', start: '2027-01-04', amount: 30 }))
    const after = await alice(() => occ(id))
    expect(after[1]).toMatchObject({ is_override: true, amount: '99.00' })
    expect(after.filter((r) => day(r.original_on) === '2027-01-11')).toHaveLength(1) // no reaparece la original
    expect(after[2]).toMatchObject({ is_override: false, amount: '30.00' })
  })
  it('pausar la serie elimina lo previsto futuro; reanudarla lo regenera', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-21' }))
    await alice(() => saveRule({ id, frequency: 'weekly', start: '2026-12-21', active: false }))
    expect(await alice(() => dates(id, 'planned'))).toEqual([])
    await alice(() => saveRule({ id, frequency: 'weekly', start: '2026-12-21', active: true }))
    expect((await alice(() => dates(id, 'planned'))).length).toBeGreaterThan(50)
  })
  it('borrar la serie borra lo previsto pero conserva el historial realizado', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly', start: '2026-12-21' }))
    const first = (await q<{ id: string }>(`select id from public.scheduled_transactions where rule_id = $1 order by original_on limit 1`, [id]))[0]!.id
    await alice(() => q(`select public.complete_scheduled($1)`, [first]))
    await alice(() => q(`select public.delete_recurring_rule($1)`, [id]))
    expect(await count('public.recurring_rules where id = $1', [id])).toBe(0)
    expect(await count('public.scheduled_transactions where id = $1 and status = $2 and rule_id is null', [first, 'done'])).toBe(1)
    expect(await count(`public.scheduled_transactions where original_on > '2026-12-22' and status = 'planned' and description = 'Regla' and id in (select id from public.scheduled_transactions where rule_id = $1)`, [id])).toBe(0)
    await expect(bob(() => q(`select public.delete_recurring_rule($1)`, [id]))).rejects.toThrow(/not found/)
  })
})

describe('realizar / omitir / reabrir', () => {
  const oneOff = async (o: { type?: string; amount?: number; to?: string | null; category?: string | null; on?: string; account?: string } = {}) =>
    (await q<{ id: string }>(
      `insert into public.scheduled_transactions (account_id, to_account_id, category_id, type, amount, description, scheduled_on, original_on)
       values ($1,$2,$3,$4::public.transaction_type,$5,'Evento',$6,$6) returning id`,
      [o.account ?? A, o.to ?? null, o.category === undefined ? GASTO : o.category, o.type ?? 'expense', o.amount ?? 50, o.on ?? '2026-12-23'],
    ))[0]!.id

  it('marcar realizada crea EXACTAMENTE un movimiento real y mueve el saldo; repetir no duplica', async () => {
    const id = await alice(() => oneOff({ amount: 50 }))
    const before = await alice(() => balance(A))
    const r1 = await alice(() => q<{ r: { transaction_id: string; already_done: boolean } }>(`select public.complete_scheduled($1) r`, [id]))
    const r2 = await alice(() => q<{ r: { transaction_id: string; already_done: boolean } }>(`select public.complete_scheduled($1) r`, [id]))
    expect(r1[0]!.r.already_done).toBe(false)
    expect(r2[0]!.r).toMatchObject({ already_done: true, transaction_id: r1[0]!.r.transaction_id })
    expect(await count('public.transactions where id = $1', [r1[0]!.r.transaction_id])).toBe(1)
    expect(before - (await alice(() => balance(A)))).toBeCloseTo(50, 2)
    const tx = (await q<{ status: string; amount: string; type: string; occurred_on: unknown }>(`select status, amount, type, occurred_on from public.transactions where id = $1`, [r1[0]!.r.transaction_id]))[0]!
    expect(tx).toMatchObject({ status: 'posted', amount: '50.00', type: 'expense' })
    expect(day(tx.occurred_on)).toBe('2026-12-23')
  })
  it('permite ajustar importe, fecha y concepto reales al confirmar (el previsto no cambia)', async () => {
    const id = await alice(() => oneOff({ amount: 50, type: 'income', category: INGRESO }))
    const r = await alice(() => q<{ r: { transaction_id: string } }>(`select public.complete_scheduled($1,'2026-12-24'::date,52.35,'Nómina real') r`, [id]))
    const tx = (await q<{ amount: string; description: string; occurred_on: unknown; type: string }>(`select amount, description, occurred_on, type from public.transactions where id = $1`, [r[0]!.r.transaction_id]))[0]!
    expect(tx).toMatchObject({ amount: '52.35', description: 'Nómina real', type: 'income' })
    expect(day(tx.occurred_on)).toBe('2026-12-24')
    expect(Number((await q<{ amount: string }>(`select amount from public.scheduled_transactions where id = $1`, [id]))[0]!.amount)).toBe(50)
  })
  it('un traspaso previsto crea traspaso real con dos patas y neto 0 entre cuentas propias', async () => {
    const id = await alice(() => oneOff({ type: 'transfer', category: null, to: B, amount: 120 }))
    const [a0, b0] = await alice(async () => [await balance(A), await balance(B)])
    const r = await alice(() => q<{ r: { transfer_id: string } }>(`select public.complete_scheduled($1) r`, [id]))
    expect(await count('public.transactions where transfer_id = $1', [r[0]!.r.transfer_id])).toBe(2)
    expect(a0 - (await alice(() => balance(A)))).toBeCloseTo(120, 2)
    expect((await alice(() => balance(B))) - b0).toBeCloseTo(120, 2)
  })
  it('omitida no se puede realizar; reabrir la deja prevista otra vez', async () => {
    const id = await alice(() => oneOff())
    await alice(() => q(`select public.skip_scheduled($1)`, [id]))
    await expect(alice(() => q(`select public.complete_scheduled($1)`, [id]))).rejects.toThrow(/skipped/)
    await alice(() => q(`select public.reopen_scheduled($1)`, [id]))
    expect((await q<{ status: string }>(`select status from public.scheduled_transactions where id = $1`, [id]))[0]!.status).toBe('planned')
  })
  it('reabrir una realizada borra su movimiento real y restaura el saldo', async () => {
    const id = await alice(() => oneOff({ amount: 33 }))
    const before = await alice(() => balance(A))
    await alice(() => q(`select public.complete_scheduled($1)`, [id]))
    await alice(() => q(`select public.reopen_scheduled($1)`, [id]))
    expect(await alice(() => balance(A))).toBeCloseTo(before, 2)
    const s = (await q<{ status: string; transaction_id: string | null; completed_on: unknown }>(`select status, transaction_id, completed_on from public.scheduled_transactions where id = $1`, [id]))[0]!
    expect(s).toMatchObject({ status: 'planned', transaction_id: null, completed_on: null })
    // y se puede volver a realizar una vez
    await alice(() => q(`select public.complete_scheduled($1)`, [id]))
    expect(await count('public.transactions where id = (select transaction_id from public.scheduled_transactions where id = $1)', [id])).toBe(1)
  })
  it('no se puede omitir una realizada; ajena o inexistente → not found', async () => {
    const id = await alice(() => oneOff())
    await alice(() => q(`select public.complete_scheduled($1)`, [id]))
    await expect(alice(() => q(`select public.skip_scheduled($1)`, [id]))).rejects.toThrow(/completed/)
    await expect(bob(() => q(`select public.complete_scheduled($1)`, [id]))).rejects.toThrow(/not found/)
    await expect(alice(() => q(`select public.complete_scheduled($1)`, [uuid()]))).rejects.toThrow(/not found/)
  })
  it('lo previsto NO afecta al saldo real ni a los totales hasta que se realiza', async () => {
    const before = await alice(() => balance(A))
    await alice(() => oneOff({ amount: 777 }))
    expect(await alice(() => balance(A))).toBeCloseTo(before, 2)
  })
})

describe('balance_forecast', () => {
  it('saldo actual + previsto a 7/30/90 días; incluye vencidos; excluye cuentas fuera del patrimonio; traspasos internos = 0', async () => {
    // cuenta aislada: solo A y B cuentan; limpiamos lo previsto anterior para controlar los números
    await q(`delete from public.scheduled_transactions`)
    await q(`delete from public.recurring_rules`)
    const add = (type: string, amount: number, on: string, acc = A, to: string | null = null, cat: string | null = null) =>
      q(`insert into public.scheduled_transactions (user_id,account_id,to_account_id,category_id,type,amount,scheduled_on,original_on) values ('${ALICE}',$1,$2,$3,$4::public.transaction_type,$5,$6,$6)`, [acc, to, cat, type, amount, on])
    await add('income', 1000, '2026-12-28', A, null, INGRESO)     // +7d
    await add('expense', 200, '2027-01-10', A, null, GASTO)       // +20d
    await add('expense', 50, '2026-12-01', A, null, GASTO)        // vencido (antes de hoy) → cuenta desde horizonte 0
    await add('transfer', 300, '2027-01-05', A, B)                // interno → 0
    await add('transfer', 80, '2027-01-06', A, X)                 // sale a cuenta fuera del conjunto → −80
    await add('expense', 999, '2027-01-07', X)                    // cuenta excluida → ignorado
    await add('expense', 400, '2027-03-01', A, null, GASTO)       // +70d
    await add('expense', 5000, '2027-06-01', A, null, GASTO)      // fuera de 90d
    const base = await alice(async () => Number((await q<{ s: string }>(`select coalesce(sum(b.balance),0) s from public.account_balances b join public.accounts a on a.id=b.account_id where not a.is_archived and a.include_in_net_worth and a.currency='EUR'`))[0]!.s))
    const f = await alice(() => q<{ horizon: number; projected: string; planned_income: string; planned_expense: string; planned_count: number }>(`select * from public.balance_forecast($1::date)`, [TODAY]))
    const by = Object.fromEntries(f.map((r) => [r.horizon, r]))
    expect(f.map((r) => r.horizon)).toEqual([0, 7, 30, 90])
    expect(Number(by[0]!.projected)).toBeCloseTo(base - 50, 2)
    expect(Number(by[7]!.projected)).toBeCloseTo(base - 50 + 1000, 2)
    expect(Number(by[30]!.projected)).toBeCloseTo(base - 50 + 1000 - 200 - 80, 2)
    expect(Number(by[90]!.projected)).toBeCloseTo(base - 50 + 1000 - 200 - 80 - 400, 2)
    expect(Number(by[30]!.planned_income)).toBe(1000)
    expect(Number(by[30]!.planned_expense)).toBe(250)
    expect(by[90]!.planned_count).toBe(6) // sin la de la cuenta excluida ni la de 5000 (fuera de 90 días)
  })
  it('sin nada previsto, el previsto = saldo actual', async () => {
    await q(`delete from public.scheduled_transactions`)
    const f = await alice(() => q<{ projected: string }>(`select projected from public.balance_forecast($1::date)`, [TODAY]))
    expect(new Set(f.map((r) => r.projected)).size).toBe(1)
  })
  it('es por usuario (RLS)', async () => {
    const f = await bob(() => q<{ projected: string }>(`select projected from public.balance_forecast($1::date) where horizon = 90`, [TODAY]))
    expect(Number(f[0]!.projected)).toBe(0 + Number((await bob(() => q<{ b: string }>(`select coalesce(sum(balance),0) b from public.account_balances`)))[0]!.b))
  })
})

describe('presupuestos', () => {
  const spend = (amount: number, on: string, cat: string, o: { type?: string; status?: string; acc?: string } = {}) =>
    q(`insert into public.transactions (user_id, account_id, category_id, type, status, amount, occurred_on, description) values ('${ALICE}',$1,$2,$3::public.transaction_type,$4::public.transaction_status,$5,$6,'g')`, [o.acc ?? A, cat, o.type ?? 'expense', o.status ?? 'posted', amount, on])
  const status = (month = '2027-02-15', as = alice) => as(() => q<{ category_id: string; amount: string; spent: string }>(`select category_id, amount, spent from public.budget_status($1::date)`, [month]))

  it('gastado = solo gastos realizados del mes; la categoría principal incluye sus subcategorías', async () => {
    await alice(async () => {
      await q(`insert into public.budgets (category_id, amount) values ($1, 300)`, [GASTO])
      await q(`insert into public.budgets (category_id, amount, alert_thresholds) values ($1, 100, '{25,50,75}')`, [SUB])
    })
    await spend(40, '2027-02-03', GASTO)
    await spend(60, '2027-02-28', SUB)
    await spend(500, '2027-03-01', GASTO)                       // otro mes
    await spend(500, '2027-01-31', GASTO)                       // otro mes
    await spend(77, '2027-02-10', GASTO, { status: 'pending' }) // pendiente: no cuenta
    await spend(33, '2027-02-11', INGRESO, { type: 'income' }).catch(() => null)
    const s = Object.fromEntries((await status()).map((r) => [r.category_id, Number(r.spent)]))
    expect(s[GASTO]).toBe(100)  // 40 + 60 de la subcategoría
    expect(s[SUB]).toBe(60)     // solo la suya
  })
  it('los traspasos entre cuentas propias NO afectan a los presupuestos', async () => {
    const before = Object.fromEntries((await status()).map((r) => [r.category_id, Number(r.spent)]))
    await alice(() => q(`select public.create_transfer($1,$2,$3,500,'2027-02-12','t')`, [uuid(), A, B]))
    const after = Object.fromEntries((await status()).map((r) => [r.category_id, Number(r.spent)]))
    expect(after).toEqual(before)
  })
  it('solo categorías de gasto, una por categoría, umbrales válidos', async () => {
    await expect(alice(() => q(`insert into public.budgets (category_id, amount) values ($1, 10)`, [INGRESO]))).rejects.toThrow(/expense/)
    await expect(alice(() => q(`insert into public.budgets (category_id, amount) values ($1, 10)`, [GASTO]))).rejects.toThrow(/unique|duplicate/)
    await expect(alice(() => q(`update public.budgets set alert_thresholds = '{}' where category_id = $1`, [GASTO]))).rejects.toThrow(/check/)
    await expect(alice(() => q(`update public.budgets set alert_thresholds = '{0}' where category_id = $1`, [GASTO]))).rejects.toThrow(/check/)
    await expect(alice(() => q(`update public.budgets set alert_thresholds = '{1,2,3,4,5,6}' where category_id = $1`, [GASTO]))).rejects.toThrow(/check/)
    await expect(alice(() => q(`update public.budgets set amount = 0 where category_id = $1`, [GASTO]))).rejects.toThrow(/check/)
  })
  it('pausados no aparecen; RLS: otro usuario no ve presupuestos', async () => {
    await alice(() => q(`update public.budgets set is_active = false where category_id = $1`, [SUB]))
    expect((await status()).map((r) => r.category_id)).toEqual([GASTO])
    await alice(() => q(`update public.budgets set is_active = true where category_id = $1`, [SUB]))
    expect(await status('2027-02-15', bob)).toEqual([])
    expect(await bob(() => count('public.budgets'))).toBe(0)
  })
})

describe('objetivos de ahorro', () => {
  it('el progreso es la suma de aportaciones (incluye retiradas) y NO crea movimientos ni dinero', async () => {
    const txBefore = await count('public.transactions')
    const sched = await count('public.scheduled_transactions')
    const goal = (await alice(() => q<{ id: string }>(`insert into public.savings_goals (name, target_amount, deadline, account_id) values ('Viaje', 2000, '2027-09-01', $1) returning id`, [A])))[0]!.id
    await alice(async () => {
      await q(`insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 500, '2026-12-01'), ($1, 300.50, '2026-12-15'), ($1, -100, '2026-12-18')`, [goal])
    })
    const p = (await alice(() => q<{ saved: string; target_amount: string }>(`select saved, target_amount from public.savings_goal_progress where id = $1`, [goal])))[0]!
    expect(Number(p.saved)).toBe(700.5)
    expect(await count('public.transactions')).toBe(txBefore)
    expect(await count('public.scheduled_transactions')).toBe(sched)
    // el patrimonio (saldos de cuentas) no cambia por crear un objetivo
    const b = await alice(() => balance(A))
    await alice(() => q(`insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 999, '2026-12-19')`, [goal]))
    expect(await alice(() => balance(A))).toBeCloseTo(b, 2)
  })
  it('un objetivo sin aportaciones tiene 0 ahorrado; borrar el objetivo borra sus aportaciones', async () => {
    const goal = (await alice(() => q<{ id: string }>(`insert into public.savings_goals (name, target_amount) values ('Vacío', 10) returning id`)))[0]!.id
    expect(Number((await alice(() => q<{ saved: string }>(`select saved from public.savings_goal_progress where id = $1`, [goal])))[0]!.saved)).toBe(0)
    await alice(() => q(`insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 5, '2026-12-01')`, [goal]))
    await alice(() => q(`delete from public.savings_goals where id = $1`, [goal]))
    expect(await count('public.goal_contributions where goal_id = $1', [goal])).toBe(0)
  })
  it('validaciones: importe objetivo > 0, aportación ≠ 0, color/nombre válidos; borrar la cuenta asociada no borra el objetivo', async () => {
    await expect(alice(() => q(`insert into public.savings_goals (name, target_amount) values ('x', 0)`))).rejects.toThrow(/check/)
    await expect(alice(() => q(`insert into public.savings_goals (name, target_amount) values ('  ', 5)`))).rejects.toThrow(/check/)
    await expect(alice(() => q(`insert into public.savings_goals (name, target_amount, color) values ('x', 5, 'rojo')`))).rejects.toThrow(/check/)
    const goal = (await alice(() => q<{ id: string }>(`insert into public.savings_goals (name, target_amount) values ('ok', 5) returning id`)))[0]!.id
    await expect(alice(() => q(`insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 0, '2026-12-01')`, [goal]))).rejects.toThrow(/check/)
    const tmp = (await alice(() => q<{ id: string }>(`insert into public.accounts (name) values ('Temp') returning id`)))[0]!.id
    const g2 = (await alice(() => q<{ id: string }>(`insert into public.savings_goals (name, target_amount, account_id) values ('conCuenta', 5, $1) returning id`, [tmp])))[0]!.id
    await alice(() => q(`delete from public.accounts where id = $1`, [tmp]))
    expect((await alice(() => q<{ account_id: string | null }>(`select account_id from public.savings_goals where id = $1`, [g2])))[0]!.account_id).toBeNull()
  })
  it('RLS: otro usuario no ve ni aporta a objetivos ajenos', async () => {
    const goal = (await alice(() => q<{ id: string }>(`select id from public.savings_goals limit 1`)))[0]!.id
    expect(await bob(() => count('public.savings_goals'))).toBe(0)
    expect(await bob(() => count('public.savings_goal_progress'))).toBe(0)
    await expect(bob(() => q(`insert into public.goal_contributions (goal_id, amount, occurred_on) values ($1, 5, '2026-12-01')`, [goal]))).rejects.toThrow()
  })
})

describe('seguridad general', () => {
  it('anon no puede leer tablas ni ejecutar funciones de planificación', async () => {
    await db.exec(`set role anon`)
    try {
      for (const t of ['recurring_rules', 'scheduled_transactions', 'budgets', 'savings_goals', 'goal_contributions', 'savings_goal_progress'])
        await expect(db.query(`select * from public.${t}`)).rejects.toThrow(/permission/)
      await expect(db.query(`select public.balance_forecast('2026-12-21')`)).rejects.toThrow(/permission/)
      await expect(db.query(`select public.materialize_recurring('2026-12-21')`)).rejects.toThrow(/permission/)
    } finally {
      await db.exec(`reset role`)
    }
  })
  it('RLS: un usuario no ve ni toca reglas y ocurrencias ajenas', async () => {
    const id = await alice(() => saveRule({ frequency: 'weekly' }))
    expect(await bob(() => count('public.recurring_rules where id = $1', [id]))).toBe(0)
    expect(await bob(() => count('public.scheduled_transactions where rule_id = $1', [id]))).toBe(0)
    await expect(bob(() => saveRule({ id, account: BOB_ACC, category: null }))).rejects.toThrow() // mismo id de otra persona
    expect(await count('public.recurring_rules where id = $1 and user_id = $2', [id, ALICE])).toBe(1)
  })
  it('no se puede usar una cuenta ajena en una regla', async () => {
    await expect(alice(() => saveRule({ account: BOB_ACC }))).rejects.toThrow(/foreign key|violates/i)
  })
  it('una cuenta con reglas u ocurrencias no se puede borrar (se archiva)', async () => {
    const acc = (await alice(() => q<{ id: string }>(`insert into public.accounts (name) values ('ConRegla') returning id`)))[0]!.id
    await alice(() => saveRule({ account: acc }))
    await expect(alice(() => q(`delete from public.accounts where id = $1`, [acc]))).rejects.toThrow(/foreign key|violates/i)
  })
})
