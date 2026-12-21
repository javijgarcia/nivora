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
    dashboardPrefs: { layout: [
      { id: 'net_worth', visible: true }, { id: 'accounts', visible: true }, { id: 'monthly_summary', visible: true },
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
    return { account_id: a.id, currency: a.currency, balance: Math.round((a.initial_balance + sum) * 100) / 100 }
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
      const bal = acc.initial_balance + state.transactions
        .filter((t) => t.account_id === acc.id && t.status === 'posted' && t.occurred_on >= acc.initial_balance_date && (!upto || t.occurred_on <= upto))
        .reduce((s, t) => s + signed(t), 0)
      count++; assets += Math.max(bal, 0); liabilities += Math.max(-bal, 0)
    }
    out.push({ month_start: m, is_current: n === 0, accounts: count, assets: round2(assets), liabilities: round2(liabilities) })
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
        return err('42883', 'unknown function ' + fn, 404)
      }

      const tables = { accounts: state.accounts, categories: state.categories, transactions: state.transactions, transfers: state.transfers, import_batches: state.importBatches, import_rows: state.importRows, profiles: [state.profile], user_preferences: [state.preferences], dashboard_preferences: [state.dashboardPrefs] }
      if (name === 'account_balances') return reply(balances(state))
      const rows = tables[name]
      if (!rows) return json(404, { message: 'unknown table ' + name })

      const reserved = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict', 'user_id']) // el mock es de un solo usuario
      const matches = (row) => {
        for (const [k, v] of url.searchParams) {
          if (reserved.has(k)) continue
          const dot = v.indexOf('.')
          const op = v.slice(0, dot), val = v.slice(dot + 1)
          const cur = row[k]
          if (op === 'eq' && String(cur) !== val) return false
          if (op === 'neq' && String(cur) === val) return false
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
