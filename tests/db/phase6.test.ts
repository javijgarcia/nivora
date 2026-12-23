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
const TODAY = '2026-12-22'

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

let seq = 0
const uuid = () => `cccccccc-0000-4000-8000-${String(++seq).padStart(12, '0')}`
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
const count = async (sql: string, p: unknown[] = []) => Number((await q<{ c: string }>(`select count(*) c from ${sql}`, p))[0]!.c)
const num = (v: unknown) => Number(v)
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v))

let BANK: string, BROKER: string, USDACC: string, EXPENSE_CAT: string, INCOME_CAT: string, BOB_BANK: string

const balance = async (acc: string) => num((await q<{ balance: string }>(`select balance from public.account_balances where account_id = $1`, [acc]))[0]!.balance)
const nw = async (months = 3) => {
  const rows = await q<{ is_current: boolean; month_start: unknown; assets: string; liabilities: string; investments: string }>(
    `select * from public.net_worth_history($1::date, $2)`, [TODAY, months])
  const cur = rows.find((r) => r.is_current)!
  return { assets: num(cur.assets), liabilities: num(cur.liabilities), investments: num(cur.investments), net: num(cur.assets) - num(cur.liabilities), rows }
}

interface DebtOpts { id?: string; creditor?: string; principal?: number; outstanding?: number; rate?: number | null; payment?: number | null; freq?: string; start?: string; due?: string | null; next?: string | null; payAcc?: string | null; opening?: string }
async function saveDebt(o: DebtOpts = {}) {
  const id = o.id ?? uuid()
  await q(
    `select public.save_debt($1::uuid,$2,$3::public.debt_kind,$4::numeric,$5::numeric,$6::date,$7::numeric,$8::numeric,$9::public.recurrence_frequency,$10::date,$11::date,$12::date,$13::uuid,$14)`,
    [id, o.creditor ?? 'Banco Test', 'personal_loan', o.principal ?? 10000, o.outstanding ?? 8000, o.opening ?? '2026-06-01',
      o.rate === undefined ? 3.6 : o.rate, o.payment === undefined ? 500 : o.payment, o.freq ?? 'monthly', o.start ?? '2026-01-15',
      o.due === undefined ? '2030-01-15' : o.due, o.next === undefined ? '2027-01-15' : o.next, o.payAcc === undefined ? BANK : o.payAcc, null],
  )
  return id
}
const debtAccount = async (id: string) => (await q<{ account_id: string }>(`select account_id from public.debts where id = $1`, [id]))[0]!.account_id
const pay = (debt: string, p: { id?: string; on?: string; principal?: number; interest?: number; kind?: string; from?: string; cat?: string | null }) =>
  q<{ r: string }>(`select public.record_debt_payment($1::uuid,$2::uuid,$3::date,$4::numeric,$5::numeric,$6,$7::uuid,$8::uuid,null) as r`,
    [p.id ?? uuid(), debt, p.on ?? '2026-12-10', p.principal ?? 0, p.interest ?? 0, p.kind ?? 'regular', p.from ?? BANK, p.cat === undefined ? EXPENSE_CAT : p.cat])

interface InstOpts { kind?: string; name?: string; symbol?: string; currency?: string; provider?: string; external?: string | null; isin?: string | null }
async function instrument(o: InstOpts = {}) {
  const symbol = o.symbol ?? `T${++seq}`
  return (await q<{ id: string }>(
    `insert into public.instruments (kind, name, symbol, currency, provider, external_id, isin)
     values ($1::public.instrument_kind, $2, $3, $4, $5::public.quote_provider, $6, $7) returning id`,
    [o.kind ?? 'stock', o.name ?? `Activo ${symbol}`, symbol, o.currency ?? 'EUR', o.provider ?? 'manual', o.external ?? null, o.isin ?? null]))[0]!.id
}
interface TradeOpts { id?: string; side?: string; qty?: number | string; price?: number | string; fee?: number; fx?: number; on?: string; account?: string | null }
const trade = (inst: string, o: TradeOpts = {}) =>
  q(`select public.record_trade($1::uuid,$2::uuid,$3::public.trade_side,$4::numeric,$5::numeric,$6::numeric,$7::numeric,$8::date,$9::uuid,null)`,
    [o.id ?? uuid(), inst, o.side ?? 'buy', o.qty ?? 10, o.price ?? 100, o.fee ?? 0, o.fx ?? 1, o.on ?? '2026-12-01', o.account === undefined ? null : o.account])
const price = (inst: string, p: number, asOf: string, source = 'manual') =>
  q(`insert into public.investment_prices (instrument_id, price, as_of, source) values ($1, $2, $3::timestamptz, $4)`, [inst, p, asOf, source])
const valuation = async (upto: string | null = null) =>
  q<{ instrument_id: string; quantity: string; price: string; price_source: string; fx: string; value_eur: string | null }>(
    `select * from public.instrument_valuation($1::date)`, [upto])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(shim)
  for (const m of migrations) await db.exec(m)
  await db.query(`insert into auth.users (id, email) values ($1, 'a@t.dev'), ($2, 'b@t.dev')`, [ALICE, BOB])
  await alice(async () => {
    const acc = async (name: string, bal: number, cur = 'EUR') =>
      (await q<{ id: string }>(`insert into public.accounts (name, initial_balance, initial_balance_date, currency) values ($1, $2, '2026-01-01', $3) returning id`, [name, bal, cur]))[0]!.id
    BANK = await acc('Banco', 5000)
    BROKER = await acc('Broker', 2000)
    USDACC = await acc('Cuenta USD', 100, 'USD')
    EXPENSE_CAT = (await q<{ id: string }>(`insert into public.categories (name, kind) values ('Intereses p6', 'expense') returning id`))[0]!.id
    INCOME_CAT = (await q<{ id: string }>(`insert into public.categories (name, kind) values ('Ingreso p6', 'income') returning id`))[0]!.id
  })
  await bob(async () => {
    BOB_BANK = (await q<{ id: string }>(`insert into public.accounts (name, initial_balance) values ('Bob', 1000) returning id`))[0]!.id
  })
})
afterAll(async () => db.close())

// =============================================================================
describe('deudas', () => {
  it('una deuda crea una cuenta oculta con saldo = −capital pendiente y RESTA del patrimonio', async () => {
    const before = await alice(nw)
    const id = await alice(() => saveDebt({ outstanding: 8000 }))
    const acc = await alice(() => debtAccount(id))
    expect(await alice(() => balance(acc))).toBe(-8000)
    expect((await q<{ is_debt: boolean }>(`select is_debt from public.accounts where id = $1`, [acc]))[0]!.is_debt).toBe(true)
    const after = await alice(nw)
    expect(after.liabilities - before.liabilities).toBe(8000)
    expect(after.net - before.net).toBe(-8000)
  })

  it('validaciones: el pendiente no puede superar el capital inicial; el pendiente debe ser positivo; no se paga desde una deuda', async () => {
    await expect(alice(() => saveDebt({ principal: 1000, outstanding: 2000 }))).rejects.toThrow(/exceed/)
    await expect(alice(() => saveDebt({ outstanding: 0 }))).rejects.toThrow(/positive/)
    const d = await alice(() => saveDebt())
    const dAcc = await alice(() => debtAccount(d))
    await expect(alice(() => saveDebt({ payAcc: dAcc }))).rejects.toThrow(/debt/)
    await expect(alice(() => pay(d, { principal: 10, from: dAcc }))).rejects.toThrow(/debt/)
  })

  it('pago regular: el CAPITAL es un traspaso (no gasto) y los INTERESES son un gasto; el patrimonio solo baja por los intereses', async () => {
    const id = await alice(() => saveDebt({ outstanding: 8000, next: '2026-12-15' }))
    const acc = await alice(() => debtAccount(id))
    const bank0 = await alice(() => balance(BANK))
    const nw0 = await alice(nw)
    const exp0 = num((await q<{ s: string }>(`select coalesce(sum(expense),0) s from public.monthly_summary($1::date, 1)`, [TODAY]))[0]!.s)

    await alice(() => pay(id, { on: '2026-12-10', principal: 450, interest: 50 }))

    expect(await alice(() => balance(BANK))).toBe(bank0 - 500)
    expect(await alice(() => balance(acc))).toBe(-7550)
    const nw1 = await alice(nw)
    expect(nw1.net - nw0.net).toBe(-50) // solo los intereses reducen el patrimonio
    const exp1 = num((await q<{ s: string }>(`select coalesce(sum(expense),0) s from public.monthly_summary($1::date, 1)`, [TODAY]))[0]!.s)
    expect(exp1 - exp0).toBe(50) // el capital NO cuenta como gasto del mes
    expect(await count(`public.transactions where type = 'transfer' and description like 'Capital · %' and account_id = $1`, [acc])).toBe(1)
    expect(await count(`public.transactions where type = 'expense' and description = 'Intereses · Banco Test' and amount = 50`)).toBeGreaterThanOrEqual(1)
  })

  it('un pago regular adelanta la próxima cuota; uno extraordinario no', async () => {
    const id = await alice(() => saveDebt({ next: '2026-12-15' }))
    await alice(() => pay(id, { principal: 100, interest: 10, kind: 'extra' }))
    expect(day((await q<{ d: unknown }>(`select next_due_on d from public.debts where id = $1`, [id]))[0]!.d)).toBe('2026-12-15')
    await alice(() => pay(id, { principal: 100, interest: 10, kind: 'regular' }))
    expect(day((await q<{ d: unknown }>(`select next_due_on d from public.debts where id = $1`, [id]))[0]!.d)).toBe('2027-01-15')
  })

  it('es idempotente: reintentar el mismo pago no duplica traspaso ni gasto', async () => {
    const id = await alice(() => saveDebt())
    const acc = await alice(() => debtAccount(id))
    const pid = uuid()
    await alice(() => pay(id, { id: pid, principal: 200, interest: 20 }))
    const bank = await alice(() => balance(BANK))
    await alice(() => pay(id, { id: pid, principal: 200, interest: 20 }))
    expect(await alice(() => balance(BANK))).toBe(bank)
    expect(await alice(() => balance(acc))).toBe(-7800)
    expect(await count(`public.debt_payments where debt_id = $1`, [id])).toBe(1)
  })

  it('no se puede amortizar más capital del pendiente ni antes de la fecha de apertura; pagos vacíos o negativos se rechazan', async () => {
    const id = await alice(() => saveDebt({ outstanding: 1000, principal: 1000 }))
    await expect(alice(() => pay(id, { principal: 1000.01 }))).rejects.toThrow(/exceeds/)
    await expect(alice(() => pay(id, { on: '2026-05-31', principal: 10 }))).rejects.toThrow(/opening/)
    await expect(alice(() => pay(id, { principal: 0, interest: 0 }))).rejects.toThrow(/positive/)
    await expect(alice(() => pay(id, { principal: -5, interest: 10 }))).rejects.toThrow(/positive/)
    await expect(alice(() => pay(id, { kind: 'otro', principal: 5 }))).rejects.toThrow(/kind/)
    await alice(() => pay(id, { principal: 1000 })) // liquidar exacto sí
  })

  it('un pago solo de intereses es válido (sin traspaso)', async () => {
    const id = await alice(() => saveDebt())
    const pid = uuid()
    await alice(() => pay(id, { id: pid, principal: 0, interest: 35 }))
    const p = (await q<{ transfer_id: string | null; interest_tx_id: string | null }>(`select transfer_id, interest_tx_id from public.debt_payments where id = $1`, [pid]))[0]!
    expect(p.transfer_id).toBeNull()
    expect(p.interest_tx_id).not.toBeNull()
  })

  it('borrar un pago restaura saldos de la cuenta de pago y de la deuda', async () => {
    const id = await alice(() => saveDebt())
    const acc = await alice(() => debtAccount(id))
    const bank0 = await alice(() => balance(BANK))
    const pid = uuid()
    await alice(() => pay(id, { id: pid, principal: 300, interest: 40 }))
    await alice(() => q(`select public.delete_debt_payment($1)`, [pid]))
    expect(await alice(() => balance(BANK))).toBe(bank0)
    expect(await alice(() => balance(acc))).toBe(-8000)
    expect(await count(`public.debt_payments where id = $1`, [pid])).toBe(0)
    await expect(alice(() => q(`select public.delete_debt_payment($1)`, [pid]))).rejects.toThrow(/not found/)
  })

  it('archivar exige capital pendiente 0 (si no, el pasivo desaparecería del patrimonio); liquidada sale del patrimonio', async () => {
    const id = await alice(() => saveDebt({ outstanding: 500, principal: 500 }))
    await expect(alice(() => q(`select public.set_debt_archived($1, true)`, [id]))).rejects.toThrow(/outstanding/)
    await alice(() => pay(id, { principal: 500 }))
    const liab0 = (await alice(nw)).liabilities
    await alice(() => q(`select public.set_debt_archived($1, true)`, [id]))
    expect((await alice(nw)).liabilities).toBe(liab0) // ya valía 0
    await alice(() => q(`select public.set_debt_archived($1, false)`, [id]))
  })

  it('borrar la deuda borra pagos, traspasos e intereses y deja la cuenta de pago como estaba', async () => {
    const bank0 = await alice(() => balance(BANK))
    const id = await alice(() => saveDebt())
    const acc = await alice(() => debtAccount(id))
    await alice(() => pay(id, { principal: 300, interest: 40 }))
    await alice(() => pay(id, { principal: 300, interest: 38, on: '2026-12-11' }))
    await alice(() => q(`select public.delete_debt($1)`, [id]))
    expect(await alice(() => balance(BANK))).toBe(bank0)
    expect(await count(`public.accounts where id = $1`, [acc])).toBe(0)
    expect(await count(`public.debt_payments where debt_id = $1`, [id])).toBe(0)
  })

  it('editar una deuda cambia sus datos y el nombre de la cuenta, pero no el capital pendiente', async () => {
    const id = await alice(() => saveDebt({ outstanding: 8000 }))
    const acc = await alice(() => debtAccount(id))
    await alice(() => saveDebt({ id, creditor: 'Otro nombre', outstanding: 1, rate: 5.5, payment: 600 }))
    expect((await q<{ name: string }>(`select name from public.accounts where id = $1`, [acc]))[0]!.name).toBe('Otro nombre')
    expect(num((await q<{ r: string }>(`select interest_rate r from public.debts where id = $1`, [id]))[0]!.r)).toBe(5.5)
    expect(await alice(() => balance(acc))).toBe(-8000)
  })

  it('las cuentas de deuda NO entran en la previsión de saldo (solo el efectivo)', async () => {
    const f0 = (await q<{ projected: string }>(`select projected from public.balance_forecast($1::date) where horizon = 0`, [TODAY]))[0]
    await alice(async () => {
      const f = (await q<{ projected: string }>(`select projected from public.balance_forecast($1::date) where horizon = 0`, [TODAY]))[0]!
      const before = num(f.projected)
      await saveDebt({ outstanding: 7777 })
      const f2 = (await q<{ projected: string }>(`select projected from public.balance_forecast($1::date) where horizon = 0`, [TODAY]))[0]!
      expect(num(f2.projected)).toBe(before)
    })
    void f0
  })

  it('RLS: otra persona no ve, no paga ni borra las deudas de Alice; anon no puede llamar a las funciones', async () => {
    const id = await alice(() => saveDebt())
    expect(await bob(() => count(`public.debts where id = $1`, [id]))).toBe(0)
    await expect(bob(() => pay(id, { principal: 10, from: BOB_BANK }))).rejects.toThrow(/not found/)
    await expect(bob(() => q(`select public.delete_debt($1)`, [id]))).rejects.toThrow(/not found/)
    await db.exec(`set role anon`)
    try {
      await expect(q(`select public.delete_debt($1)`, [id])).rejects.toThrow(/permission/)
      await expect(q(`select * from public.debts`)).rejects.toThrow(/permission/)
    } finally {
      await db.exec(`reset role`)
    }
  })
})

// =============================================================================
describe('inversiones · operaciones y efectivo', () => {
  it('comprar convierte efectivo en activo: el patrimonio solo baja por la comisión (regla 13)', async () => {
    const inst = await alice(() => instrument())
    const nw0 = await alice(nw)
    const cash0 = await alice(() => balance(BROKER))
    await alice(() => trade(inst, { qty: 10, price: 100, fee: 2.5, account: BROKER, on: '2026-12-01' }))
    expect(await alice(() => balance(BROKER))).toBe(cash0 - 1002.5)
    const nw1 = await alice(nw)
    expect(nw1.investments - nw0.investments).toBe(1000)
    expect(nw1.net - nw0.net).toBe(-2.5)
  })

  it('una compra NO es un gasto del mes ni una transacción (regla 12)', async () => {
    const inst = await alice(() => instrument())
    const tx0 = await count(`public.transactions`)
    const exp0 = num((await q<{ s: string }>(`select coalesce(sum(expense),0) s from public.monthly_summary($1::date, 1)`, [TODAY]))[0]!.s)
    await alice(() => trade(inst, { qty: 3, price: 50, fee: 1, account: BROKER }))
    expect(await count(`public.transactions`)).toBe(tx0)
    expect(num((await q<{ s: string }>(`select coalesce(sum(expense),0) s from public.monthly_summary($1::date, 1)`, [TODAY]))[0]!.s)).toBe(exp0)
  })

  it('vender devuelve el efectivo (importe − comisión) y reduce la cantidad', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 10, price: 100, on: '2026-12-01' }))
    const cash0 = await alice(() => balance(BROKER))
    await alice(() => trade(inst, { side: 'sell', qty: 4, price: 120, fee: 3, account: BROKER, on: '2026-12-10' }))
    expect(await alice(() => balance(BROKER))).toBe(cash0 + 480 - 3)
    const v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(num(v.quantity)).toBe(6)
  })

  it('operación sin cuenta: no toca ningún saldo (seguimiento puro)', async () => {
    const inst = await alice(() => instrument())
    const b = await alice(() => balance(BROKER))
    await alice(() => trade(inst, { qty: 1, price: 10 }))
    expect(await alice(() => balance(BROKER))).toBe(b)
  })

  it('nunca se vende más de lo que se tiene, ni con operaciones retroactivas ni borrando una compra', async () => {
    const inst = await alice(() => instrument())
    const buy = uuid()
    await alice(() => trade(inst, { id: buy, qty: 5, price: 10, on: '2026-12-05' }))
    await expect(alice(() => trade(inst, { side: 'sell', qty: 6, price: 10, on: '2026-12-10' }))).rejects.toThrow(/exceeds/)
    await expect(alice(() => trade(inst, { side: 'sell', qty: 1, price: 10, on: '2026-12-01' }))).rejects.toThrow(/exceeds/) // antes de comprar
    await alice(() => trade(inst, { side: 'sell', qty: 5, price: 10, on: '2026-12-10' }))
    await expect(alice(() => q(`select public.delete_trade($1)`, [buy]))).rejects.toThrow(/exceeds/)
  })

  it('compra y venta el mismo día: la compra cuenta primero', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 2, price: 10, on: '2026-12-08' }))
    await alice(() => trade(inst, { side: 'sell', qty: 2, price: 11, on: '2026-12-08' }))
    expect((await alice(() => valuation())).some((r) => r.instrument_id === inst)).toBe(false) // posición cerrada
  })

  it('es idempotente y valida: mismo id no duplica; EUR con cambio ≠ 1, cuenta no EUR o cuenta de deuda se rechazan', async () => {
    const inst = await alice(() => instrument())
    const tid = uuid()
    await alice(() => trade(inst, { id: tid, qty: 1, price: 10 }))
    await alice(() => trade(inst, { id: tid, qty: 1, price: 10 }))
    expect(await count(`public.investment_trades where id = $1`, [tid])).toBe(1)
    await expect(alice(() => trade(inst, { fx: 1.1 }))).rejects.toThrow(/exchange rate/)
    await expect(alice(() => trade(inst, { account: USDACC }))).rejects.toThrow(/EUR account/)
    const d = await alice(() => saveDebt())
    const dAcc = await alice(() => debtAccount(d))
    await expect(alice(() => trade(inst, { account: dAcc }))).rejects.toThrow(/EUR account/)
    await expect(alice(() => trade(inst, { qty: 0 }))).rejects.toThrow(/check/)
    await expect(alice(() => trade(inst, { fee: -1 }))).rejects.toThrow(/check/)
  })

  it('borrar una operación restaura el efectivo y borra su precio; borrar el activo borra operaciones y precios', async () => {
    const inst = await alice(() => instrument())
    const cash0 = await alice(() => balance(BROKER))
    const tid = uuid()
    await alice(() => trade(inst, { id: tid, qty: 2, price: 50, fee: 1, account: BROKER }))
    expect(await count(`public.investment_prices where trade_id = $1`, [tid])).toBe(1)
    await alice(() => q(`select public.delete_trade($1)`, [tid]))
    expect(await alice(() => balance(BROKER))).toBe(cash0)
    expect(await count(`public.investment_prices where instrument_id = $1`, [inst])).toBe(0)
    await alice(() => trade(inst, { qty: 2, price: 50 }))
    await alice(() => trade(inst, { side: 'sell', qty: 1, price: 60, on: '2026-12-03' }))
    await alice(() => q(`delete from public.instruments where id = $1`, [inst])) // cascada con el trigger de orden
    expect(await count(`public.investment_trades where instrument_id = $1`, [inst])).toBe(0)
  })

  it('restricciones del activo: coingecko solo cripto en EUR, twelvedata solo acciones, manual sin id externo, ISIN válido, símbolo único por tipo', async () => {
    await expect(alice(() => instrument({ kind: 'stock', provider: 'coingecko', external: 'bitcoin' }))).rejects.toThrow(/check/)
    await expect(alice(() => instrument({ kind: 'crypto', provider: 'coingecko', external: 'bitcoin', currency: 'USD' }))).rejects.toThrow(/check/)
    await expect(alice(() => instrument({ kind: 'fund', provider: 'twelvedata', external: 'X' }))).rejects.toThrow(/check/)
    await expect(alice(() => instrument({ provider: 'manual', external: 'x' }))).rejects.toThrow(/check/)
    await expect(alice(() => instrument({ provider: 'twelvedata', external: null }))).rejects.toThrow(/check/)
    await expect(alice(() => instrument({ kind: 'fund', isin: 'ES123' }))).rejects.toThrow(/check/)
    await alice(() => instrument({ kind: 'fund', isin: 'IE00B4L5Y983', symbol: 'ISINOK' }))
    await alice(() => instrument({ kind: 'crypto', provider: 'coingecko', external: 'bitcoin', symbol: 'BTCX' }))
    await expect(alice(() => instrument({ kind: 'crypto', symbol: 'btcx' }))).rejects.toThrow(/duplicate|unique/)
    await alice(() => instrument({ kind: 'stock', symbol: 'BTCX' })) // mismo símbolo, otro tipo: permitido
  })
})

// =============================================================================
describe('inversiones · valoración al último precio', () => {
  it('valora cantidad × último precio disponible; un precio posterior sustituye al de la operación', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 10, price: 100, on: '2026-12-01' }))
    let v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(v.price_source).toBe('trade')
    expect(num(v.value_eur)).toBe(1000)
    await alice(() => price(inst, 110.5, '2026-12-15T16:00:00Z'))
    v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(v.price_source).toBe('manual')
    expect(num(v.value_eur)).toBe(1105)
  })

  it('el precio de una operación de HOY nunca queda en el futuro (no tapa cotizaciones automáticas posteriores)', async () => {
    const inst = await alice(() => instrument())
    const today = (await q<{ d: unknown }>(`select (now() at time zone 'UTC')::date d`))[0]!.d
    await alice(() => trade(inst, { qty: 1, price: 100, on: day(today) }))
    const r = (await q<{ future: boolean }>(`select as_of > now() as future from public.investment_prices where instrument_id = $1`, [inst]))[0]!
    expect(r.future).toBe(false)
    await alice(() => price(inst, 120, new Date().toISOString(), 'coingecko'))
    const v = (await alice(() => valuation())).find((x) => x.instrument_id === inst)!
    expect(num(v.price)).toBe(120)
  })

  it('un precio con fecha anterior insertado después NO pisa al más reciente (se ordena por la fecha del precio)', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 1, price: 100, on: '2026-12-01' }))
    await alice(() => price(inst, 130, '2026-12-18T10:00:00Z'))
    await alice(() => price(inst, 90, '2026-12-10T10:00:00Z'))
    const v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(num(v.price)).toBe(130)
  })

  it('divisas: valor en EUR = cantidad × precio × tipo de cambio; usa el último fx guardado y, si no hay, el de la operación', async () => {
    const inst = await alice(() => instrument({ currency: 'USD', symbol: 'USDSTK' }))
    await alice(() => trade(inst, { qty: 10, price: 100, fx: 0.9, on: '2026-12-01' }))
    let v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(num(v.fx)).toBe(0.9)
    expect(num(v.value_eur)).toBe(900)
    await alice(() => q(`insert into public.fx_rates (currency, rate, as_of, source) values ('USD', 0.8, '2026-12-20T00:00:00Z', 'frankfurter')`))
    v = (await alice(() => valuation())).find((r) => r.instrument_id === inst)!
    expect(num(v.fx)).toBe(0.8)
    expect(num(v.value_eur)).toBe(800)
  })

  it('fx_rates no admite EUR, tipos ≤ 0 ni origen desconocido', async () => {
    await expect(alice(() => q(`insert into public.fx_rates (currency, rate, as_of, source) values ('EUR', 1, now(), 'manual')`))).rejects.toThrow(/check/)
    await expect(alice(() => q(`insert into public.fx_rates (currency, rate, as_of, source) values ('GBP', 0, now(), 'manual')`))).rejects.toThrow(/check/)
    await expect(alice(() => q(`insert into public.fx_rates (currency, rate, as_of, source) values ('GBP', 1.1, now(), 'otro')`))).rejects.toThrow(/check/)
  })

  it('precios: > 0, origen válido y sin duplicar (instrumento, origen, fecha) — un refresco repetido es inofensivo', async () => {
    const inst = await alice(() => instrument())
    await alice(() => price(inst, 10, '2026-12-20T10:00:00Z', 'twelvedata'))
    await expect(alice(() => price(inst, 10, '2026-12-20T10:00:00Z', 'twelvedata'))).rejects.toThrow(/duplicate|unique/)
    await alice(() => q(`insert into public.investment_prices (instrument_id, price, as_of, source) values ($1, 11, '2026-12-20T10:00:00Z', 'twelvedata') on conflict do nothing`, [inst]))
    expect(await count(`public.investment_prices where instrument_id = $1 and source = 'twelvedata'`, [inst])).toBe(1)
    await expect(alice(() => price(inst, 0, '2026-12-21T10:00:00Z'))).rejects.toThrow(/check/)
    await expect(alice(() => price(inst, 5, '2026-12-21T10:00:00Z', 'magia'))).rejects.toThrow(/check/)
  })

  it('el patrimonio histórico valora a fin de cada mes con los precios de ESA fecha (no con los de hoy)', async () => {
    const m = (rows: Awaited<ReturnType<typeof nw>>['rows'], d: string) => num(rows.find((r) => day(r.month_start) === d)!.investments)
    const before = (await alice(() => nw(3))).rows
    const inst = await alice(() => instrument({ symbol: 'HIST' }))
    await alice(() => trade(inst, { qty: 10, price: 100, on: '2026-11-10' }))
    await alice(() => price(inst, 150, '2026-12-05T10:00:00Z'))
    const after = (await alice(() => nw(3))).rows
    const delta = (d: string) => m(after, d) - m(before, d)
    expect(delta('2026-12-01')).toBe(1500) // a fecha de hoy vale 10 × 150
    expect(delta('2026-11-01')).toBe(1000) // a fin de noviembre aún valía 10 × 100
    expect(delta('2026-10-01')).toBe(0) // en octubre no existía
  })

  it('RLS: Bob no ve instrumentos, operaciones ni precios de Alice y su valoración está vacía', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 1, price: 10 }))
    expect(await bob(() => count(`public.instruments where id = $1`, [inst]))).toBe(0)
    expect(await bob(() => count(`public.investment_trades where instrument_id = $1`, [inst]))).toBe(0)
    expect(await bob(() => count(`public.investment_prices where instrument_id = $1`, [inst]))).toBe(0)
    expect((await bob(() => valuation())).length).toBe(0)
    await expect(bob(() => trade(inst, { qty: 1, price: 10 }))).rejects.toThrow(/not found/)
    await db.exec(`set role anon`)
    try {
      await expect(q(`select * from public.instrument_valuation(null)`)).rejects.toThrow(/permission/)
      await expect(q(`select * from public.investment_trades`)).rejects.toThrow(/permission/)
    } finally {
      await db.exec(`reset role`)
    }
  })

  it('conciliación: el saldo de una cuenta = inicial + movimientos + efectivo de operaciones (verificado con SQL independiente)', async () => {
    const inst = await alice(() => instrument())
    await alice(() => trade(inst, { qty: 3, price: 33.33, fee: 0.99, account: BROKER, on: '2026-12-02' }))
    await alice(() => trade(inst, { side: 'sell', qty: 1, price: 40, fee: 0.5, account: BROKER, on: '2026-12-03' }))
    const direct = num((await q<{ v: string }>(
      `select a.initial_balance
         + coalesce((select sum(case when type='income' then amount when type='expense' then -amount
                                      when transfer_direction='in' then amount else -amount end)
                       from public.transactions t where t.account_id = a.id and t.status='posted' and t.occurred_on >= a.initial_balance_date), 0)
         + coalesce((select sum(case when side='buy' then -round((quantity*unit_price+fee)*fx_to_eur,2)
                                      else round((quantity*unit_price-fee)*fx_to_eur,2) end)
                       from public.investment_trades x where x.account_id = a.id and x.traded_on >= a.initial_balance_date), 0) as v
         from public.accounts a where a.id = $1`, [BROKER]))[0]!.v)
    expect(await alice(() => balance(BROKER))).toBeCloseTo(direct, 2)
  })
})
