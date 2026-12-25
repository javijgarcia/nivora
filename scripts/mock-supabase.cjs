/*
 * Supabase simulado (SOLO PARA PRUEBAS E2E LOCALES). Imita lo mínimo de GoTrue + PostgREST
 * para verificar la app sin un proyecto real. No valida RLS: eso lo cubre tests/db con Postgres real.
 */
const http = require('node:http')
const crypto = require('node:crypto')

const USER_ID = crypto.randomUUID()
const uuid = () => crypto.randomUUID()

function createState() {
  const bbva = uuid()
  const cash = uuid()
  const cat = (name, kind, icon, color, sort) => ({ id: uuid(), parent_id: null, name, kind, icon, color, sort_order: sort, is_archived: false })
  const categories = [
    cat('Alimentación', 'expense', 'shopping-basket', '#238B70', 10),
    cat('Transporte', 'expense', 'car', '#3B82A0', 20),
    cat('Ocio', 'expense', 'ticket', '#C65F8A', 50),
    cat('Restaurantes', 'expense', 'utensils', '#D98A4B', 40),
    cat('Nómina', 'income', 'briefcase', '#238B70', 10),
    cat('Otros ingresos', 'income', 'tag', '#7A8F96', 60),
  ]
  const supermercado = { id: uuid(), parent_id: categories[0].id, name: 'Supermercado', kind: 'expense', icon: 'shopping-basket', color: '#238B70', sort_order: 0, is_archived: false }
  categories.push(supermercado)
  const acc = (id, name, type, icon, color, initial) => ({
    id, name, type, institution: null, icon, color, initial_balance: initial, initial_balance_date: '2026-01-01',
    currency: 'EUR', is_archived: false, include_in_net_worth: true, sort_order: 0, created_at: new Date().toISOString(),
  })
  return {
    user: { id: USER_ID, email: 'javi@test.dev' },
    profile: { display_name: 'Javi Pérez', timezone: 'Europe/Madrid', locale: 'es-ES', currency: 'EUR' },
    preferences: { theme: 'system', hide_balances: false, auto_hide_on_open: false },
    accounts: [acc(bbva, 'BBVA Nómina', 'checking', 'landmark', '#238B70', 1000.5), acc(cash, 'Efectivo', 'cash', 'banknote', '#D98A4B', 50)],
    categories,
    transactions: [
      { id: uuid(), account_id: bbva, category_id: categories[4].id, type: 'income', status: 'posted', amount: 1500, description: 'Nómina noviembre', notes: null, tags: [], occurred_on: '2026-12-01', transfer_id: null, transfer_direction: null, created_at: '2026-12-01T08:00:00Z' },
      { id: uuid(), account_id: bbva, category_id: categories[0].id, type: 'expense', status: 'posted', amount: 45.3, description: 'Mercadona', notes: 'compra grande', tags: ['compra'], occurred_on: '2026-12-09', transfer_id: null, transfer_direction: null, created_at: '2026-12-09T18:00:00Z' },
      { id: uuid(), account_id: cash, category_id: categories[3].id, type: 'expense', status: 'posted', amount: 12.8, description: 'Menú del día', notes: null, tags: [], occurred_on: '2026-12-10', transfer_id: null, transfer_direction: null, created_at: '2026-12-10T13:30:00Z' },
    ],
    transfers: [],
    importBatches: [],
    importRows: [],
    recurringRules: [],
    scheduled: [],
    budgets: [],
    goals: [],
    contributions: [],
    debts: [],
    debtPayments: [],
    instruments: [],
    trades: [],
    prices: [],
    fxRates: [],
    dashboardPrefs: { layout: [
      { id: 'net_worth', visible: true }, { id: 'spent_today', visible: true }, { id: 'accounts', visible: true }, { id: 'monthly_summary', visible: true },
      { id: 'investments', visible: true }, { id: 'upcoming', visible: true }, { id: 'goals', visible: true }, { id: 'recent_transactions', visible: true },
    ] },
    received: [], // POST de movimientos recibidos (para verificar sincronización)
    log: [],
  }
}

function balances(state) {
  return state.accounts.map((a) => {
    const sum = state.transactions
      .filter((t) => t.account_id === a.id && t.status === 'posted' && t.occurred_on >= a.initial_balance_date)
      .reduce((s, t) => s + (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.transfer_direction === 'in' ? t.amount : -t.amount), 0)
    const cash = a.currency !== 'EUR' ? 0 : (state.trades || [])
      .filter((t) => t.account_id === a.id && t.traded_on >= a.initial_balance_date)
      .reduce((s2, t) => s2 + (t.side === 'buy' ? -round2((t.quantity * t.unit_price + t.fee) * t.fx_to_eur) : round2((t.quantity * t.unit_price - t.fee) * t.fx_to_eur)), 0)
    return { account_id: a.id, currency: a.currency, balance: Math.round((a.initial_balance + sum + cash) * 100) / 100 }
  })
}

/** Réplica en JS de la RPC search_transactions (misma semántica que la SQL; la SQL real se prueba en tests/db). */
function searchTransactions(state, a) {
  const q = (a.p_q || '').trim().toLowerCase()
  const childIds = a.p_category_id ? state.categories.filter((c) => c.parent_id === a.p_category_id).map((c) => c.id) : []
  const filtered = state.transactions.filter((t) => {
    if (q && !`${t.description} ${t.notes || ''} ${(t.tags || []).join(' ')}`.toLowerCase().includes(q)) return false
    if (a.p_type && t.type !== a.p_type) return false
    if (a.p_account_id && t.account_id !== a.p_account_id) return false
    if (a.p_status && t.status !== a.p_status) return false
    if (a.p_from && t.occurred_on < a.p_from) return false
    if (a.p_to && t.occurred_on > a.p_to) return false
    if (a.p_category_id && t.category_id !== a.p_category_id && !childIds.includes(t.category_id)) return false
    return true
  }).sort((x, y) => (y.occurred_on + y.created_at).localeCompare(x.occurred_on + x.created_at))
  const posted = filtered.filter((t) => t.status === 'posted')
  const sum = (type) => Math.round(posted.filter((t) => t.type === type).reduce((s, t) => s + t.amount, 0) * 100) / 100
  const limit = Math.max(1, Math.min(a.p_limit ?? 40, 200))
  const offset = Math.max(0, a.p_offset ?? 0)
  return filtered.slice(offset, offset + limit).map((t) => ({ ...t, total_count: filtered.length, total_income: sum('income'), total_expense: sum('expense') }))
}

const round2 = (v) => Math.round(v * 100) / 100
const signed = (t) => (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.transfer_direction === 'in' ? t.amount : -t.amount)
function monthStart(today, back) {
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - back
  while (m < 1) { m += 12; y -= 1 }
  return `${y}-${String(m).padStart(2, '0')}-01`
}
function monthEnd(iso) {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7))
  return `${iso.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
/** Réplica en JS de net_worth_history (misma semántica que la SQL; la SQL real se prueba en tests/db). */
function netWorthHistory(state, a) {
  const months = Math.max(1, Math.min(a.p_months ?? 12, 36))
  const accounts = state.accounts.filter((x) => !x.is_archived && x.include_in_net_worth && x.currency === 'EUR')
  const out = []
  for (let n = months - 1; n >= 0; n--) {
    const m = monthStart(a.p_today, n)
    const upto = n === 0 ? null : monthEnd(m)
    let assets = 0, liabilities = 0, count = 0
    for (const acc of accounts) {
      if (upto && acc.initial_balance_date > upto) continue
      const cash = (state.trades || []).filter((t) => t.account_id === acc.id && t.traded_on >= acc.initial_balance_date && (!upto || t.traded_on <= upto))
        .reduce((s, t) => s + (t.side === 'buy' ? -round2((t.quantity * t.unit_price + t.fee) * t.fx_to_eur) : round2((t.quantity * t.unit_price - t.fee) * t.fx_to_eur)), 0)
      const bal = acc.initial_balance + cash + state.transactions
        .filter((t) => t.account_id === acc.id && t.status === 'posted' && t.occurred_on >= acc.initial_balance_date && (!upto || t.occurred_on <= upto))
        .reduce((s, t) => s + signed(t), 0)
      count++; assets += Math.max(bal, 0); liabilities += Math.max(-bal, 0)
    }
    const investments = valuation(state, upto).reduce((s, v) => s + (v.value_eur || 0), 0)
    assets += investments
    out.push({ month_start: m, is_current: n === 0, accounts: count, assets: round2(assets), liabilities: round2(liabilities), investments: round2(investments) })
  }
  return out
}
function monthlySummary(state, a) {
  const months = Math.max(1, Math.min(a.p_months ?? 6, 36))
  const out = []
  for (let n = months - 1; n >= 0; n--) {
    const m = monthStart(a.p_today, n), end = monthEnd(m)
    let income = 0, expense = 0
    for (const t of state.transactions) {
      if (t.status !== 'posted' || (t.type !== 'income' && t.type !== 'expense') || t.occurred_on < m || t.occurred_on > end) continue
      const acc = state.accounts.find((x) => x.id === t.account_id)
      if (!acc || !acc.include_in_net_worth || acc.currency !== 'EUR') continue
      if (t.type === 'income') income += t.amount; else expense += t.amount
    }
    out.push({ month_start: m, income: round2(income), expense: round2(expense) })
  }
  return out
}

// ---- Fase 5: planificación (réplica en JS de las RPC de 20261223000005_planning.sql; la SQL real se prueba en tests/db) ----
const parseISO = (iso) => new Date(`${iso}T00:00:00Z`)
const toISO = (d) => d.toISOString().slice(0, 10)
const addDays = (iso, n) => { const d = parseISO(iso); d.setUTCDate(d.getUTCDate() + n); return toISO(d) }
function occurrenceDate(start, freq, custom, k) {
  if (freq === 'weekly') return addDays(start, 7 * k)
  if (freq === 'biweekly') return addDays(start, 14 * k)
  if (freq === 'custom') return addDays(start, custom * k)
  const months = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, yearly: 12 }[freq]
  const s0 = parseISO(start)
  const total = s0.getUTCMonth() + months * k
  const y = s0.getUTCFullYear() + Math.floor(total / 12), m = ((total % 12) + 12) % 12
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return toISO(new Date(Date.UTC(y, m, Math.min(s0.getUTCDate(), last))))
}
function materializeRule(state, r, until) {
  if (!r.is_active) return 0
  const from = addDays(r.materialized_through, 1)
  const to = r.end_date && r.end_date < until ? r.end_date : until
  if (from > to) return 0
  let n = 0
  for (let k = 0; k <= 20000; k++) {
    const d = occurrenceDate(r.start_date, r.frequency, r.custom_days, k)
    if (d > to) break
    if (d >= from && !state.scheduled.some((x) => x.rule_id === r.id && x.original_on === d)) {
      state.scheduled.push({ id: uuid(), rule_id: r.id, account_id: r.account_id, to_account_id: r.to_account_id, category_id: r.category_id, type: r.type, amount: r.amount, description: r.description, notes: r.notes, scheduled_on: d, original_on: d, status: 'planned', is_override: false, completed_on: null, transaction_id: null, transfer_id: null, created_at: new Date().toISOString() })
      n++
    }
  }
  r.materialized_through = to
  return n
}
function pushTransfer(state, id, from, to, amount, date, description, notes) {
  state.transfers.push({ id, from_account_id: from, to_account_id: to, amount, occurred_on: date, notes: notes ?? null })
  const base = { category_id: null, type: 'transfer', status: 'posted', amount, description: description || '', notes: null, tags: [], occurred_on: date, transfer_id: id, created_at: new Date().toISOString() }
  state.transactions.push({ ...base, id: uuid(), account_id: from, transfer_direction: 'out' })
  state.transactions.push({ ...base, id: uuid(), account_id: to, transfer_direction: 'in' })
}
function balanceForecast(state, today) {
  const bal = new Map(balances(state).map((b) => [b.account_id, b.balance]))
  const inSet = new Set(state.accounts.filter((a) => !a.is_archived && !a.is_debt && a.include_in_net_worth && a.currency === 'EUR').map((a) => a.id))
  const base = [...inSet].reduce((s, id) => s + (bal.get(id) || 0), 0)
  return [0, 7, 30, 90].map((h) => {
    const lim = addDays(today, h)
    let delta = 0, inc = 0, exp = 0, count = 0
    for (const i of state.scheduled.filter((x) => x.status === 'planned' && x.scheduled_on <= lim)) {
      const f = inSet.has(i.account_id), t = i.to_account_id ? inSet.has(i.to_account_id) : false
      if (i.type === 'income' && f) { delta += i.amount; inc += i.amount }
      if (i.type === 'expense' && f) { delta -= i.amount; exp += i.amount }
      if (i.type === 'transfer') { if (f) delta -= i.amount; if (t) delta += i.amount }
      if (f || t) count++
    }
    return { horizon: h, projected: round2(base + delta), planned_income: round2(inc), planned_expense: round2(exp), planned_count: count }
  })
}
function budgetStatus(state, month) {
  const m = `${month.slice(0, 7)}-01`, end = monthEnd(m)
  return state.budgets.filter((b) => b.is_active !== false).map((b) => {
    const ids = new Set([b.category_id, ...state.categories.filter((c) => c.parent_id === b.category_id).map((c) => c.id)])
    const spent = state.transactions.filter((t) => t.type === 'expense' && t.status === 'posted' && t.occurred_on >= m && t.occurred_on <= end && ids.has(t.category_id)).reduce((x, t) => x + t.amount, 0)
    return { budget_id: b.id, category_id: b.category_id, amount: b.amount, spent: round2(spent) }
  })
}
function goalsView(state) {
  return state.goals.map((g) => ({ ...g, saved: round2(state.contributions.filter((c) => c.goal_id === g.id).reduce((s, c) => s + c.amount, 0)) }))
}
function planningRpc(state, fn, a, err, json, res) {
  if (fn === 'materialize_recurring') {
    const until = addDays(a.p_today, Math.min(Math.max(a.p_horizon ?? 366, 1), 730))
    let n = 0
    for (const r of state.recurringRules) n += materializeRule(state, r, until)
    return json(200, n)
  }
  if (fn === 'save_recurring_rule') {
    const existing = state.recurringRules.find((r) => r.id === a.p_id)
    const through = (() => { const x = addDays(a.p_start_date, -1), y = addDays(a.p_today, -1); return x > y ? x : y })()
    if (a.p_type === 'transfer' ? !a.p_to_account_id || a.p_to_account_id === a.p_account_id : a.p_to_account_id) return err('23514', 'check violation')
    const cat = a.p_category_id && state.categories.find((c) => c.id === a.p_category_id)
    if (cat && cat.kind !== a.p_type) return err('23514', 'category kind does not match transaction type')
    const vals = { account_id: a.p_account_id, to_account_id: a.p_to_account_id ?? null, category_id: a.p_category_id ?? null, type: a.p_type, amount: Number(a.p_amount), description: a.p_description || '', notes: a.p_notes ?? null, frequency: a.p_frequency, custom_days: a.p_custom_days ?? null, start_date: a.p_start_date, end_date: a.p_end_date ?? null, is_active: a.p_is_active }
    let r = existing
    if (r) {
      Object.assign(r, vals, { materialized_through: through })
      state.scheduled = state.scheduled.filter((x) => !(x.rule_id === r.id && x.status === 'planned' && !x.is_override && x.original_on >= a.p_today))
    } else {
      r = { id: a.p_id, ...vals, materialized_through: through, created_at: new Date().toISOString() }
      state.recurringRules.push(r)
    }
    if (a.p_is_active) materializeRule(state, r, addDays(a.p_today, 366))
    return json(200, a.p_id)
  }
  if (fn === 'delete_recurring_rule') {
    if (!state.recurringRules.some((r) => r.id === a.p_id)) return err('P0002', 'rule not found', 404)
    state.scheduled = state.scheduled.filter((x) => !(x.rule_id === a.p_id && x.status === 'planned'))
    for (const x of state.scheduled) if (x.rule_id === a.p_id) x.rule_id = null
    state.recurringRules = state.recurringRules.filter((r) => r.id !== a.p_id)
    res.writeHead(204); return res.end()
  }
  if (fn === 'complete_scheduled') {
    const s = state.scheduled.find((x) => x.id === a.p_id)
    if (!s) return err('P0002', 'scheduled item not found', 404)
    if (s.status === 'done') return json(200, { transaction_id: s.transaction_id, transfer_id: s.transfer_id, already_done: true })
    if (s.status === 'skipped') return err('22023', 'scheduled item is skipped')
    const amount = a.p_amount != null ? Number(a.p_amount) : s.amount
    const date = a.p_occurred_on || s.scheduled_on
    const desc = a.p_description != null ? a.p_description : s.description
    let tx = null, tr = null
    if (s.type === 'transfer') { tr = uuid(); pushTransfer(state, tr, s.account_id, s.to_account_id, amount, date, desc, s.notes) }
    else {
      tx = uuid()
      state.transactions.push({ id: tx, account_id: s.account_id, category_id: s.category_id, type: s.type, status: 'posted', amount, description: desc, notes: s.notes, tags: [], occurred_on: date, transfer_id: null, transfer_direction: null, created_at: new Date().toISOString() })
    }
    Object.assign(s, { status: 'done', completed_on: date, transaction_id: tx, transfer_id: tr })
    return json(200, { transaction_id: tx, transfer_id: tr, already_done: false })
  }
  if (fn === 'skip_scheduled') {
    const s = state.scheduled.find((x) => x.id === a.p_id)
    if (!s) return err('P0002', 'scheduled item not found', 404)
    if (s.status === 'done') return err('22023', 'scheduled item already completed')
    s.status = 'skipped'
    res.writeHead(204); return res.end()
  }
  if (fn === 'reopen_scheduled') {
    const s = state.scheduled.find((x) => x.id === a.p_id)
    if (!s) return err('P0002', 'scheduled item not found', 404)
    if (s.status !== 'planned') {
      if (s.transaction_id) state.transactions = state.transactions.filter((t) => t.id !== s.transaction_id)
      if (s.transfer_id) { state.transactions = state.transactions.filter((t) => t.transfer_id !== s.transfer_id); state.transfers = state.transfers.filter((t) => t.id !== s.transfer_id) }
      Object.assign(s, { status: 'planned', completed_on: null, transaction_id: null, transfer_id: null })
    }
    res.writeHead(204); return res.end()
  }
  if (fn === 'balance_forecast') return json(200, balanceForecast(state, a.p_today))
  if (fn === 'budget_status') return json(200, budgetStatus(state, a.p_month))
  return null
}


// ---- Fase 6: deudas e inversiones (réplica en JS de 20261224000006_wealth.sql; la SQL real se prueba en tests/db) ----
function qtyAt(state, instrumentId, upto, extraTrades) {
  let q = 0
  for (const t of [...state.trades, ...(extraTrades || [])].filter((x) => x.instrument_id === instrumentId && (!upto || x.traded_on <= upto))) q += t.side === 'buy' ? t.quantity : -t.quantity
  return Math.round(q * 1e8) / 1e8
}
function valuation(state, upto) {
  const lim = upto ? `${upto}T23:59:59.999Z` : '9999-12-31T00:00:00Z'
  const out = []
  for (const i of state.instruments) {
    const qty = qtyAt(state, i.id, upto)
    if (qty <= 0) continue
    const pr = state.prices.map((p, n) => ({ p, n })).filter((x) => x.p.instrument_id === i.id && x.p.as_of <= lim).sort((a, b) => b.p.as_of.localeCompare(a.p.as_of) || b.n - a.n)[0]?.p || null
    let fx = 1
    if (i.currency !== 'EUR') {
      const f = state.fxRates.filter((x) => x.currency === i.currency && x.as_of <= lim).sort((a, b) => b.as_of.localeCompare(a.as_of))[0]
      const lastTrade = state.trades.filter((t) => t.instrument_id === i.id && (!upto || t.traded_on <= upto)).sort((a, b) => b.traded_on.localeCompare(a.traded_on))[0]
      fx = f ? f.rate : lastTrade ? lastTrade.fx_to_eur : null
    }
    out.push({ instrument_id: i.id, quantity: qty, price: pr ? pr.price : null, price_as_of: pr ? pr.as_of : null, price_source: pr ? pr.source : null, currency: i.currency, fx, value_eur: pr && fx != null ? round2(qty * pr.price * fx) : null })
  }
  return out
}
const debtOutstanding = (state, d) => Math.max(0, -(balances(state).find((b) => b.account_id === d.account_id)?.balance ?? 0))
function sellsOk(state, instrumentId, trades) {
  const list = trades.filter((t) => t.instrument_id === instrumentId).sort((a, b) => (a.traded_on === b.traded_on ? (a.side === 'buy' ? -1 : 1) - (b.side === 'buy' ? -1 : 1) : a.traded_on.localeCompare(b.traded_on)))
  let q = 0
  for (const t of list) { q += t.side === 'buy' ? t.quantity : -t.quantity; if (q < -1e-9) return false }
  return true
}
function wealthRpc(state, fn, a, err, json, res) {
  const noContent = () => { res.writeHead(204); return res.end() }
  if (fn === 'instrument_valuation') return json(200, valuation(state, a.p_upto))
  if (fn === 'save_debt') {
    const existing = state.debts.find((d) => d.id === a.p_id)
    const principal = Number(a.p_initial_principal)
    if (a.p_payment_account_id && state.accounts.find((x) => x.id === a.p_payment_account_id)?.is_debt) return err('23514', 'payment account cannot be a debt')
    const vals = { creditor: a.p_creditor, kind: a.p_kind, interest_rate: a.p_interest_rate == null ? null : Number(a.p_interest_rate), payment_amount: a.p_payment_amount == null ? null : Number(a.p_payment_amount), frequency: a.p_frequency, start_date: a.p_start_date, due_date: a.p_due_date ?? null, next_due_on: a.p_next_due_on ?? null, payment_account_id: a.p_payment_account_id ?? null, notes: a.p_notes ?? null }
    if (existing) {
      Object.assign(existing, vals, { initial_principal: principal })
      const acc = state.accounts.find((x) => x.id === existing.account_id); if (acc) acc.name = vals.creditor
      return json(200, a.p_id)
    }
    const out = Number(a.p_opening_outstanding)
    if (!(out > 0)) return err('23514', 'opening outstanding must be positive')
    if (out > principal) return err('23514', 'outstanding capital cannot exceed the initial principal')
    const accId = uuid()
    state.accounts.push({ id: accId, name: vals.creditor, type: 'other', institution: null, icon: 'landmark', color: '#E76F6F', initial_balance: -out, initial_balance_date: a.p_opening_date, currency: 'EUR', is_archived: false, include_in_net_worth: true, sort_order: 0, is_debt: true, created_at: new Date().toISOString() })
    state.debts.push({ id: a.p_id, account_id: accId, ...vals, initial_principal: principal, is_archived: false, created_at: new Date().toISOString() })
    return json(200, a.p_id)
  }
  if (fn === 'record_debt_payment') {
    const d = state.debts.find((x) => x.id === a.p_debt_id)
    if (!d) return err('P0002', 'debt not found', 404)
    if (state.debtPayments.some((p) => p.id === a.p_id)) return json(200, a.p_id)
    const principal = Number(a.p_principal), interest = Number(a.p_interest)
    if (!['regular', 'extra'].includes(a.p_kind)) return err('22023', 'invalid payment kind')
    if (!(principal >= 0 && interest >= 0 && principal + interest > 0)) return err('23514', 'payment must be positive')
    const from = state.accounts.find((x) => x.id === a.p_from_account_id)
    if (!from || from.is_debt) return err('23514', 'payment account cannot be a debt')
    const debtAcc = state.accounts.find((x) => x.id === d.account_id)
    if (a.p_paid_on < debtAcc.initial_balance_date) return err('22023', 'payment before the opening date of the debt')
    if (principal > debtOutstanding(state, d) + 1e-9) return err('23514', 'principal exceeds the outstanding capital')
    let transferId = null, interestTx = null
    if (principal > 0) { transferId = a.p_id; pushTransfer(state, a.p_id, a.p_from_account_id, d.account_id, principal, a.p_paid_on, `Capital · ${d.creditor}`, a.p_notes) }
    if (interest > 0) {
      interestTx = uuid()
      state.transactions.push({ id: interestTx, account_id: a.p_from_account_id, category_id: a.p_interest_category_id ?? null, type: 'expense', status: 'posted', amount: interest, description: `Intereses · ${d.creditor}`, notes: null, tags: [], occurred_on: a.p_paid_on, transfer_id: null, transfer_direction: null, created_at: new Date().toISOString() })
    }
    state.debtPayments.push({ id: a.p_id, debt_id: d.id, paid_on: a.p_paid_on, principal, interest, kind: a.p_kind, from_account_id: a.p_from_account_id, transfer_id: transferId, interest_tx_id: interestTx, notes: a.p_notes ?? null, created_at: new Date().toISOString() })
    if (a.p_kind === 'regular' && d.next_due_on) d.next_due_on = occurrenceDate(d.next_due_on, d.frequency, null, 1)
    return json(200, a.p_id)
  }
  if (fn === 'delete_debt_payment') {
    const p = state.debtPayments.find((x) => x.id === a.p_id)
    if (!p) return err('P0002', 'payment not found', 404)
    if (p.transfer_id) { state.transactions = state.transactions.filter((t) => t.transfer_id !== p.transfer_id); state.transfers = state.transfers.filter((t) => t.id !== p.transfer_id) }
    if (p.interest_tx_id) state.transactions = state.transactions.filter((t) => t.id !== p.interest_tx_id)
    state.debtPayments = state.debtPayments.filter((x) => x.id !== p.id)
    return noContent()
  }
  if (fn === 'set_debt_archived') {
    const d = state.debts.find((x) => x.id === a.p_id)
    if (!d) return err('P0002', 'debt not found', 404)
    if (a.p_archived && debtOutstanding(state, d) > 0) return err('23514', 'debt still has outstanding capital')
    d.is_archived = !!a.p_archived
    const acc = state.accounts.find((x) => x.id === d.account_id); if (acc) acc.is_archived = !!a.p_archived
    return noContent()
  }
  if (fn === 'delete_debt') {
    const d = state.debts.find((x) => x.id === a.p_id)
    if (!d) return err('P0002', 'debt not found', 404)
    for (const p of state.debtPayments.filter((x) => x.debt_id === d.id)) {
      if (p.transfer_id) { state.transactions = state.transactions.filter((t) => t.transfer_id !== p.transfer_id); state.transfers = state.transfers.filter((t) => t.id !== p.transfer_id) }
      if (p.interest_tx_id) state.transactions = state.transactions.filter((t) => t.id !== p.interest_tx_id)
    }
    state.debtPayments = state.debtPayments.filter((x) => x.debt_id !== d.id)
    state.debts = state.debts.filter((x) => x.id !== d.id)
    state.accounts = state.accounts.filter((x) => x.id !== d.account_id)
    return noContent()
  }
  if (fn === 'record_trade') {
    const ins = state.instruments.find((x) => x.id === a.p_instrument_id)
    if (!ins) return err('P0002', 'instrument not found', 404)
    if (state.trades.some((t) => t.id === a.p_id)) return json(200, a.p_id)
    const fx = Number(a.p_fx_to_eur)
    if (ins.currency === 'EUR' && fx !== 1) return err('23514', 'EUR instruments use an exchange rate of 1')
    if (a.p_account_id) { const acc = state.accounts.find((x) => x.id === a.p_account_id); if (!acc || acc.currency !== 'EUR' || acc.is_debt) return err('23514', 'the linked account must be a regular EUR account') }
    if (!(Number(a.p_quantity) > 0) || !(Number(a.p_unit_price) > 0) || Number(a.p_fee) < 0) return err('23514', 'check violation')
    const row = { id: a.p_id, instrument_id: ins.id, side: a.p_side, quantity: Number(a.p_quantity), unit_price: Number(a.p_unit_price), fee: Number(a.p_fee), fx_to_eur: fx, traded_on: a.p_traded_on, account_id: a.p_account_id ?? null, notes: a.p_notes ?? null, created_at: new Date().toISOString() }
    if (!sellsOk(state, ins.id, [...state.trades, row])) return err('23514', 'sell exceeds the holdings at that date')
    state.trades.push(row)
    state.prices.push({ id: uuid(), instrument_id: ins.id, price: row.unit_price, as_of: new Date(Math.min(Date.parse(`${row.traded_on}T12:00:00Z`), Date.now())).toISOString(), source: 'trade', trade_id: row.id })
    return json(200, a.p_id)
  }
  if (fn === 'delete_trade') {
    const t = state.trades.find((x) => x.id === a.p_id)
    if (!t) return err('P0002', 'trade not found', 404)
    if (!sellsOk(state, t.instrument_id, state.trades.filter((x) => x.id !== t.id))) return err('23514', 'sell exceeds the holdings at that date')
    state.trades = state.trades.filter((x) => x.id !== t.id)
    state.prices = state.prices.filter((p) => p.trade_id !== t.id)
    return noContent()
  }
  return null
}

function startMock(port = 54321) {
  const state = createState()
  const headerToken = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify({ sub: USER_ID, role: 'authenticated', aud: 'authenticated', email: state.user.email, exp: 4102444800, iat: 1700000000 })).toString('base64url')
  const ACCESS_TOKEN = `${headerToken}.${body}.mock-signature`

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const origin = req.headers.origin || '*'
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range')
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }

    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks).toString('utf8')
    const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    state.log.push(`${req.method} ${url.pathname}${url.search}`)

    const p = url.pathname

    if (p === '/__state') return json(200, state)
    if (p === '/__reset') { Object.assign(state, createState()); return json(200, { ok: true }) }

    // ---- GoTrue ----
    if (p === '/auth/v1/user' && req.method === 'GET') {
      const auth = req.headers.authorization || ''
      if (!auth.includes(ACCESS_TOKEN)) return json(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid token' })
      return json(200, { id: USER_ID, aud: 'authenticated', role: 'authenticated', email: state.user.email, app_metadata: {}, user_metadata: { display_name: state.profile.display_name }, created_at: '2026-01-01T00:00:00Z' })
    }
    if (p === '/auth/v1/.well-known/jwks.json') return json(200, { keys: [] })
    if (p === '/auth/v1/logout') { res.writeHead(204); return res.end() }

    // ---- PostgREST ----
    if (p.startsWith('/rest/v1/')) {
      const name = p.slice('/rest/v1/'.length)
      const prefer = req.headers.prefer || ''
      const wantsObject = (req.headers.accept || '').includes('pgrst.object')
      const wantsRows = prefer.includes('return=representation')
      const reply = (rows, code = 200) => (wantsObject ? (rows[0] ? json(code, rows[0]) : json(406, { code: 'PGRST116', message: 'no rows' })) : json(code, rows))
      const err = (code, message, status = 400) => json(status, { code, message, details: null, hint: null })

      // ---- RPC ----
      if (name.startsWith('rpc/')) {
        const fn = name.slice(4)
        const a = JSON.parse(raw || '{}')
        state.rpcLog = state.rpcLog || []
        state.rpcLog.push({ fn, args: a })
        if ((state.failRpc || []).includes(fn)) return err('PGRST202', 'Could not find the function public.' + fn, 404)
        if (fn === 'search_transactions') return json(200, searchTransactions(state, a))
        if (fn === 'restore_backup') {
          // Réplica en JS de la SQL (la SQL real se prueba en tests/db/phase7): solo añade lo que falta, categorías por nombre
          const t = a.p_tables || {}
          const own = { accounts: state.accounts, transfers: state.transfers, transactions: state.transactions, recurring_rules: state.recurringRules, scheduled_transactions: state.scheduled, budgets: state.budgets, savings_goals: state.goals, goal_contributions: state.contributions, debts: state.debts, debt_payments: state.debtPayments, instruments: state.instruments, investment_trades: state.trades, investment_prices: state.prices, fx_rates: state.fxRates }
          const withCat = new Set(['transactions', 'recurring_rules', 'scheduled_transactions', 'budgets'])
          const sum = {}, map = {}, adds = {}, catAdds = []
          const cats = [...(t.categories || [])].sort((x, y) => (x.parent_id ? 1 : 0) - (y.parent_id ? 1 : 0))
          for (const c of cats) {
            const parent = c.parent_id ? (map[c.parent_id] || c.parent_id) : null
            const hit = state.categories.find((x) => x.id === c.id) || state.categories.find((x) => x.kind === c.kind && x.name.toLowerCase() === c.name.toLowerCase() && (x.parent_id ?? null) === parent)
            if (hit) map[c.id] = hit.id
            else { map[c.id] = c.id; catAdds.push({ ...c, parent_id: parent }); state.categories.push({ ...c, parent_id: parent }) }
          }
          sum.categories = { total: cats.length, inserted: catAdds.length, skipped: cats.length - catAdds.length }
          for (const [name, list] of Object.entries(own)) {
            const rows = t[name] || []
            adds[name] = []
            for (const r of rows) {
              if (list.some((x) => x.id === r.id) || adds[name].some((x) => x.id === r.id)) continue
              const row = { ...r }
              if (withCat.has(name) && row.category_id) row.category_id = map[row.category_id] || row.category_id
              adds[name].push(row)
            }
            sum[name] = { total: rows.length, inserted: adds[name].length, skipped: rows.length - adds[name].length }
          }
          if (a.p_dry_run) { for (const c of catAdds) state.categories.splice(state.categories.findIndex((x) => x.id === c.id), 1); return err('OBDRY', JSON.stringify(sum)) }
          for (const [name, list] of Object.entries(own)) list.push(...adds[name])
          return json(200, sum)
        }
        if (fn === 'net_worth_history') return json(200, netWorthHistory(state, a))
        if (fn === 'monthly_summary') return json(200, monthlySummary(state, a))
        if (fn === 'create_transfer') {
          if (a.p_from_account_id === a.p_to_account_id) return err('23514', 'check violation')
          if (state.transfers.some((t) => t.id === a.p_id)) return json(200, a.p_id)
          state.transfers.push({ id: a.p_id, from_account_id: a.p_from_account_id, to_account_id: a.p_to_account_id, amount: Number(a.p_amount), occurred_on: a.p_occurred_on, notes: a.p_notes ?? null })
          const base = { category_id: null, type: 'transfer', status: 'posted', amount: Number(a.p_amount), description: a.p_description || '', notes: null, tags: [], occurred_on: a.p_occurred_on, transfer_id: a.p_id, created_at: new Date().toISOString() }
          state.transactions.push({ ...base, id: uuid(), account_id: a.p_from_account_id, transfer_direction: 'out' })
          state.transactions.push({ ...base, id: uuid(), account_id: a.p_to_account_id, transfer_direction: 'in' })
          return json(200, a.p_id)
        }
        if (fn === 'update_transfer') {
          const t = state.transfers.find((x) => x.id === a.p_id)
          if (!t) return err('P0002', 'transfer not found', 404)
          if (a.p_from_account_id === a.p_to_account_id) return err('23514', 'check violation')
          Object.assign(t, { from_account_id: a.p_from_account_id, to_account_id: a.p_to_account_id, amount: Number(a.p_amount), occurred_on: a.p_occurred_on, notes: a.p_notes ?? null })
          for (const l of state.transactions.filter((x) => x.transfer_id === a.p_id)) {
            l.account_id = l.transfer_direction === 'out' ? a.p_from_account_id : a.p_to_account_id
            l.amount = Number(a.p_amount); l.occurred_on = a.p_occurred_on; l.description = a.p_description || ''
          }
          res.writeHead(204); return res.end()
        }
        if (fn === 'import_transactions') {
          const done = state.importBatches.find((b) => b.id === a.p_batch_id)
          if (done) return json(200, { batch_id: done.id, imported: done.imported_count, duplicates: done.duplicate_count, rejected: done.rejected_count, already_done: true })
          const account = state.accounts.find((x) => x.id === a.p_account_id && !x.is_archived)
          if (!account) return err('23503', 'account not found or archived')
          const rowsIn = a.p_rows || [], skipped = a.p_skipped || []
          if (rowsIn.length + skipped.length === 0) return err('22023', 'nothing to import')
          // todo o nada: validar TODO antes de tocar el estado
          const fps = new Set(state.transactions.filter((t) => t.account_id === a.p_account_id && t.import_fingerprint).map((t) => t.import_fingerprint))
          for (const r of rowsIn) {
            if (!['income', 'expense'].includes(r.type) || !(Number(r.amount) > 0)) return err('22023', 'invalid row')
            const cat = r.category_id && state.categories.find((c) => c.id === r.category_id)
            if (cat && cat.kind !== r.type) return err('23514', 'category kind does not match transaction type')
            if (r.fingerprint) { if (fps.has(r.fingerprint)) return err('23505', 'duplicate key value violates unique constraint', 409); fps.add(r.fingerprint) }
          }
          if (state.failImport) return err('XX000', 'boom', 500)
          const batch = { id: a.p_batch_id, account_id: a.p_account_id, source: a.p_source, file_name: a.p_file_name, status: 'completed', total_rows: rowsIn.length + skipped.length, imported_count: rowsIn.length, duplicate_count: skipped.filter((x) => x.status === 'duplicate').length, rejected_count: skipped.filter((x) => x.status === 'rejected').length, created_at: new Date().toISOString(), reverted_at: null }
          state.importBatches.push(batch)
          for (const r of rowsIn) {
            const id = uuid()
            state.transactions.push({ id, account_id: a.p_account_id, category_id: r.category_id || null, type: r.type, status: 'posted', amount: Number(r.amount), description: String(r.description || '').slice(0, 200), notes: null, tags: [], occurred_on: r.date, transfer_id: null, transfer_direction: null, created_at: new Date().toISOString(), import_batch_id: a.p_batch_id, import_fingerprint: r.fingerprint || null })
            state.importRows.push({ id: state.importRows.length + 1, batch_id: a.p_batch_id, row_number: r.row, status: 'imported', reason: null, occurred_on: r.date, amount: r.type === 'expense' ? -Number(r.amount) : Number(r.amount), description: r.description || '', transaction_id: id })
          }
          for (const r of skipped) state.importRows.push({ id: state.importRows.length + 1, batch_id: a.p_batch_id, row_number: r.row, status: r.status, reason: r.reason || null, occurred_on: r.date || null, amount: r.amount == null ? null : Number(r.amount), description: r.description || '', transaction_id: null })
          return json(200, { batch_id: a.p_batch_id, imported: rowsIn.length, duplicates: batch.duplicate_count, rejected: batch.rejected_count, already_done: false })
        }
        if (fn === 'revert_import') {
          const b = state.importBatches.find((x) => x.id === a.p_batch_id)
          if (!b) return err('P0002', 'import not found', 404)
          if (b.status === 'reverted') return json(200, 0)
          const gone = state.transactions.filter((t) => t.import_batch_id === b.id)
          state.transactions = state.transactions.filter((t) => t.import_batch_id !== b.id)
          for (const r of state.importRows) if (gone.some((t) => t.id === r.transaction_id)) r.transaction_id = null
          b.status = 'reverted'; b.reverted_at = new Date().toISOString()
          return json(200, gone.length)
        }
        {
          let handled = planningRpc(state, fn, a, err, json, res)
          if (handled === null) handled = wealthRpc(state, fn, a, err, json, res)
          if (handled !== null) return handled
        }
        return err('42883', 'unknown function ' + fn, 404)
      }

      const tables = { accounts: state.accounts, categories: state.categories, transactions: state.transactions, transfers: state.transfers, import_batches: state.importBatches, import_rows: state.importRows, recurring_rules: state.recurringRules, scheduled_transactions: state.scheduled, budgets: state.budgets, savings_goals: state.goals, goal_contributions: state.contributions, savings_goal_progress: goalsView(state), account_balances: balances(state), debts: state.debts, debt_payments: state.debtPayments, instruments: state.instruments, investment_trades: state.trades, investment_prices: state.prices, fx_rates: state.fxRates, profiles: [state.profile], user_preferences: [state.preferences], dashboard_preferences: [state.dashboardPrefs] }
      const rows = tables[name]
      if (!rows) return json(404, { message: 'unknown table ' + name })
      if ((state.failTables || []).includes(name)) return err('PGRST205', `Could not find the table public.${name}`, 404)

      const reserved = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict', 'user_id']) // el mock es de un solo usuario
      const matches = (row) => {
        for (const [k, v] of url.searchParams) {
          if (reserved.has(k)) continue
          const dot = v.indexOf('.')
          const op = v.slice(0, dot), val = v.slice(dot + 1)
          const cur = row[k]
          if (op === 'eq' && String(cur) !== val) return false
          if (op === 'neq' && String(cur) === val) return false
          if (op === 'in' && !val.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(cur))) return false
          if (op === 'gt' && !(cur > val)) return false
          if (op === 'lt' && !(cur < val)) return false
          if (op === 'gte' && !(cur >= val)) return false
          if (op === 'lte' && !(cur <= val)) return false
          if (op === 'not' && val === 'is.null' && (cur === null || cur === undefined)) return false
          if (op === 'is' && !(val === 'null' ? cur === null || cur === undefined : String(cur) === val)) return false
        }
        return true
      }

      if (req.method === 'GET') {
        let out = rows.filter(matches)
        const order = url.searchParams.get('order')
        if (order) {
          const keys = order.split(',').map((o) => { const [c, d] = o.split('.'); return [c, d === 'desc' ? -1 : 1] })
          out = [...out].sort((x, y) => { for (const [c, d] of keys) { const xv = x[c] ?? '', yv = y[c] ?? ''; if (xv < yv) return -d; if (xv > yv) return d } return 0 })
        }
        const offset = Number(url.searchParams.get('offset') || 0)
        const limit = url.searchParams.get('limit')
        out = out.slice(offset, limit ? offset + Number(limit) : undefined)
        return reply(out)
      }

      if (req.method === 'POST') {
        const inserts = [].concat(JSON.parse(raw || '[]'))
        const created = []
        const ignore = prefer.includes('ignore-duplicates')
        for (const r of inserts) {
          if (name === 'transactions') {
            state.received.push(r)
            if (state.transactions.some((t) => t.id === r.id)) {
              if (!ignore) return err('23505', 'duplicate key', 409)
              continue
            }
            const row = { notes: null, tags: [], transfer_id: null, transfer_direction: null, ...r, amount: Number(r.amount), created_at: new Date().toISOString() }
            const cat = row.category_id && state.categories.find((c) => c.id === row.category_id)
            if (cat && cat.kind !== row.type) return err('23514', 'category kind does not match transaction type', 400)
            state.transactions.push(row); created.push(row)
          } else if (name === 'accounts') {
            const row = { id: uuid(), is_archived: false, include_in_net_worth: true, sort_order: 0, created_at: new Date().toISOString(), ...r, initial_balance: Number(r.initial_balance) }
            state.accounts.push(row); created.push(row)
          } else if (name === 'categories') {
            if (state.categories.some((c) => c.kind === r.kind && (c.parent_id ?? null) === (r.parent_id ?? null) && c.name.toLowerCase() === String(r.name).toLowerCase())) return err('23505', 'duplicate key', 409)
            const row = { id: uuid(), parent_id: null, is_archived: false, sort_order: 0, ...r }
            state.categories.push(row); created.push(row)
          } else if (name === 'scheduled_transactions') {
            const cat = r.category_id && state.categories.find((c) => c.id === r.category_id)
            if (cat && cat.kind !== r.type) return err('23514', 'category kind does not match transaction type', 400)
            const row = { id: uuid(), rule_id: null, to_account_id: null, category_id: null, notes: null, status: 'planned', is_override: false, completed_on: null, transaction_id: null, transfer_id: null, created_at: new Date().toISOString(), ...r, amount: Number(r.amount) }
            state.scheduled.push(row); created.push(row)
          } else if (name === 'budgets') {
            if (state.budgets.some((b) => b.category_id === r.category_id)) return err('23505', 'duplicate key value violates unique constraint', 409)
            const row = { id: uuid(), is_active: true, alert_thresholds: [50, 80, 100], created_at: new Date().toISOString(), ...r, amount: Number(r.amount) }
            state.budgets.push(row); created.push(row)
          } else if (name === 'savings_goals') {
            const row = { id: uuid(), account_id: null, deadline: null, is_archived: false, icon: 'piggy-bank', color: '#238B70', created_at: new Date().toISOString(), ...r, target_amount: Number(r.target_amount) }
            state.goals.push(row); created.push(row)
          } else if (name === 'goal_contributions') {
            if (!state.goals.some((g) => g.id === r.goal_id)) return err('23503', 'foreign key violation', 409)
            if (!(Number(r.amount) !== 0)) return err('23514', 'check violation')
            const row = { id: uuid(), note: null, created_at: new Date().toISOString(), ...r, amount: Number(r.amount) }
            state.contributions.push(row); created.push(row)
          } else if (name === 'instruments') {
            if (state.failTables?.includes('instruments')) return err('42P01', 'relation "instruments" does not exist', 404)
            if (state.instruments.some((x) => x.kind === r.kind && x.symbol.toUpperCase() === String(r.symbol).toUpperCase())) return err('23505', 'duplicate key value violates unique constraint', 409)
            if ((r.provider === 'manual') !== (r.external_id == null) || (r.provider === 'coingecko' && (r.kind !== 'crypto' || r.currency !== 'EUR')) || (r.provider === 'twelvedata' && r.kind !== 'stock')) return err('23514', 'check violation')
            const row = { id: uuid(), isin: null, external_id: null, is_archived: false, created_at: new Date().toISOString(), ...r }
            state.instruments.push(row); created.push(row)
          } else if (name === 'investment_prices') {
            if (!state.instruments.some((x) => x.id === r.instrument_id)) return err('23503', 'foreign key violation', 409)
            if (!(Number(r.price) > 0)) return err('23514', 'check violation')
            if (state.prices.some((x) => x.instrument_id === r.instrument_id && x.source === r.source && x.as_of === r.as_of)) {
              if (!ignore) return err('23505', 'duplicate key value violates unique constraint', 409)
              continue
            }
            const row = { id: uuid(), ...r, price: Number(r.price) }
            state.prices.push(row); created.push(row)
          } else if (name === 'fx_rates') {
            if (state.fxRates.some((x) => x.currency === r.currency && x.source === r.source && x.as_of === r.as_of)) {
              if (!ignore) return err('23505', 'duplicate key value violates unique constraint', 409)
              continue
            }
            const row = { id: uuid(), ...r, rate: Number(r.rate) }
            state.fxRates.push(row); created.push(row)
          } else return json(404, { message: 'cannot insert into ' + name })
        }
        if (wantsRows) return reply(created, 201)
        res.writeHead(201); return res.end()
      }

      if (req.method === 'PATCH') {
        const data = JSON.parse(raw || '{}')
        const targets = rows.filter(matches)
        if (name === 'transactions' && 'category_id' in data) {
          // reproduce el trigger de coherencia categoría ↔ tipo
          for (const t of targets) {
            const cat = data.category_id && state.categories.find((c) => c.id === data.category_id)
            if (cat && cat.kind !== (data.type ?? t.type)) return err('23514', 'category kind does not match transaction type', 400)
          }
        }
        if (name === 'scheduled_transactions') {
          for (const t of targets) {
            const next = { ...data }
            if ('amount' in next) next.amount = Number(next.amount)
            const changed = t.rule_id && t.status === 'planned' && (next.status ?? 'planned') === 'planned' && ['amount', 'description', 'scheduled_on', 'category_id', 'account_id', 'to_account_id', 'notes'].some((k) => k in next && next[k] !== t[k])
            Object.assign(t, next); if (changed) t.is_override = true
          }
          if (wantsRows) return reply(targets)
          res.writeHead(204); return res.end()
        }
        if (name === 'budgets' || name === 'savings_goals') {
          for (const t of targets) Object.assign(t, data, 'amount' in data ? { amount: Number(data.amount) } : {}, 'target_amount' in data ? { target_amount: Number(data.target_amount) } : {})
          if (wantsRows) return reply(targets)
          res.writeHead(204); return res.end()
        }
        for (const t of targets) Object.assign(t, name === 'transactions' && 'amount' in data ? { ...data, amount: Number(data.amount) } : name === 'accounts' && 'initial_balance' in data ? { ...data, initial_balance: Number(data.initial_balance) } : data)
        if (wantsRows) return reply(targets)
        res.writeHead(204); return res.end()
      }

      if (req.method === 'DELETE') {
        const targets = rows.filter(matches)
        if (name === 'accounts' && targets.some((a) => state.transactions.some((t) => t.account_id === a.id))) return err('23503', 'foreign key violation', 409)
        for (const t of targets) {
          const i = rows.indexOf(t); if (i >= 0) rows.splice(i, 1)
          if (name === 'transfers') state.transactions = state.transactions.filter((x) => x.transfer_id !== t.id)
          if (name === 'instruments') { state.trades = state.trades.filter((x) => x.instrument_id !== t.id); state.prices = state.prices.filter((x) => x.instrument_id !== t.id) }
          if (name === 'savings_goals') state.contributions = state.contributions.filter((x) => x.goal_id !== t.id)
          if (name === 'categories') {
            for (const x of state.transactions) if (x.category_id === t.id) x.category_id = null
            for (const child of state.categories.filter((c) => c.parent_id === t.id)) { for (const x of state.transactions) if (x.category_id === child.id) x.category_id = null }
            state.categories = state.categories.filter((c) => c.parent_id !== t.id)
          }
        }
        if (name === 'transfers' || name === 'categories') { tables.transactions = state.transactions }
        if (wantsRows) return reply(targets)
        res.writeHead(204); return res.end()
      }
    }
    json(404, { message: 'not found: ' + p })
  })

  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () =>
      resolve({
        state,
        accessToken: ACCESS_TOKEN,
        userId: USER_ID,
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  )
}

module.exports = { startMock }
