import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const shim = readFileSync(join(__dirname, 'supabase-shim.sql'), 'utf8')
// Se aplican TODAS las migraciones en orden: así se prueba también la actualización Fase 1 → Fase 2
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
const num = (v: unknown) => Number(v)

let acc1: string
let acc2: string
let catFood: string
let catFoodChild: string
let catLeisure: string
let catSalary: string

async function search(args: Record<string, unknown> = {}) {
  const p = {
    q: null, type: null, account: null, category: null, status: null, from: null, to: null, limit: 40, offset: 0,
    ...args,
  }
  const r = await alice(() =>
    db.query<Record<string, unknown>>(
      `select * from public.search_transactions($1, $2::public.transaction_type, $3::uuid, $4::uuid, $5::public.transaction_status, $6::date, $7::date, $8, $9)`,
      [p.q, p.type, p.account, p.category, p.status, p.from, p.to, p.limit, p.offset],
    ),
  )
  return r.rows
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  await db.exec(migrations[0]!) // Fase 1
  await db.query(`insert into auth.users (id, email) values ($1, 'alice@test.dev'), ($2, 'bob@test.dev')`, [ALICE, BOB])

  // Datos creados con el esquema de la Fase 1 (antes de aplicar la migración 0002)
  await alice(async () => {
    const a = await db.query<{ id: string }>(
      `insert into public.accounts (name, initial_balance, initial_balance_date) values ('Corriente', 1000, '2026-01-01'), ('Ahorro', 0, '2026-01-01') returning id`)
    ;[acc1, acc2] = a.rows.map((r) => r.id) as [string, string]
  })
  const cats = await db.query<{ id: string; name: string }>(`select id, name from public.categories where user_id = $1`, [ALICE])
  const byName = (n: string) => cats.rows.find((c) => c.name === n)!.id
  catFood = byName('Alimentación')
  catLeisure = byName('Ocio')
  catSalary = byName('Nómina')
  await alice(() =>
    db.query(`insert into public.transactions (account_id, category_id, type, amount, occurred_on, description) values
      ($1, $2, 'expense', 45.30, '2026-03-05', 'Mercadona compra semanal'),
      ($1, $3, 'income', 1500, '2026-03-01', 'Nómina marzo')`, [acc1, catFood, catSalary]))

  // Migración 2 sobre una base con datos
  await db.exec(migrations[1]!)
})
afterAll(async () => {
  await db.close()
})

describe('migración 0002 sobre datos existentes', () => {
  it('conserva los movimientos de la Fase 1 y les pone tags vacías', async () => {
    const r = await db.query<{ n: number; tags: string[] }>(`select count(*)::int as n, min(tags::text) as tags from public.transactions`)
    expect(r.rows[0]!.n).toBe(2)
    expect(r.rows[0]!.tags).toBe('{}')
  })
})

describe('etiquetas', () => {
  it('se guardan y validan (máx. 10, 1–30 caracteres)', async () => {
    await alice(() =>
      db.query(`insert into public.transactions (account_id, type, amount, occurred_on, description, tags) values ($1, 'expense', 3, '2026-03-06', 'Café', array['trabajo','vicios'])`, [acc1]))
    await expect(alice(() => db.query(`insert into public.transactions (account_id, type, amount, occurred_on, tags) values ($1, 'expense', 3, '2026-03-06', array['${'x'.repeat(31)}'])`, [acc1]))).rejects.toThrow()
    await expect(alice(() => db.query(`insert into public.transactions (account_id, type, amount, occurred_on, tags) values ($1, 'expense', 3, '2026-03-06', array['']::text[])`, [acc1]))).rejects.toThrow()
    await expect(alice(() => db.query(`insert into public.transactions (account_id, type, amount, occurred_on, tags) values ($1, 'expense', 3, '2026-03-06', array_fill('a'::text, array[11]))`, [acc1]))).rejects.toThrow()
  })
})

describe('jerarquía de categorías', () => {
  it('permite una subcategoría del mismo tipo que el padre', async () => {
    const r = await alice(() =>
      db.query<{ id: string }>(`insert into public.categories (name, kind, parent_id) values ('Supermercado', 'expense', $1) returning id`, [catFood]))
    catFoodChild = r.rows[0]!.id
    expect(catFoodChild).toBeTruthy()
  })
  it('rechaza un segundo nivel, tipos distintos y padres ajenos', async () => {
    await expect(alice(() => db.query(`insert into public.categories (name, kind, parent_id) values ('Nieta', 'expense', $1)`, [catFoodChild]))).rejects.toThrow(/one level/)
    await expect(alice(() => db.query(`insert into public.categories (name, kind, parent_id) values ('Rara', 'income', $1)`, [catFood]))).rejects.toThrow(/must match/)
    const bobCat = await db.query<{ id: string }>(`select id from public.categories where user_id = $1 limit 1`, [BOB])
    await expect(alice(() => db.query(`insert into public.categories (name, kind, parent_id) values ('Ajena', 'expense', $1)`, [bobCat.rows[0]?.id ?? ALICE]))).rejects.toThrow()
  })
  it('el tipo de una categoría no se puede cambiar', async () => {
    await expect(alice(() => db.query(`update public.categories set kind = 'income' where id = $1`, [catLeisure]))).rejects.toThrow(/cannot be changed/)
  })
  it('una categoría con hijas no puede pasar a ser subcategoría', async () => {
    await expect(alice(() => db.query(`update public.categories set parent_id = $2 where id = $1`, [catFood, catLeisure]))).rejects.toThrow(/subcategories/)
  })
  it('renombrar y recolorear sí está permitido', async () => {
    const r = await alice(() => db.query(`update public.categories set name = 'Ocio y cultura', color = '#112233' where id = $1`, [catLeisure]))
    expect(r.affectedRows).toBe(1)
  })
})

describe('categoría ↔ tipo de movimiento', () => {
  it('un gasto no puede llevar categoría de ingreso (ni al revés)', async () => {
    await expect(alice(() => db.query(`insert into public.transactions (account_id, category_id, type, amount, occurred_on) values ($1, $2, 'expense', 5, '2026-03-07')`, [acc1, catSalary]))).rejects.toThrow(/does not match/)
    await expect(alice(() => db.query(`insert into public.transactions (account_id, category_id, type, amount, occurred_on) values ($1, $2, 'income', 5, '2026-03-07')`, [acc1, catFood]))).rejects.toThrow(/does not match/)
  })
  it('tampoco al editar', async () => {
    const t = await db.query<{ id: string }>(`select id from public.transactions where description = 'Mercadona compra semanal'`)
    await expect(alice(() => db.query(`update public.transactions set category_id = $2 where id = $1`, [t.rows[0]!.id, catSalary]))).rejects.toThrow(/does not match/)
  })
  it('borrar una categoría deja los movimientos "sin categoría", sin borrarlos', async () => {
    const extra = await alice(() => db.query<{ id: string }>(`insert into public.categories (name, kind) values ('Temporal', 'expense') returning id`))
    const id = extra.rows[0]!.id
    await alice(() => db.query(`insert into public.transactions (account_id, category_id, type, amount, occurred_on, description) values ($1, $2, 'expense', 9, '2026-03-08', 'Con categoría temporal')`, [acc1, id]))
    await alice(() => db.query(`delete from public.categories where id = $1`, [id]))
    const r = await db.query<{ category_id: string | null }>(`select category_id from public.transactions where description = 'Con categoría temporal'`)
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]!.category_id).toBeNull()
  })
})

describe('search_transactions', () => {
  beforeAll(async () => {
    await alice(async () => {
      await db.query(`insert into public.transactions (account_id, category_id, type, amount, occurred_on, description, notes, status) values
        ($1, $2, 'expense', 12.00, '2026-04-02', 'Cena 100% vegana', null, 'posted'),
        ($1, $2, 'expense', 20.00, '2026-04-03', 'Cena_pendiente', 'revisar', 'pending'),
        ($3, $4, 'expense', 8.50,  '2026-04-04', 'Café', null, 'posted'),
        ($1, $5, 'expense', 30.00, '2026-04-05', 'Compra hija', null, 'posted')`,
        [acc1, catFood, acc2, catLeisure, catFoodChild])
      await db.query(`select public.create_transfer('77777777-7777-4777-8777-777777777777', $1, $2, 100, '2026-04-06', 'Ahorro abril')`, [acc1, acc2])
    })
  })

  it('devuelve todo ordenado por fecha desc y con totales del conjunto', async () => {
    const rows = await search()
    const dates = rows.map((r) => String((r.occurred_on as Date).toISOString?.().slice(0, 10) ?? r.occurred_on))
    expect([...dates].sort().reverse()).toEqual(dates)
    expect(num(rows[0]!.total_count)).toBe(rows.length)
  })

  it('texto: sin distinguir mayúsculas, busca en descripción, notas y etiquetas', async () => {
    expect((await search({ q: 'MERCADONA' })).length).toBe(1)
    expect((await search({ q: 'revisar' })).length).toBe(1) // en notas
    expect((await search({ q: 'vicios' })).length).toBe(1) // en etiquetas
    expect((await search({ q: 'xyz-no-existe' })).length).toBe(0)
  })

  it('texto: % y _ se buscan literalmente, no como comodines', async () => {
    expect((await search({ q: '100%' })).length).toBe(1)
    expect((await search({ q: '%' })).length).toBe(1) // solo "100% vegana"
    expect((await search({ q: '_' })).length).toBe(1) // solo "Cena_pendiente"
  })

  it('filtra por tipo, cuenta, estado y rango de fechas', async () => {
    expect((await search({ type: 'transfer' })).length).toBe(2)
    expect((await search({ type: 'income' })).length).toBe(1)
    expect((await search({ account: acc2 })).length).toBe(2) // café + pata de entrada del traspaso
    expect((await search({ status: 'pending' })).length).toBe(1)
    const range = await search({ from: '2026-04-03', to: '2026-04-05' })
    expect(range.length).toBe(3)
  })

  it('categoría padre incluye las subcategorías; la subcategoría, solo la suya', async () => {
    const parent = await search({ category: catFood })
    expect(parent.map((r) => r.description).sort()).toEqual(['Cena 100% vegana', 'Cena_pendiente', 'Compra hija', 'Mercadona compra semanal'].sort())
    const child = await search({ category: catFoodChild })
    expect(child.map((r) => r.description)).toEqual(['Compra hija'])
  })

  it('totales: solo realizados; los pendientes y los traspasos no cuentan como ingreso/gasto', async () => {
    const rows = await search({ from: '2026-04-01', to: '2026-04-30' })
    // gastos realizados: 12 + 8.50 + 30 = 50.50 (el pendiente de 20 y el traspaso de 100 no cuentan)
    expect(num(rows[0]!.total_expense)).toBeCloseTo(50.5, 2)
    expect(num(rows[0]!.total_income)).toBe(0)
    expect(num(rows[0]!.total_count)).toBe(6)
  })

  it('paginación: los totales abarcan todo el conjunto, no solo la página', async () => {
    const all = await search({ limit: 200 })
    const total = num(all[0]!.total_count)
    const page1 = await search({ limit: 3, offset: 0 })
    const page2 = await search({ limit: 3, offset: 3 })
    expect(page1).toHaveLength(3)
    expect(num(page1[0]!.total_count)).toBe(total)
    expect(num(page2[0]!.total_count)).toBe(total)
    expect(num(page1[0]!.total_expense)).toBe(num(all[0]!.total_expense))
    const ids = new Set([...page1, ...page2].map((r) => r.id))
    expect(ids.size).toBe(6) // sin solapes
  })

  it('el límite está acotado (máx. 200) y un offset negativo se trata como 0', async () => {
    expect((await search({ limit: 100000 })).length).toBeLessThanOrEqual(200)
    expect((await search({ limit: 2, offset: -5 })).length).toBe(2)
  })

  it('RLS: Bob no ve nada de Alice y anon no puede llamar a la función', async () => {
    const asBob = await asUser(BOB, () => db.query(`select * from public.search_transactions()`))
    expect(asBob.rows).toHaveLength(0)
    await db.exec(`set role anon`)
    await expect(db.query(`select * from public.search_transactions()`)).rejects.toThrow(/permission denied/)
    await db.exec(`reset role`)
  })
})

describe('update_transfer', () => {
  const TID = '88888888-8888-4888-8888-888888888888'
  async function balance(id: string) {
    const r = await alice(() => db.query<{ balance: string }>(`select balance from public.account_balances where account_id = $1`, [id]))
    return num(r.rows[0]!.balance)
  }

  it('cambia importe, fecha, cuentas y descripción en las dos patas, manteniendo la conciliación', async () => {
    const total0 = (await balance(acc1)) + (await balance(acc2))
    await alice(() => db.query(`select public.create_transfer($1, $2, $3, 50, '2026-05-01', 'Original')`, [TID, acc1, acc2]))
    const b1 = await balance(acc1)
    const b2 = await balance(acc2)
    await alice(() => db.query(`select public.update_transfer($1, $2, $3, 75.25, '2026-05-02', 'Editado', 'nota')`, [TID, acc2, acc1]))
    // dirección invertida: ahora sale de Ahorro y entra en Corriente, por 75,25
    expect(await balance(acc1)).toBeCloseTo(b1 + 50 + 75.25, 2)
    expect(await balance(acc2)).toBeCloseTo(b2 - 50 - 75.25, 2)
    expect((await balance(acc1)) + (await balance(acc2))).toBeCloseTo(total0, 2) // un traspaso nunca cambia el total
    const legs = await db.query<{ direction: string; account_id: string; amount: string; description: string }>(
      `select transfer_direction as direction, account_id, amount, description from public.transactions where transfer_id = $1 order by transfer_direction::text`, [TID])
    expect(legs.rows.map((l) => [l.direction, l.account_id, num(l.amount), l.description])).toEqual([
      ['in', acc1, 75.25, 'Editado'],
      ['out', acc2, 75.25, 'Editado'],
    ])
    const header = await db.query<{ notes: string }>(`select notes from public.transfers where id = $1`, [TID])
    expect(header.rows[0]!.notes).toBe('nota')
  })

  it('valida: misma cuenta, importe ≤ 0, cuenta ajena y traspaso inexistente/ajeno', async () => {
    await expect(alice(() => db.query(`select public.update_transfer($1, $2, $2, 5, '2026-05-02')`, [TID, acc1]))).rejects.toThrow()
    await expect(alice(() => db.query(`select public.update_transfer($1, $2, $3, 0, '2026-05-02')`, [TID, acc1, acc2]))).rejects.toThrow()
    await expect(alice(() => db.query(`select public.update_transfer(gen_random_uuid(), $1, $2, 5, '2026-05-02')`, [acc1, acc2]))).rejects.toThrow(/not found/)
    await expect(asUser(BOB, () => db.query(`select public.update_transfer($1, $2, $3, 5, '2026-05-02')`, [TID, acc1, acc2]))).rejects.toThrow()
  })

  it('un fallo a mitad no deja un traspaso a medias (atomicidad)', async () => {
    const before = await db.query(`select amount from public.transactions where transfer_id = $1 order by transfer_direction::text`, [TID])
    await expect(alice(() => db.query(`select public.update_transfer($1, $2, $2, 999, '2026-06-01')`, [TID, acc1]))).rejects.toThrow()
    const after = await db.query(`select amount from public.transactions where transfer_id = $1 order by transfer_direction::text`, [TID])
    expect(after.rows).toEqual(before.rows)
  })

  it('borrar el traspaso elimina las dos patas', async () => {
    await alice(() => db.query(`delete from public.transfers where id = $1`, [TID]))
    const r = await db.query<{ n: number }>(`select count(*)::int as n from public.transactions where transfer_id = $1`, [TID])
    expect(r.rows[0]!.n).toBe(0)
  })
})

describe('cuentas: archivar y borrar', () => {
  it('archivar conserva el historial y el saldo; las cuentas con movimientos no se pueden borrar', async () => {
    await alice(() => db.query(`update public.accounts set is_archived = true where id = $1`, [acc2]))
    const r = await alice(() => db.query<{ n: number }>(`select count(*)::int as n from public.transactions where account_id = $1`, [acc2]))
    expect(r.rows[0]!.n).toBeGreaterThan(0)
    await expect(alice(() => db.query(`delete from public.accounts where id = $1`, [acc2]))).rejects.toThrow(/foreign key|violates/i)
  })
  it('una cuenta sin movimientos sí se puede borrar', async () => {
    const created = await alice(() => db.query<{ id: string }>(`insert into public.accounts (name) values ('Vacía') returning id`))
    const del = await alice(() => db.query(`delete from public.accounts where id = $1`, [created.rows[0]!.id]))
    expect(del.affectedRows).toBe(1)
  })
})
