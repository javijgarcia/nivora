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
      { id: uuid(), account_id: bbva, category_id: categories[4].id, type: 'income', status: 'posted', amount: 1500, description: 'Nómina noviembre', notes: null, occurred_on: '2026-12-01', transfer_id: null, transfer_direction: null, created_at: '2026-12-01T08:00:00Z' },
      { id: uuid(), account_id: bbva, category_id: categories[0].id, type: 'expense', status: 'posted', amount: 45.3, description: 'Mercadona', notes: null, occurred_on: '2026-12-09', transfer_id: null, transfer_direction: null, created_at: '2026-12-09T18:00:00Z' },
      { id: uuid(), account_id: cash, category_id: categories[3].id, type: 'expense', status: 'posted', amount: 12.8, description: 'Menú del día', notes: null, occurred_on: '2026-12-10', transfer_id: null, transfer_direction: null, created_at: '2026-12-10T13:30:00Z' },
    ],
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
      const table = p.slice('/rest/v1/'.length)
      const wantsObject = (req.headers.accept || '').includes('pgrst.object')
      const reply = (rows) => (wantsObject ? (rows[0] ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'no rows' })) : json(200, rows))

      if (req.method === 'GET') {
        if (table === 'accounts') return reply(state.accounts)
        if (table === 'categories') return reply(state.categories)
        if (table === 'account_balances') return reply(balances(state))
        if (table === 'profiles') return reply([state.profile])
        if (table === 'user_preferences') return reply([state.preferences])
        if (table === 'transactions') {
          const limit = Number(url.searchParams.get('limit') || 1000)
          const rows = [...state.transactions].sort((a, b) => (b.occurred_on + b.created_at).localeCompare(a.occurred_on + a.created_at))
          return reply(rows.slice(0, limit))
        }
        return json(404, { message: 'unknown table ' + table })
      }

      if (req.method === 'POST') {
        const rows = [].concat(JSON.parse(raw || '[]'))
        if (table === 'transactions') {
          const ignore = (req.headers.prefer || '').includes('ignore-duplicates')
          for (const r of rows) {
            state.received.push(r)
            if (state.transactions.some((t) => t.id === r.id)) {
              if (!ignore) return json(409, { code: '23505', message: 'duplicate key' })
              continue
            }
            state.transactions.push({ notes: null, transfer_id: null, transfer_direction: null, ...r, amount: Number(r.amount), created_at: new Date().toISOString() })
          }
          res.writeHead(201); return res.end()
        }
        if (table === 'accounts') {
          for (const r of rows) state.accounts.push({ id: uuid(), is_archived: false, include_in_net_worth: true, sort_order: 0, created_at: new Date().toISOString(), ...r, initial_balance: Number(r.initial_balance) })
          res.writeHead(201); return res.end()
        }
      }

      if (req.method === 'PATCH') {
        const data = JSON.parse(raw || '{}')
        if (table === 'user_preferences') Object.assign(state.preferences, data)
        if (table === 'profiles') Object.assign(state.profile, data)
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
