import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const shim = readFileSync(join(__dirname, 'supabase-shim.sql'), 'utf8')
const migration = readFileSync(
  join(root, 'supabase/migrations/20261210000001_foundation.sql'),
  'utf8',
)

let db: PGlite
const ALICE = '11111111-1111-1111-1111-111111111111'
const BOB = '22222222-2222-2222-2222-222222222222'

/** Ejecuta `fn` como un usuario autenticado (rol authenticated + claim sub). */
async function asUser<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
}
async function asAnon<T>(fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role anon;`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role;`)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  await db.exec(migration)
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values
    ($1, 'alice@test.dev', '{"display_name":"Alice"}'), ($2, 'bob@test.dev', '{}')`, [ALICE, BOB])
})
afterAll(async () => {
  await db.close()
})

const num = (v: unknown) => Number(v)

describe('alta de usuario (trigger)', () => {
  it('crea perfil, preferencias, dashboard y categorías por defecto', async () => {
    const profile = await db.query<{ display_name: string }>(`select display_name from public.profiles where id = $1`, [ALICE])
    expect(profile.rows[0].display_name).toBe('Alice')
    const prefs = await db.query(`select * from public.user_preferences where user_id = $1`, [ALICE])
    expect(prefs.rows).toHaveLength(1)
    const dash = await db.query(`select jsonb_array_length(layout) as n from public.dashboard_preferences where user_id = $1`, [ALICE])
    expect(num((dash.rows[0] as { n: number }).n)).toBe(7)
    const cats = await db.query<{ kind: string; n: number }>(
      `select kind, count(*)::int as n from public.categories where user_id = $1 group by kind order by kind::text`, [ALICE])
    expect(cats.rows).toEqual([{ kind: 'expense', n: 12 }, { kind: 'income', n: 6 }])
  })
})

describe('RLS: aislamiento entre usuarios', () => {
  let aliceAccount: string
  let bobAccount: string

  beforeAll(async () => {
    aliceAccount = await asUser(ALICE, async () => {
      const r = await db.query<{ id: string }>(
        `insert into public.accounts (name, initial_balance, initial_balance_date) values ('Alice BBVA', 1000, '2026-01-01') returning id`)
      return r.rows[0].id
    })
    bobAccount = await asUser(BOB, async () => {
      const r = await db.query<{ id: string }>(
        `insert into public.accounts (name, initial_balance, initial_balance_date) values ('Bob ING', 50, '2026-01-01') returning id`)
      return r.rows[0].id
    })
  })

  it('cada usuario solo ve sus cuentas y categorías', async () => {
    const a = await asUser(ALICE, () => db.query<{ name: string }>(`select name from public.accounts`))
    expect(a.rows.map((r) => r.name)).toEqual(['Alice BBVA'])
    const catsBob = await asUser(BOB, () => db.query(`select 1 from public.categories where user_id = '${ALICE}'`))
    expect(catsBob.rows).toHaveLength(0)
  })

  it('un usuario no puede insertar filas con el user_id de otro', async () => {
    await expect(
      asUser(BOB, () => db.query(`insert into public.accounts (user_id, name) values ('${ALICE}', 'intruso')`)),
    ).rejects.toThrow(/row-level security/i)
  })

  it('un usuario no puede leer, modificar ni borrar datos ajenos', async () => {
    await asUser(BOB, async () => {
      const upd = await db.query(`update public.accounts set name = 'hack' where id = $1`, [aliceAccount])
      expect(upd.affectedRows).toBe(0)
      const del = await db.query(`delete from public.accounts where id = $1`, [aliceAccount])
      expect(del.affectedRows).toBe(0)
    })
    const still = await db.query<{ name: string }>(`select name from public.accounts where id = $1`, [aliceAccount])
    expect(still.rows[0].name).toBe('Alice BBVA')
  })

  it('FK compuesta: no se puede registrar un movimiento en la cuenta de otro usuario', async () => {
    await expect(
      asUser(BOB, () =>
        db.query(
          `insert into public.transactions (account_id, type, amount, occurred_on) values ($1, 'expense', 10, '2026-02-01')`,
          [aliceAccount],
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/i)
  })

  it('FK compuesta: no se puede usar una categoría de otro usuario', async () => {
    const aliceCat = await db.query<{ id: string }>(`select id from public.categories where user_id = $1 limit 1`, [ALICE])
    await expect(
      asUser(BOB, () =>
        db.query(
          `insert into public.transactions (account_id, category_id, type, amount, occurred_on) values ($1, $2, 'expense', 10, '2026-02-01')`,
          [bobAccount, aliceCat.rows[0].id],
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/i)
  })

  it('anon no puede leer ni escribir nada', async () => {
    await expect(asAnon(() => db.query(`select * from public.accounts`))).rejects.toThrow(/permission denied/i)
    await expect(asAnon(() => db.query(`select * from public.transactions`))).rejects.toThrow(/permission denied/i)
    await expect(asAnon(() => db.query(`select * from public.account_balances`))).rejects.toThrow(/permission denied/i)
  })

  it('las preferencias son propias y no se pueden insertar a mano', async () => {
    const mine = await asUser(ALICE, () => db.query(`select user_id from public.user_preferences`))
    expect(mine.rows).toHaveLength(1)
    await expect(
      asUser(ALICE, () => db.query(`insert into public.user_preferences (user_id) values ('${BOB}')`)),
    ).rejects.toThrow(/permission denied|row-level security/i)
    const upd = await asUser(BOB, () => db.query(`update public.user_preferences set hide_balances = true where user_id = '${ALICE}'`))
    expect(upd.affectedRows).toBe(0)
  })

  it('el trigger de alta no es invocable por usuarios', async () => {
    await expect(
      asUser(ALICE, () => db.query(`select public.seed_default_categories('${ALICE}')`)),
    ).rejects.toThrow(/permission denied/i)
  })
})

describe('saldos y conciliación', () => {
  let acc1: string
  let acc2: string

  beforeAll(async () => {
    await asUser(ALICE, async () => {
      const r = await db.query<{ id: string }>(
        `insert into public.accounts (name, initial_balance, initial_balance_date) values ('Corriente', 1000.50, '2026-03-01'), ('Ahorro', 200, '2026-03-01') returning id`)
      ;[acc1, acc2] = r.rows.map((x) => x.id)
    })
  })

  async function balance(id: string) {
    const r = await asUser(ALICE, () => db.query<{ balance: string }>(`select balance from public.account_balances where account_id = $1`, [id]))
    return num(r.rows[0].balance)
  }

  it('saldo = inicial + ingresos − gastos (solo realizados y desde la fecha inicial)', async () => {
    await asUser(ALICE, async () => {
      await db.query(`insert into public.transactions (account_id, type, amount, occurred_on, description) values
        ($1, 'income',  1500.00, '2026-03-05', 'Nómina'),
        ($1, 'expense',   45.30, '2026-03-06', 'Super'),
        ($1, 'expense',  999.00, '2026-03-07', 'Pendiente') ,
        ($1, 'expense',  500.00, '2026-02-20', 'Anterior al saldo inicial')`, [acc1])
      await db.query(`update public.transactions set status = 'pending' where description = 'Pendiente'`)
    })
    // 1000.50 + 1500 − 45.30 = 2455.20  (pendiente y anterior al saldo inicial no cuentan)
    expect(await balance(acc1)).toBeCloseTo(2455.2, 2)
  })

  it('create_transfer crea dos patas, no es ingreso/gasto y mantiene la conciliación', async () => {
    const tid = '33333333-3333-3333-3333-333333333333'
    await asUser(ALICE, () =>
      db.query(`select public.create_transfer($1, $2, $3, 300.25, '2026-03-10', 'Ahorro mensual')`, [tid, acc1, acc2]))
    expect(await balance(acc1)).toBeCloseTo(2455.2 - 300.25, 2)
    expect(await balance(acc2)).toBeCloseTo(200 + 300.25, 2)

    const legs = await asUser(ALICE, () =>
      db.query<{ transfer_direction: string }>(`select transfer_direction from public.transactions where transfer_id = $1 order by transfer_direction::text`, [tid]))
    expect(legs.rows.map((r) => r.transfer_direction)).toEqual(['in', 'out'])

    // El total de ingresos y gastos NO cambia por el traspaso
    const totals = await asUser(ALICE, () =>
      db.query<{ income: string; expense: string }>(`
        select coalesce(sum(amount) filter (where type = 'income'), 0) as income,
               coalesce(sum(amount) filter (where type = 'expense' and status = 'posted'), 0) as expense
        from public.transactions where account_id in ($1, $2)`, [acc1, acc2]))
    expect(num(totals.rows[0].income)).toBe(1500)
    // 45.30 + 500 (el anterior al saldo inicial sigue siendo un gasto registrado)
    expect(num(totals.rows[0].expense)).toBeCloseTo(545.3, 2)

    // La suma global de saldos solo cambia por ingresos/gastos, no por el traspaso
    expect((await balance(acc1)) + (await balance(acc2))).toBeCloseTo(1000.5 + 200 + 1500 - 45.3, 2)
  })

  it('create_transfer es idempotente (reintentos offline no duplican)', async () => {
    const tid = '44444444-4444-4444-4444-444444444444'
    for (let i = 0; i < 3; i++) {
      await asUser(ALICE, () => db.query(`select public.create_transfer($1, $2, $3, 10, '2026-03-11')`, [tid, acc1, acc2]))
    }
    const n = await asUser(ALICE, () => db.query<{ n: number }>(`select count(*)::int as n from public.transactions where transfer_id = $1`, [tid]))
    expect(n.rows[0].n).toBe(2)
  })

  it('create_transfer valida: misma cuenta, importe <= 0 y cuenta ajena', async () => {
    await expect(asUser(ALICE, () => db.query(`select public.create_transfer(gen_random_uuid(), $1, $1, 5, '2026-03-12')`, [acc1]))).rejects.toThrow()
    await expect(asUser(ALICE, () => db.query(`select public.create_transfer(gen_random_uuid(), $1, $2, 0, '2026-03-12')`, [acc1, acc2]))).rejects.toThrow()
    const bobAcc = await db.query<{ id: string }>(`select id from public.accounts where user_id = $1`, [BOB])
    await expect(asUser(ALICE, () => db.query(`select public.create_transfer(gen_random_uuid(), $1, $2, 5, '2026-03-12')`, [acc1, bobAcc.rows[0].id]))).rejects.toThrow()
  })

  it('borrar un traspaso elimina sus dos patas y restaura saldos', async () => {
    const tid = '33333333-3333-3333-3333-333333333333'
    await asUser(ALICE, () => db.query(`delete from public.transfers where id = $1`, [tid]))
    const n = await db.query<{ n: number }>(`select count(*)::int as n from public.transactions where transfer_id = $1`, [tid])
    expect(n.rows[0].n).toBe(0)
    // queda el traspaso idempotente de 10 € (3 reintentos = 1 sola vez)
    expect(await balance(acc1)).toBeCloseTo(2455.2 - 10, 2)
    expect(await balance(acc2)).toBeCloseTo(200 + 10, 2)
  })

  it('no se puede borrar una cuenta con historial (se archiva)', async () => {
    await expect(asUser(ALICE, () => db.query(`delete from public.accounts where id = $1`, [acc1]))).rejects.toThrow(/foreign key|violates/i)
  })

  it('el id de cliente hace idempotente la inserción (on conflict do nothing)', async () => {
    const id = '55555555-5555-5555-5555-555555555555'
    for (let i = 0; i < 3; i++) {
      await asUser(ALICE, () =>
        db.query(`insert into public.transactions (id, account_id, type, amount, occurred_on) values ($1, $2, 'expense', 7.77, '2026-03-15') on conflict (id) do nothing`, [id, acc1]))
    }
    const n = await db.query<{ n: number }>(`select count(*)::int as n from public.transactions where id = $1`, [id])
    expect(n.rows[0].n).toBe(1)
  })
})

describe('restricciones de datos', () => {
  it('rechaza importes <= 0, descripciones largas, colores inválidos y traspasos incoherentes', async () => {
    const acc = await db.query<{ id: string }>(`select id from public.accounts where user_id = $1 limit 1`, [ALICE])
    const a = acc.rows[0].id
    const bad = (sql: string, params: unknown[] = []) => asUser(ALICE, () => db.query(sql, params))
    await expect(bad(`insert into public.transactions (account_id, type, amount, occurred_on) values ($1, 'expense', 0, '2026-03-01')`, [a])).rejects.toThrow()
    await expect(bad(`insert into public.transactions (account_id, type, amount, occurred_on) values ($1, 'expense', -5, '2026-03-01')`, [a])).rejects.toThrow()
    await expect(bad(`insert into public.transactions (account_id, type, amount, occurred_on, description) values ($1, 'expense', 5, '2026-03-01', repeat('x', 201))`, [a])).rejects.toThrow()
    await expect(bad(`insert into public.transactions (account_id, type, amount, occurred_on) values ($1, 'transfer', 5, '2026-03-01')`, [a])).rejects.toThrow()
    await expect(bad(`insert into public.accounts (name, color) values ('x', 'red')`)).rejects.toThrow()
    await expect(bad(`insert into public.accounts (name) values ('   ')`)).rejects.toThrow()
  })

  it('numeric no pierde céntimos (nada de coma flotante)', async () => {
    const acc = await asUser(ALICE, () =>
      db.query<{ id: string }>(`insert into public.accounts (name, initial_balance, initial_balance_date) values ('Precisión', 0, '2026-04-01') returning id`))
    const a = acc.rows[0].id
    await asUser(ALICE, async () => {
      for (let i = 0; i < 10; i++) {
        await db.query(`insert into public.transactions (account_id, type, amount, occurred_on) values ($1, 'income', 0.10, '2026-04-02')`, [a])
      }
    })
    const r = await asUser(ALICE, () => db.query<{ balance: string }>(`select balance::text as balance from public.account_balances where account_id = $1`, [a]))
    expect(r.rows[0].balance).toBe('1.00')
  })
})
