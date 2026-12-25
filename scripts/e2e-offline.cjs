/*
 * E2E: app real (next start) + Supabase simulado + Chromium (emulando iPhone).
 * Verifica: protección de rutas, sesión, lectura, registro online, REGISTRO SIN CONEXIÓN,
 * sincronización al volver la red, service worker (qué cachea y qué no) y cabeceras de seguridad.
 * Uso: npm run build && npm run test:e2e
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { chromium, devices } = require('playwright')
const http = require('node:http')
const { startMock } = require('./mock-supabase.cjs')

/** Proveedores de cotización simulados (la app los usa vía *_BASE_URL). Registra las peticiones recibidas. */
const QUOTES_PORT = 54399
const quotes = { btc: 90000, aapl: 250, usdPerEur: 1.25, fail: false, requests: [] }
function startQuotesServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    quotes.requests.push({ path: url.pathname, search: url.search, authorization: req.headers.authorization || null, apikey: req.headers['x-cg-demo-api-key'] || null })
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (quotes.fail) return send(500, { error: 'boom' })
    const now = Math.floor(Date.now() / 1000)
    if (url.pathname === '/cg/simple/price') return send(200, { bitcoin: { eur: quotes.btc, last_updated_at: now } })
    if (url.pathname === '/td/quote') return send(200, { symbol: 'AAPL', exchange: 'NASDAQ', currency: 'USD', close: String(quotes.aapl), timestamp: now })
    if (url.pathname === '/fx/v2/rates') return send(200, [{ date: new Date().toISOString().slice(0, 10), base: 'EUR', quote: 'USD', rate: quotes.usdPerEur }])
    send(404, {})
  })
  return new Promise((resolve) => server.listen(QUOTES_PORT, '127.0.0.1', () => resolve(server)))
}

const APP_PORT = 3100
const APP = `http://localhost:${APP_PORT}`
const SHOTS = process.env.SHOTS_DIR || path.join(process.cwd(), 'test-results')
fs.mkdirSync(SHOTS, { recursive: true })

let passed = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failures.push(name); console.log(`  ✗ ${name} ${detail}`) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(fn, { timeout = 15000, every = 150 } = {}) {
  const end = Date.now() + timeout
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch {} ; await sleep(every) }
  return false
}

function sessionCookie(mock) {
  const session = {
    access_token: mock.accessToken, refresh_token: 'mock-refresh', token_type: 'bearer',
    expires_in: 315360000, expires_at: Math.floor(Date.now() / 1000) + 315360000,
    user: { id: mock.userId, aud: 'authenticated', role: 'authenticated', email: mock.state.user.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  }
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  // supabase-js usa el primer tramo del host como "ref" → 127.0.0.1 → "127"
  return { name: 'sb-127-auth-token', value, domain: 'localhost', path: '/', httpOnly: false, secure: false, sameSite: 'Lax' }
}

async function rpcPost(fn, args) {
  return (await fetch(`http://127.0.0.1:54321/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })).json()
}

async function outboxRows(page) {
  return page.evaluate(
    () => new Promise((resolve, reject) => {
      const open = indexedDB.open('nivora')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        if (!db.objectStoreNames.contains('outbox')) { db.close(); return resolve([]) }
        const req = db.transaction('outbox').objectStore('outbox').getAll()
        req.onsuccess = () => { db.close(); resolve(req.result) }
        req.onerror = () => reject(req.error)
      }
    }),
  )
}

async function main() {
  const mock = await startMock(54321)
  const quotesServer = await startQuotesServer()
  const server = spawn('npx', ['next', 'start', '-p', String(APP_PORT)], {
    env: { ...process.env, NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'mock-key', NEXT_PUBLIC_SITE_URL: APP, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', NEXT_TELEMETRY_DISABLED: '1', TWELVEDATA_API_KEY: 'td-secret-test-key', TWELVEDATA_BASE_URL: `http://127.0.0.1:${QUOTES_PORT}/td`, COINGECKO_BASE_URL: `http://127.0.0.1:${QUOTES_PORT}/cg`, FX_BASE_URL: `http://127.0.0.1:${QUOTES_PORT}/fx` },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true, // grupo propio: así se puede matar `next` y no solo `npx`
  })
  let serverLog = ''
  server.stdout.on('data', (d) => (serverLog += d))
  server.stderr.on('data', (d) => (serverLog += d))
  const ready = await waitFor(async () => (await fetch(APP + '/offline')).ok, { timeout: 60000, every: 500 })
  if (!ready) { console.error('La app no arrancó:\n' + serverLog); process.exit(1) }

  const browser = await chromium.launch()
  const iphone = devices['iPhone 13']
  const context = await browser.newContext({ ...iphone, reducedMotion: 'reduce', locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'allow', colorScheme: 'light' })
  const page = await context.newPage()
  const consoleErrors = []
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) consoleErrors.push(m.text()) })

  try {
    console.log('\n[1] Rutas protegidas y pantallas públicas')
    let res = await page.goto(APP + '/')
    check('sin sesión, "/" redirige a /login', page.url().includes('/login'), page.url())
    await page.goto(APP + '/activity')
    check('sin sesión, "/activity" redirige a /login?next=', page.url().includes('/login') && page.url().includes('next='), page.url())
    await page.goto(APP + '/login')
    check('login muestra formulario', await page.getByLabel('Email', { exact: true }).isVisible() && await page.getByLabel('Contraseña', { exact: true }).isVisible())
    await page.screenshot({ path: path.join(SHOTS, '01-login-light.png') })
    await page.goto(APP + '/register')
    check('registro accesible', await page.getByRole('heading', { name: 'Crea tu cuenta' }).isVisible())
    await page.goto(APP + '/forgot-password')
    check('recuperación accesible', await page.getByRole('heading', { name: 'Recuperar contraseña' }).isVisible())
    const manifestRes = await page.goto(APP + '/manifest.webmanifest')
    const manifest = await manifestRes.json()
    check('manifest PWA válido (standalone, iconos 192/512/maskable)', manifest.display === 'standalone' && manifest.icons.some((i) => i.sizes === '512x512') && manifest.icons.some((i) => i.purpose === 'maskable') && manifest.start_url === '/')
    for (const icon of manifest.icons) {
      const r = await fetch(APP + icon.src)
      check(`icono ${icon.src} accesible`, r.ok && r.headers.get('content-type') === 'image/png')
    }
    const swRes = await fetch(APP + '/sw.js')
    check('sw.js se sirve sin caché', (swRes.headers.get('cache-control') || '').includes('no-store'))
    const home = await fetch(APP + '/login')
    check('cabeceras de seguridad (X-Frame-Options, nosniff, HSTS)', home.headers.get('x-frame-options') === 'DENY' && home.headers.get('x-content-type-options') === 'nosniff' && !!home.headers.get('strict-transport-security'))
    check('sin cabecera X-Powered-By', !home.headers.get('x-powered-by'))

    console.log('\n[2] Sesión, lectura y privacidad')
    await context.addCookies([sessionCookie(mock)])
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    check('con sesión, "/" muestra el inicio', await page.locator('#nw-title').isVisible(), page.url())
    check('saludo personalizado con el nombre', await page.getByRole('heading', { level: 1 }).innerText().then((t) => /Javi/.test(t)))
    // BBVA: 1000.50 + 1500 - 45.30 = 2455.20 · Efectivo: 50 - 12.80 = 37.20 → total 2492.40
    const homeText = await page.locator('main').innerText()
    check('saldo de BBVA conciliado (2455,20 €)', /2455,20/.test(homeText), homeText.slice(0, 300))
    check('saldo de Efectivo conciliado (37,20 €)', /37,20/.test(homeText))
    check('saldo total = suma de cuentas (2492,40 €)', /2492,40/.test(homeText))
    check('últimos movimientos visibles', /Mercadona/.test(homeText) && /Menú del día/.test(homeText))
    await page.screenshot({ path: path.join(SHOTS, '02-home-light.png') })

    await page.getByRole('button', { name: 'Ocultar saldos' }).click()
    const hiddenText = await page.locator('main').innerText()
    check('ocultar saldos enmascara todos los importes', !/2455,20|2492,40|45,30/.test(hiddenText) && /••••••/.test(hiddenText))
    await page.screenshot({ path: path.join(SHOTS, '03-home-hidden.png') })
    await waitFor(() => mock.state.preferences.hide_balances === true)
    check('la preferencia de ocultar se guarda en el servidor', mock.state.preferences.hide_balances === true)
    await page.getByRole('button', { name: 'Mostrar saldos' }).click()

    console.log('\n[3] Registro rápido ONLINE')
    await page.goto(APP + '/add')
    await page.waitForLoadState('networkidle')
    await page.locator('#amount').fill('12,50')
    await page.getByRole('button', { name: /Restaurantes/ }).click()
    await page.locator('#description').fill('Café con Marta')
    await page.getByRole('button', { name: 'Guardar gasto' }).click()
    await waitFor(() => mock.state.transactions.some((t) => t.description === 'Café con Marta'))
    const online = mock.state.transactions.find((t) => t.description === 'Café con Marta')
    check('el movimiento llega al servidor', !!online)
    check('importe exacto como texto decimal ("12.50")', mock.state.received.some((r) => r.amount === '12.50'))
    check('tipo/fecha/cuenta correctos', online && online.type === 'expense' && /^\d{4}-\d{2}-\d{2}$/.test(online.occurred_on) && online.account_id === mock.state.accounts[0].id)
    check('el cliente NO envía user_id (lo fija la BD)', !('user_id' in mock.state.received.find((r) => r.amount === '12.50')))
    await sleep(500)
    check('outbox vacío tras sincronizar', (await outboxRows(page)).length === 0)
    check('el formulario se limpia y avisa', (await page.locator('#amount').inputValue()) === '' && (await page.getByText('Movimiento guardado').isVisible()))
    await page.screenshot({ path: path.join(SHOTS, '04-add-saved.png') })
    await page.getByRole('button', { name: 'Guardar gasto' }).click()
    check('importe vacío → error y no se envía', await page.getByText(/importe válido/).isVisible())

    console.log('\n[4] Service worker')
    const swReady = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active })
    check('service worker activo', swReady)
    const swCaches = await page.evaluate(async () => {
      const out = []
      for (const k of await caches.keys()) { const c = await caches.open(k); out.push(...(await c.keys()).map((r) => new URL(r.url).pathname)) }
      return out
    })
    check('precacheó /offline', swCaches.includes('/offline'))
    check('precacheó JS/CSS estáticos', swCaches.filter((p) => p.startsWith('/_next/static/')).length >= 3, JSON.stringify(swCaches))
    const sensitive = swCaches.filter((p) => !p.startsWith('/_next/static/') && !p.startsWith('/icons/') && p !== '/offline' && p !== '/manifest.webmanifest')
    check('NO cachea HTML privado, RSC ni API (solo estáticos + /offline)', sensitive.length === 0, JSON.stringify(sensitive))

    console.log('\n[5] REGISTRO SIN CONEXIÓN (lo importante)')
    await page.goto(APP + '/add') // visita online para que la copia local de cuentas/categorías esté al día
    await page.waitForLoadState('networkidle')
    await sleep(500)
    const before = mock.state.received.length
    await context.setOffline(true)
    // el banner reacciona al evento offline
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    check('banner "Sin conexión" visible dentro de la app', await waitFor(() => page.getByText(/Sin conexión\./).first().isVisible()))
    await page.locator('#amount').fill('7')
    await page.getByRole('button', { name: /Transporte/ }).click()
    await page.locator('#description').fill('Metro (sin red)')
    await page.getByRole('button', { name: 'Guardar gasto' }).click()
    check('aviso "Guardado en el dispositivo"', await waitFor(() => page.getByText(/Guardado en el dispositivo/).isVisible()))
    let rows = await outboxRows(page)
    check('queda 1 movimiento pendiente en el dispositivo', rows.length === 1 && rows[0].status === 'pending' && rows[0].payload.description === 'Metro (sin red)')
    check('aparece en "Pendientes de sincronizar"', await page.getByText('Pendientes de sincronizar (1)').isVisible())
    await page.screenshot({ path: path.join(SHOTS, '05-add-offline-pending.png') })

    // 2º movimiento, cerrando y reabriendo la página SIN red (como abrir la PWA en el metro)
    await page.goto(APP + '/')
    check('abrir la app sin red muestra la pantalla offline (no el error del navegador)', await page.getByRole('heading', { name: 'Sin conexión' }).isVisible())
    check('la pantalla offline conserva el pendiente', await waitFor(() => page.getByText('Pendientes de sincronizar (1)').isVisible()))
    check('ofrece registrar con las cuentas guardadas', await page.locator('#account').isVisible() && (await page.locator('#account option').count()) >= 2)
    await page.locator('#amount').fill('3,20')
    await page.getByRole('radio', { name: 'Ingreso' }).click()
    await page.getByRole('button', { name: /Otros ingresos/ }).click()
    await page.locator('#description').fill('Bizum (sin red)')
    await page.getByRole('button', { name: 'Guardar ingreso' }).click()
    await waitFor(async () => (await outboxRows(page)).length === 2)
    rows = await outboxRows(page)
    check('2 movimientos pendientes (gasto + ingreso)', rows.length === 2 && rows.some((r) => r.payload.type === 'income' && r.payload.amountCents === 320))
    await page.screenshot({ path: path.join(SHOTS, '06-offline-screen.png') })
    check('NADA llegó al servidor mientras no había red', mock.state.received.length === before)

    // Recargar sin red: los datos siguen ahí (persisten en IndexedDB)
    await page.reload()
    check('tras recargar sin red siguen los 2 pendientes', await waitFor(() => page.getByText('Pendientes de sincronizar (2)').isVisible()))

    console.log('\n[6] Vuelve la conexión → sincronización')
    await context.setOffline(false)
    const backInApp = await waitFor(() => page.locator('#nw-title').isVisible(), { timeout: 20000 })
    check('al volver la red, la pantalla offline entra sola a la app', !!backInApp, page.url())
    const synced = await waitFor(() => mock.state.transactions.some((t) => t.description === 'Metro (sin red)') && mock.state.transactions.some((t) => t.description === 'Bizum (sin red)'), { timeout: 20000 })
    check('ambos movimientos llegan al servidor al abrir la app con red', !!synced)
    const metro = mock.state.transactions.find((t) => t.description === 'Metro (sin red)')
    const bizum = mock.state.transactions.find((t) => t.description === 'Bizum (sin red)')
    check('importes exactos tras la sincronización', metro && metro.amount === 7 && bizum && bizum.amount === 3.2 && bizum.type === 'income')
    check('sin duplicados en el servidor', mock.state.transactions.filter((t) => t.description === 'Metro (sin red)').length === 1)
    await waitFor(async () => (await outboxRows(page)).length === 0)
    check('outbox vacío después de sincronizar', (await outboxRows(page)).length === 0)
    await page.goto(APP + '/activity')
    await page.waitForLoadState('networkidle')
    const act = await page.locator('main').innerText()
    check('Actividad muestra los movimientos sincronizados', /Metro \(sin red\)/.test(act) && /Bizum \(sin red\)/.test(act) && !/Pendientes de sincronizar/.test(act))
    await page.screenshot({ path: path.join(SHOTS, '07-activity.png'), fullPage: true })
    // saldos: BBVA 2455.20 - 12.50 (café, cuenta 1) - 7 (metro) = 2435.70 ; ingreso 3.20 en cuenta 1 → 2438.90
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    const afterHome = await page.locator('main').innerText()
    check('el saldo refleja los movimientos sincronizados (2438,90 €)', /2438,90/.test(afterHome), afterHome.slice(0, 400))

    console.log('\n[7] Cuentas y ajustes')
    await page.goto(APP + '/accounts/new')
    await page.getByLabel('Nombre', { exact: true }).fill('Tarjeta Visa')
    await page.getByLabel('Tipo', { exact: true }).selectOption('card')
    await page.getByLabel('Saldo inicial', { exact: true }).fill('-120,50')
    await page.getByRole('button', { name: 'Crear cuenta' }).click()
    await page.waitForURL('**/accounts')
    await page.waitForLoadState('networkidle')
    const created = mock.state.accounts.find((a) => a.name === 'Tarjeta Visa')
    check('crear cuenta guarda saldo inicial negativo exacto ("-120.50")', created && created.initial_balance === -120.5 && created.type === 'card' && created.currency === 'EUR')
    check('la cuenta aparece en el listado', await page.getByText('Tarjeta Visa').isVisible())
    await page.goto(APP + '/accounts/new')
    await page.getByLabel('Nombre', { exact: true }).fill('   ')
    await page.getByRole('button', { name: 'Crear cuenta' }).click()
    check('validación de servidor: nombre vacío rechazado', await waitFor(() => page.getByText('Ponle un nombre').isVisible()), (await page.locator('main').innerText()).slice(0, 200))
    await page.goto(APP + '/settings')
    await page.waitForLoadState('networkidle')
    check('ajustes muestran perfil, apariencia, privacidad, offline y sesión', (await Promise.all(['Perfil', 'Apariencia', 'Privacidad', 'Datos sin conexión', 'Sesión'].map((t) => page.getByRole('heading', { name: t }).isVisible()))).every(Boolean))
    await page.getByRole('radio', { name: 'Oscuro' }).click()
    await waitFor(() => mock.state.preferences.theme === 'dark')
    const darkClass = await page.evaluate(() => document.documentElement.className)
    check('cambiar a tema oscuro aplica la clase y se guarda', darkClass.includes('dark') && mock.state.preferences.theme === 'dark', JSON.stringify({ darkClass, theme: mock.state.preferences.theme, log: mock.state.log.filter((l) => l.includes('user_preferences')).slice(-4) }))
    await page.screenshot({ path: path.join(SHOTS, '08-settings-dark.png'), fullPage: true })
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: path.join(SHOTS, '09-home-dark.png') })
    await page.goto(APP + '/calendar')
    check('calendario real (Fase 5): cuadrícula mensual y previsión, sin datos inventados', (await page.getByTestId('month-grid').count()) === 1 && (await page.getByText('Disponible en la Fase 5').count()) === 0)

    console.log('\n[8] Fase 2 · historial, búsqueda y filtros')
    const bbva = mock.state.accounts[0]
    const cash = mock.state.accounts[1]
    const todayMadrid = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' })
    const mainText = () => page.locator('main').innerText()
    await page.goto(APP + '/activity')
    await page.waitForLoadState('networkidle')
    let txt = await mainText()
    // ingresos: 1500 + 3,20 · gastos: 45,30 + 12,80 + 12,50 + 7
    check('resumen del historial: ingresos 1503,20 y gastos 77,60', /1503,20/.test(txt) && /77,60/.test(txt), txt.slice(0, 500))
    await page.goto(APP + '/activity?q=MERCADONA')
    txt = await mainText()
    check('búsqueda sin distinguir mayúsculas', /Mercadona/.test(txt) && !/Menú del día/.test(txt))
    await page.goto(APP + '/activity?q=compra')
    txt = await mainText()
    check('la búsqueda encuentra por etiqueta/notas', /Mercadona/.test(txt))
    await page.goto(APP + `/activity?account=${cash.id}`)
    txt = await mainText()
    check('filtro por cuenta', /Menú del día/.test(txt) && !/Mercadona/.test(txt))
    await page.goto(APP + '/activity?q=zzzz-no-existe')
    check('sin resultados → mensaje claro', await page.getByText('Sin resultados').isVisible())
    await page.goto(APP + "/activity?type=drop%20table&account=x'--&page=-1&from=ayer")
    check('parámetros maliciosos o inválidos se ignoran (sin error 500)', (await mainText()).includes('Mercadona'))

    await page.goto(APP + '/activity')
    await page.getByText(/^Filtros/).click()
    await page.getByLabel('Tipo', { exact: true }).selectOption('income')
    await page.getByRole('button', { name: 'Aplicar filtros' }).click()
    await page.waitForURL(/type=income/)
    txt = await mainText()
    check('formulario de filtros: solo ingresos', /Nómina noviembre/.test(txt) && !/Mercadona/.test(txt), txt.slice(0, 300))
    await page.getByRole('link', { name: 'Este mes' }).click()
    await page.waitForURL(/from=/)
    check('chip «Este mes» añade el rango a la URL', /to=/.test(page.url()))
    await page.screenshot({ path: path.join(SHOTS, '10-activity-filters.png'), fullPage: true })

    // Paginación: 45 movimientos extra → 51 en total → 2 páginas de 40
    for (let i = 0; i < 45; i++) mock.state.transactions.push({ id: crypto.randomUUID(), account_id: bbva.id, category_id: null, type: 'expense', status: 'posted', amount: 1, description: `Bulk ${i}`, notes: null, tags: [], occurred_on: '2026-11-15', transfer_id: null, transfer_direction: null, created_at: `2026-11-15T10:${String(i).padStart(2, '0')}:00Z` })
    await page.goto(APP + '/activity')
    await page.waitForLoadState('networkidle')
    txt = await mainText()
    check('paginación: «Página 1 de 2» y 40 filas', /Página 1 de 2/.test(txt) && (await page.locator('main a[href^="/activity/"]').count()) === 40)
    check('los totales abarcan todo el conjunto (122,60), no solo la página', /122,60/.test(txt), txt.slice(0, 300))
    await page.getByRole('link', { name: /Siguiente/ }).click()
    await page.waitForURL(/page=2/)
    txt = await mainText()
    check('página 2: 11 filas y mismos totales', /Página 2 de 2/.test(txt) && (await page.locator('main a[href^="/activity/"]').count()) === 11 && /122,60/.test(txt))
    mock.state.transactions = mock.state.transactions.filter((t) => !t.description.startsWith('Bulk'))

    console.log('\n[9] Fase 2 · detalle, edición, duplicar y borrar')
    await page.goto(APP + '/activity')
    await page.getByRole('link', { name: /Menú del día/ }).click()
    await page.waitForURL(/\/activity\/[0-9a-f-]{36}/)
    await page.locator('#amount').fill('15,40')
    await page.locator('#tags').fill('#Comida, trabajo')
    await page.locator('#notes').fill('Con cliente')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    const menu = () => mock.state.transactions.find((t) => t.description === 'Menú del día')
    await waitFor(() => menu().amount === 15.4)
    check('editar: importe exacto, etiquetas normalizadas y notas', menu().amount === 15.4 && JSON.stringify(menu().tags) === '["comida","trabajo"]' && menu().notes === 'Con cliente', JSON.stringify(menu()))
    check('editar: vuelve al historial', await waitFor(() => /\/activity$/.test(page.url())))
    await page.goto(APP + `/activity/${menu().id}`)
    await page.getByRole('button', { name: 'Marcar como pendiente' }).click()
    await waitFor(() => menu().status === 'pending')
    check('marcar como pendiente con un toque', menu().status === 'pending')
    await page.getByRole('button', { name: 'Marcar como realizado' }).click()
    await waitFor(() => menu().status === 'posted')
    check('marcar como realizado', menu().status === 'posted')

    await page.goto(APP + `/activity/${menu().id}`)
    await page.getByRole('button', { name: /Duplicar con fecha de hoy/ }).click()
    await waitFor(() => mock.state.transactions.filter((t) => t.description === 'Menú del día').length === 2)
    const copy = mock.state.transactions.filter((t) => t.description === 'Menú del día').find((t) => t.id !== menu().id)
    check('duplicar: copia con fecha de hoy y mismos datos', copy && copy.occurred_on === todayMadrid && copy.amount === 15.4 && JSON.stringify(copy.tags) === '["comida","trabajo"]', JSON.stringify(copy))
    check('duplicar: abre la copia para editarla', await waitFor(() => page.url().includes(`/activity/${copy.id}`) && page.url().includes('duplicated=1')), page.url())

    await page.getByRole('button', { name: 'Borrar movimiento' }).click()
    check('borrar pide confirmación (no borra a la primera)', mock.state.transactions.some((t) => t.id === copy.id) && (await page.getByText(/No se puede deshacer/).isVisible()))
    await page.getByRole('button', { name: 'Cancelar' }).click()
    check('cancelar no borra', mock.state.transactions.some((t) => t.id === copy.id))
    await page.getByRole('button', { name: 'Borrar movimiento' }).click()
    await page.getByRole('button', { name: 'Sí, borrar' }).click()
    await waitFor(() => !mock.state.transactions.some((t) => t.id === copy.id))
    check('borrar tras confirmar elimina solo esa copia', !mock.state.transactions.some((t) => t.id === copy.id) && !!menu())

    console.log('\n[10] Fase 2 · traspasos (online, sin conexión, edición y borrado)')
    await page.goto(APP + '/add')
    await page.waitForLoadState('networkidle')
    await page.getByRole('radio', { name: 'Traspaso' }).click()
    check('modo traspaso: oculta categorías y pide «Hacia»', (await page.getByLabel('Hacia').isVisible()) && !(await page.getByText('Categoría', { exact: true }).isVisible()))
    await page.locator('#amount').fill('100')
    await page.locator('#account').selectOption(bbva.id)
    await page.locator('#to-account').selectOption(cash.id)
    await page.locator('#description').fill('Ahorro mensual')
    await page.getByRole('button', { name: 'Guardar traspaso' }).click()
    await waitFor(() => mock.state.transfers.length === 1)
    const legs = (id) => mock.state.transactions.filter((t) => t.transfer_id === id)
    const tr1 = mock.state.transfers[0]
    check('traspaso online: cabecera + 2 patas (salida y entrada)', tr1 && legs(tr1.id).length === 2 && legs(tr1.id).some((l) => l.transfer_direction === 'out' && l.account_id === bbva.id) && legs(tr1.id).some((l) => l.transfer_direction === 'in' && l.account_id === cash.id))
    check('se envía con la RPC atómica y el importe como texto exacto', mock.state.rpcLog.some((c) => c.fn === 'create_transfer' && c.args.p_amount === '100.00'))
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    // BBVA 2438,90 + Efectivo 34,60 + Visa -120,50 = 2353,00: un traspaso no cambia el patrimonio
    check('el traspaso no cambia el patrimonio total (2353,00 €)', /2353,00/.test(await mainText()), (await mainText()).slice(0, 300))
    await page.goto(APP + '/activity')
    txt = await mainText()
    check('historial: el traspaso no cuenta como gasto (80,20) ni como ingreso (1503,20)', /80,20/.test(txt) && /1503,20/.test(txt), txt.slice(0, 400))

    // Sin conexión
    await page.goto(APP + '/add')
    await page.waitForLoadState('networkidle')
    await sleep(500)
    await context.setOffline(true)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await page.goto(APP + '/')
    check('sin red: pantalla offline con el registro disponible', await waitFor(() => page.getByRole('heading', { name: 'Sin conexión' }).isVisible()))
    await page.getByRole('radio', { name: 'Traspaso' }).click()
    await page.locator('#amount').fill('25')
    await page.locator('#account').selectOption(bbva.id)
    await page.locator('#to-account').selectOption(cash.id)
    await page.getByRole('button', { name: 'Guardar traspaso' }).click()
    await waitFor(async () => (await outboxRows(page)).length === 1)
    rows = await outboxRows(page)
    check('traspaso sin conexión: queda en el dispositivo como traspaso pendiente', rows.length === 1 && rows[0].kind === 'transfer' && rows[0].payload.amountCents === 2500, JSON.stringify(rows))
    check('se muestra en «Pendientes» con origen → destino', (await page.getByText('Pendientes de sincronizar (1)').isVisible()) && (await page.getByText(/→/).first().isVisible()))
    check('nada llegó al servidor sin red', mock.state.transfers.length === 1)
    await context.setOffline(false)
    await waitFor(() => page.locator('#nw-title').isVisible(), { timeout: 20000 })
    await waitFor(() => mock.state.transfers.length === 2, { timeout: 20000 })
    check('al volver la red el traspaso se sincroniza una sola vez (2 patas)', mock.state.transfers.length === 2 && mock.state.transactions.filter((t) => t.type === 'transfer').length === 4)
    await waitFor(async () => (await outboxRows(page)).length === 0)
    check('outbox vacío tras sincronizar el traspaso', (await outboxRows(page)).length === 0)

    // Editar y borrar
    await page.goto(APP + '/activity')
    await page.getByRole('link', { name: /Ahorro mensual/ }).first().click()
    await page.waitForURL(/\/activity\/[0-9a-f-]{36}/)
    await page.getByLabel('Hacia').waitFor({ timeout: 10000 })
    check('detalle de traspaso: formulario propio', await page.getByLabel('Hacia').isVisible() && await page.getByRole('heading', { name: 'Traspaso' }).isVisible())
    await page.locator('#amount').fill('150')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await waitFor(() => tr1.amount === 150)
    check('editar traspaso actualiza cabecera y las dos patas', tr1.amount === 150 && legs(tr1.id).every((l) => l.amount === 150), JSON.stringify(legs(tr1.id)))
    await page.goto(APP + '/activity')
    await page.getByRole('link', { name: /Ahorro mensual/ }).first().click()
    await page.getByRole('button', { name: 'Borrar traspaso' }).click()
    await page.getByRole('button', { name: 'Sí, borrar' }).click()
    await waitFor(() => !mock.state.transfers.some((t) => t.id === tr1.id))
    check('borrar traspaso elimina cabecera y ambas patas', !mock.state.transfers.some((t) => t.id === tr1.id) && legs(tr1.id).length === 0 && mock.state.transfers.length === 1)

    console.log('\n[11] Fase 2 · cuentas')
    await page.goto(APP + `/accounts/${cash.id}`)
    await page.waitForLoadState('networkidle')
    txt = await mainText()
    check('ficha de cuenta: saldo, ingresos y gastos del mes', /Ingresos este mes/.test(txt) && /Gastos este mes/.test(txt))
    await page.getByRole('link', { name: /Ver sus movimientos/ }).click()
    await page.waitForURL(/account=/)
    check('«Ver sus movimientos» filtra por esa cuenta', !(await mainText()).includes('Mercadona'))
    await page.goto(APP + `/accounts/${bbva.id}`)
    await page.waitForLoadState('networkidle')
    await page.locator('#name').first().fill('BBVA Principal')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await waitFor(() => bbva.name === 'BBVA Principal')
    check('editar cuenta: nombre actualizado y aviso', bbva.name === 'BBVA Principal' && (await waitFor(() => page.getByText('Cambios guardados').isVisible())))
    await page.goto(APP + `/accounts/${cash.id}`)
    check('cuenta con movimientos: no se ofrece borrar', (await page.getByRole('button', { name: 'Borrar cuenta' }).count()) === 0)
    await page.getByRole('button', { name: 'Archivar cuenta' }).click()
    await waitFor(() => cash.is_archived === true)
    await page.goto(APP + '/accounts')
    check('archivar: aparece en «Archivadas»', cash.is_archived === true && (await page.getByText('Archivadas (1)').isVisible()))
    await page.goto(APP + '/add')
    await page.waitForLoadState('networkidle')
    check('archivada: ya no se ofrece al registrar', !(await page.locator('#account option').allInnerTexts()).some((t) => /Efectivo/.test(t)))
    await page.goto(APP + `/accounts/${cash.id}`)
    await page.getByRole('button', { name: 'Restaurar cuenta' }).click()
    await waitFor(() => cash.is_archived === false)
    check('restaurar cuenta', cash.is_archived === false)
    await page.goto(APP + '/accounts/new')
    await page.getByLabel('Nombre', { exact: true }).fill('Cuenta vacía')
    await page.getByRole('button', { name: 'Crear cuenta' }).click()
    await page.waitForURL('**/accounts')
    const empty = () => mock.state.accounts.find((a) => a.name === 'Cuenta vacía')
    await page.goto(APP + `/accounts/${empty().id}`)
    await page.getByRole('button', { name: 'Borrar cuenta' }).click()
    await page.getByRole('button', { name: 'Sí, borrar' }).click()
    await waitFor(() => !empty())
    check('cuenta sin movimientos: se puede borrar (con confirmación)', !empty())

    console.log('\n[12] Fase 2 · categorías y subcategorías')
    await page.goto(APP + '/categories')
    await page.waitForLoadState('networkidle')
    txt = await mainText()
    check('listado de categorías con su subcategoría', /Alimentación/.test(txt) && /Supermercado/.test(txt))
    await page.getByRole('link', { name: /Nueva/ }).click()
    await page.locator('#name').fill('Gimnasio')
    await page.getByRole('button', { name: 'Icono dumbbell' }).click()
    await page.getByRole('button', { name: 'Color #A65B17' }).click()
    await page.getByRole('button', { name: 'Crear categoría' }).click()
    const gym = () => mock.state.categories.find((c) => c.name.startsWith('Gimnasio'))
    await waitFor(() => gym())
    check('crear categoría con icono y color propios', gym() && gym().icon === 'dumbbell' && gym().color === '#A65B17' && gym().kind === 'expense' && gym().parent_id === null, JSON.stringify(gym()))
    await page.waitForURL(/\/categories/)
    await page.getByRole('link', { name: /Nueva/ }).click()
    await page.locator('#name').fill('gimnasio')
    await page.getByRole('button', { name: 'Crear categoría' }).click()
    check('nombre duplicado en el mismo grupo → error claro', await waitFor(() => page.getByText(/Ya existe una categoría/).isVisible()))
    await page.goto(APP + '/categories')
    const ocio = mock.state.categories.find((c) => c.name === 'Ocio')
    check('la nueva categoría va al final de su grupo', gym().sort_order > ocio.sort_order)
    await page.locator('li', { has: page.getByRole('link', { name: 'Gimnasio' }) }).last().getByRole('button', { name: 'Subir categoría' }).click()
    await waitFor(() => gym().sort_order < ocio.sort_order)
    check('reordenar: «Subir» la coloca antes de Ocio', gym().sort_order < ocio.sort_order, JSON.stringify(mock.state.categories.map((c) => [c.name, c.sort_order])))
    await page.getByRole('link', { name: 'Gimnasio' }).click()
    await page.locator('#name').fill('Gimnasio y deporte')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await waitFor(() => gym() && gym().name === 'Gimnasio y deporte')
    check('editar categoría', gym().name === 'Gimnasio y deporte')

    // Borrar categoría con movimientos: NO se borran los movimientos
    mock.state.transactions.push({ id: crypto.randomUUID(), account_id: bbva.id, category_id: gym().id, type: 'expense', status: 'posted', amount: 10, description: 'Cuota gym', notes: null, tags: [], occurred_on: '2026-12-02', transfer_id: null, transfer_direction: null, created_at: '2026-12-02T10:00:00Z' })
    await page.goto(APP + `/categories/${gym().id}`)
    check('la ficha avisa de cuántos movimientos tiene', await page.getByText(/Ver sus movimientos \(1\)/).isVisible())
    await page.getByRole('button', { name: 'Borrar categoría' }).click()
    check('el aviso de borrado explica que los movimientos se conservan', await page.getByText(/quedarán «sin categoría»/).isVisible())
    const gymId = gym().id
    await page.getByRole('button', { name: 'Sí, borrar' }).click()
    await waitFor(() => !gym())
    const orphan = mock.state.transactions.find((t) => t.description === 'Cuota gym')
    check('borrar categoría conserva sus movimientos (quedan sin categoría)', !gym() && orphan && orphan.category_id === null && gymId)
    mock.state.transactions = mock.state.transactions.filter((t) => t.description !== 'Cuota gym')

    // Subcategoría + etiquetas en el registro rápido
    const alim = mock.state.categories.find((c) => c.name === 'Alimentación')
    const superm = mock.state.categories.find((c) => c.name === 'Supermercado')
    await page.goto(APP + '/add')
    await page.waitForLoadState('networkidle')
    check('la subcategoría no se ofrece hasta elegir la principal', (await page.getByRole('button', { name: 'Supermercado' }).count()) === 0)
    await page.getByRole('button', { name: /Alimentación/ }).click()
    await page.getByRole('button', { name: 'Supermercado' }).click()
    await page.locator('#amount').fill('9')
    await page.getByRole('button', { name: /Más detalles/ }).click()
    await page.locator('#tags').fill('#compra Semanal')
    await page.getByRole('button', { name: 'Guardar gasto' }).click()
    await waitFor(() => mock.state.transactions.some((t) => t.category_id === superm.id))
    const sup = mock.state.transactions.find((t) => t.category_id === superm.id)
    check('registro rápido: subcategoría y etiquetas guardadas', sup && sup.amount === 9 && JSON.stringify(sup.tags) === '["compra","semanal"]', JSON.stringify(sup))
    await page.goto(APP + `/activity?category=${alim.id}`)
    txt = await mainText()
    check('filtrar por la categoría principal incluye sus subcategorías', /Mercadona/.test(txt) && (await page.locator('main a[href^="/activity/"]').count()) === 2, txt.slice(0, 300))
    await page.goto(APP + `/activity?category=${superm.id}`)
    check('filtrar por la subcategoría muestra solo la suya', (await page.locator('main a[href^="/activity/"]').count()) === 1)
    await page.screenshot({ path: path.join(SHOTS, '11-activity-category.png'), fullPage: true })
    await page.goto(APP + '/categories')
    await page.screenshot({ path: path.join(SHOTS, '12-categories.png'), fullPage: true })

    console.log('\n[13] Fase 3 · dashboard (patrimonio, resumen mensual, gráficas, personalización)')
    // Cálculo independiente en el test (no reutiliza el código bajo prueba)
    const eur = (c) => (c / 100).toFixed(2).replace('.', ',')
    const cents = (v) => Math.round(v * 100)
    const sgn = (t) => (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.transfer_direction === 'in' ? t.amount : -t.amount)
    const netAt = (upto) => {
      let assets = 0, liab = 0
      for (const a of mock.state.accounts.filter((x) => !x.is_archived && x.include_in_net_worth)) {
        if (upto && a.initial_balance_date > upto) continue
        const bal = a.initial_balance + mock.state.transactions.filter((t) => t.account_id === a.id && t.status === 'posted' && t.occurred_on >= a.initial_balance_date && (!upto || t.occurred_on <= upto)).reduce((q, t) => q + sgn(t), 0)
        assets += Math.max(bal, 0); liab += Math.max(-bal, 0)
      }
      return { assets: cents(assets), liab: cents(liab), net: cents(assets) - cents(liab) }
    }
    const ym = todayMadrid.slice(0, 7)
    const prevEnd = (() => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) })()
    const nowNw = netAt(null)
    const prevNw = netAt(prevEnd)
    const monthTx = mock.state.transactions.filter((t) => t.status === 'posted' && t.type !== 'transfer' && t.occurred_on.startsWith(ym) && mock.state.accounts.find((a) => a.id === t.account_id).include_in_net_worth)
    const mIncome = cents(monthTx.filter((t) => t.type === 'income').reduce((q, t) => q + t.amount, 0))
    const mExpense = cents(monthTx.filter((t) => t.type === 'expense').reduce((q, t) => q + t.amount, 0))
    const pct = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })

    await page.emulateMedia({ colorScheme: 'light' })
    mock.state.preferences.theme = 'light'
    await page.goto(APP + '/wealth')
    await page.waitForLoadState('networkidle')
    const hero = page.locator('#nw-title').locator('xpath=..')
    let heroText = (await hero.innerText()).replace(/\u00a0/g, ' ')
    check('patrimonio neto = activos − pasivos, calculado desde la BD', heroText.includes(eur(nowNw.net)) && nowNw.net === nowNw.assets - nowNw.liab, heroText.slice(0, 200))
    check('muestra activos y pasivos', heroText.includes(eur(nowNw.assets)) && new RegExp('Pasivos\\s*' + eur(nowNw.liab)).test(heroText.replace(/\n/g, ' ')))
    const delta = nowNw.net - prevNw.net
    check('variación respecto al mes anterior (importe y %)', heroText.includes(eur(Math.abs(delta))) && heroText.includes(pct.format((delta / Math.abs(prevNw.net)) * 100) + ' %') && /respecto al mes anterior/.test(heroText), `esperado ${eur(delta)} · ${heroText.slice(0, 300)}`)
    const nwSvg = hero.locator('svg[role="img"]')
    check('gráfica de evolución del patrimonio (12 meses) con descripción accesible', /Evolución del patrimonio neto/.test((await nwSvg.getAttribute('aria-label')) || ''))
    await nwSvg.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await nwSvg.boundingBox()
    await page.mouse.move(box.x + 3, box.y + box.height / 2)
    const janNet = netAt('2026-01-31')
    check('tooltip al pasar por la gráfica: enero de 2026 con su patrimonio', await waitFor(async () => { const t = (await hero.innerText()).replace(/\u00a0/g, ' '); return /enero de 2026/.test(t) && t.includes(eur(janNet.net)) }), (await hero.innerText()).slice(0, 200))
    await nwSvg.focus()
    await page.keyboard.press('ArrowRight')
    check('teclado: ← → cambian de mes en la gráfica', await waitFor(async () => /febrero de 2026/.test(await hero.innerText())))
    await page.locator('summary', { hasText: 'Ver como tabla' }).first().click()
    check('tabla alternativa con 12 meses', (await page.getByRole('table', { name: 'Patrimonio neto a final de cada mes' }).locator('tbody tr').count()) === 12)
    await page.screenshot({ path: path.join(SHOTS, '13-dashboard-light.png'), fullPage: true })

    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    const monthName = new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', month: 'long' }).format(new Date(todayMadrid.slice(0, 7) + '-01T00:00:00Z'))
    const summary = page.locator('#summary-title').locator('xpath=ancestor::section')
    await page.locator('#summary-title').scrollIntoViewIfNeeded()
    let sumText = (await summary.innerText()).replace(/\u00a0/g, ' ')
    check(`resumen mensual de ${monthName}: ingresos, gastos y balance`, new RegExp('Resumen de ' + monthName, 'i').test(sumText) && sumText.includes(eur(mIncome)) && sumText.includes(eur(mExpense)) && sumText.includes(eur(mIncome - mExpense)), sumText.slice(0, 300))
    check('tasa de ahorro = (ingresos − gastos) / ingresos', sumText.includes(pct.format(((mIncome - mExpense) / mIncome) * 100) + ' %'), sumText.slice(0, 300))
    const barSvg = summary.locator('svg[role="img"]')
    const bbox = await barSvg.boundingBox()
    await page.mouse.move(bbox.x + bbox.width - 12, bbox.y + bbox.height / 2)
    check('gráfica comparativa: el tooltip del último mes da ingresos y gastos', await waitFor(async () => { const t = (await summary.innerText()).replace(/\u00a0/g, ' '); return t.includes('Ingresos ' + eur(mIncome)) || (t.includes(eur(mIncome)) && /Ingresos\s+\d/.test(t)) }))
    await summary.locator('summary', { hasText: 'Ver como tabla' }).click()
    check('tabla alternativa con 6 meses', (await page.getByRole('table', { name: 'Ingresos y gastos realizados por mes' }).locator('tbody tr').count()) === 6)
    check('la leyenda identifica las dos series', /Ingresos/.test(sumText) && /Gastos/.test(sumText))
    check('módulos: Inversiones (Fase 6), Próximos y Objetivos son reales, sin placeholders', (await page.getByTestId('mod-investments').count()) === 1 && (await page.getByText('Fase 6', { exact: true }).count()) === 0 && (await page.getByTestId('upcoming-module').count()) === 1 && (await page.getByTestId('goals-module').count()) === 1)
    await page.mouse.move(0, 0)

    // Ocultar saldos también protege las gráficas
    await page.getByRole('button', { name: 'Ocultar saldos' }).click()
    await sleep(300)
    const hiddenHome = (await page.locator('main').innerText()).replace(/\u00a0/g, ' ')
    check('ocultar saldos: ningún importe (patrimonio, activos, resumen) en pantalla', !hiddenHome.includes(eur(nowNw.net)) && !hiddenHome.includes(eur(mIncome)) && !hiddenHome.includes(eur(mExpense)), hiddenHome.slice(0, 300))
    const svgTexts = await page.locator('main svg text').allInnerTexts()
    check('ocultar saldos: el eje de la gráfica no muestra cifras', svgTexts.every((t) => !/\d/.test(t)), JSON.stringify(svgTexts))
    await page.goto(APP + '/wealth')
    await page.waitForLoadState('networkidle')
    await nwSvg.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const svgTextsW = await page.locator('main svg text').allInnerTexts()
    check('ocultar saldos (Patrimonio): el eje de la gráfica del patrimonio no muestra cifras', svgTextsW.every((t) => !/\d/.test(t)), JSON.stringify(svgTextsW))
    check('ocultar saldos: la descripción accesible tampoco revela importes', /ocultos/.test((await nwSvg.getAttribute('aria-label')) || ''))
    const boxW = await nwSvg.boundingBox()
    await page.mouse.move(boxW.x + 3, boxW.y + boxW.height / 2)
    check('ocultar saldos: el tooltip muestra ••••••', await waitFor(async () => (await hero.innerText()).includes('••••••') && !(await hero.innerText()).includes(eur(janNet.net))))
    await page.mouse.move(0, 0)
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Mostrar saldos' }).click()

    // Cuentas
    const accFirst = mock.state.accounts.filter((a) => !a.is_archived)[0]
    await page.getByRole('link', { name: new RegExp(accFirst.name) }).first().click()
    await page.waitForURL(new RegExp('/accounts/' + accFirst.id))
    check('cada tarjeta del carrusel abre su cuenta', page.url().includes(accFirst.id))

    // Personalización
    await page.goto(APP + '/')
    await page.getByRole('link', { name: 'Personalizar el inicio' }).click()
    await page.waitForURL('**/customize')
    for (const label of ['Inversiones', 'Próximos movimientos', 'Objetivos']) await page.getByRole('checkbox', { name: new RegExp(label) }).uncheck()
    await page.getByRole('button', { name: 'Subir Resumen mensual' }).click()
    await page.getByRole('button', { name: 'Guardar' }).click()
    await page.waitForURL(APP + '/')
    const saved = mock.state.dashboardPrefs.layout
    check('personalizar: se guarda orden y visibilidad por usuario', JSON.stringify(saved.map((m) => [m.id, m.visible])) === JSON.stringify([['net_worth', true], ['spent_today', true], ['monthly_summary', true], ['accounts', true], ['investments', false], ['upcoming', false], ['goals', false], ['recent_transactions', true]]), JSON.stringify(saved))
    await page.waitForLoadState('networkidle')
    const yOf = async (sel) => (await page.locator(sel).boundingBox()).y
    check('el nuevo orden se aplica en el inicio (resumen antes que cuentas)', (await yOf('#summary-title')) < (await yOf('#accounts-title')))
    check('los módulos ocultos desaparecen', (await page.getByTestId('mod-investments').count()) === 0)
    await page.reload()
    await page.waitForLoadState('networkidle')
    check('la personalización persiste al recargar', (await yOf('#summary-title')) < (await yOf('#accounts-title')))

    // Un módulo oculto no hace trabajo: no se pide su cálculo
    await page.goto(APP + '/customize')
    await page.getByRole('checkbox', { name: /Patrimonio neto/ }).uncheck()
    await page.getByRole('button', { name: 'Guardar' }).click()
    await page.waitForURL(APP + '/')
    const nwCalls = () => mock.state.rpcLog.filter((c) => c.fn === 'net_worth_history').length
    const nwBefore = nwCalls()
    await page.reload()
    await page.waitForLoadState('networkidle')
    check('módulo oculto = sin consulta (no se calcula el patrimonio)', nwCalls() === nwBefore && (await page.locator('#nw-title').count()) === 0)

    // Reset
    await page.goto(APP + '/customize')
    await page.getByRole('button', { name: /Restablecer/ }).click()
    await page.waitForURL(APP + '/')
    check('restablecer devuelve el inicio sencillo: patrimonio, gastado hoy y actividad visibles; el resto oculto', mock.state.dashboardPrefs.layout.length === 8 && JSON.stringify(mock.state.dashboardPrefs.layout.filter((m) => m.visible).map((m) => m.id)) === JSON.stringify(['net_worth', 'spent_today', 'recent_transactions']), JSON.stringify(mock.state.dashboardPrefs.layout))
    // el resto de este recorrido necesita todos los módulos a la vista (personalización explícita)
    mock.state.dashboardPrefs.layout = ['net_worth', 'spent_today', 'accounts', 'monthly_summary', 'investments', 'upcoming', 'goals', 'recent_transactions'].map((id) => ({ id, visible: true }))

    // Degradación: si falta la migración, solo falla ese módulo
    mock.state.failRpc = ['net_worth_history', 'monthly_summary']
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    const degraded = await page.locator('main').innerText()
    check('sin la migración 0003: avisa en el módulo y el resto de la portada sigue funcionando', /No se pudo calcular el patrimonio/.test(degraded) && /No se pudo calcular el resumen mensual/.test(degraded) && /Mis cuentas/.test(degraded) && /Últimos movimientos/.test(degraded), degraded.slice(0, 200))
    mock.state.failRpc = []

    // Oscuro
    mock.state.preferences.theme = 'dark'
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    await sleep(400)
    await page.screenshot({ path: path.join(SHOTS, '14-dashboard-dark.png'), fullPage: true })

    console.log('\n[14] Fase 4 · importación CSV/Excel (mapeo, duplicados, revisión, atomicidad, historial, deshacer)')
    {
      const { zipSync, strToU8 } = require('fflate')
      const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'nivora-import-'))
      const bbva = mock.state.accounts[0]
      const cash = mock.state.accounts[1]
      const alimentacion = mock.state.categories.find((c) => c.name === 'Alimentación')
      const nomina = mock.state.categories.find((c) => c.name === 'Nómina')
      const ocio = mock.state.categories.find((c) => c.name === 'Ocio')
      const seed = (o) => mock.state.transactions.push({ id: require('node:crypto').randomUUID(), status: 'posted', notes: null, tags: [], transfer_id: null, transfer_direction: null, created_at: new Date().toISOString(), ...o })
      seed({ account_id: bbva.id, category_id: nomina.id, type: 'income', amount: 1234.56, description: 'Nómina extracto', occurred_on: '2026-11-10' })
      seed({ account_id: bbva.id, category_id: alimentacion.id, type: 'expense', amount: 77.77, description: 'Compra Mercadona', occurred_on: '2026-11-11' })
      const importedTx = () => mock.state.transactions.filter((t) => t.import_batch_id)

      const csv = [
        'Banco Demo - Extracto de cuenta;;;',
        'Fecha;Concepto;Importe;Saldo',
        '10/11/2026;NÓMINA EXTRACTO;1.234,56;2.500,00',
        '11/11/2026;MERCADONA SUPERMERCADOS;-77,77;2.422,23',
        '12/11/2026;Cafetería Luna;-1,37;2.420,86',
        '12/11/2026;Cafetería Luna;-1,37;2.419,49',
        '13/11/2026;Spotify;-10,91;2.408,58',
        '14/11/2026;Bizum de Ana;25,43;2.434,01',
        '15/11/2026;;-5,19;2.428,82',
        ';Total;;',
        '31/02/2026;Fecha mala;-1,00;0',
      ].join('\r\n')
      const csvPath = path.join(tmp, 'extracto-banco.csv')
      fs.writeFileSync(csvPath, Buffer.from(csv, 'latin1')) // Windows-1252, como muchos bancos

      // --- historial vacío y acceso
      await page.goto(APP + '/imports')
      await page.waitForLoadState('networkidle')
      check('historial vacío con llamada a la acción', /Aún no has importado nada/.test(await page.locator('main').innerText()))
      await page.goto(APP + '/settings')
      check('Ajustes enlaza con «Importar movimientos»', (await page.getByRole('link', { name: /Importar movimientos/ }).count()) === 1)
      await page.goto(APP + '/activity')
      check('Actividad tiene el botón Importar', (await page.getByRole('link', { name: /Importar/ }).count()) >= 1)

      // --- ficheros inválidos
      await page.goto(APP + '/imports/new')
      await page.waitForLoadState('networkidle')
      const bad = async (name, bytes, expected) => {
        const f = path.join(tmp, name)
        fs.writeFileSync(f, bytes)
        await page.setInputFiles('#imp-file', f)
        const ok = await waitFor(async () => expected.test(await page.locator('main').innerText()), { timeout: 8000 })
        check(`fichero inválido «${name}» → mensaje claro y no avanza`, !!ok && (await page.locator('#map-date').count()) === 0, (await page.locator('main').innerText()).slice(0, 160))
      }
      await bad('antiguo.xls', Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]), /\.xls no está soportado/)
      await bad('comillas.csv', Buffer.from('a;b\n1;"2\n3;4'), /comillas sin cerrar/)
      await bad('vacio.csv', Buffer.alloc(0), /vacío/)
      await bad('grande.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 97), /5 MB/)
      await bad('roto.xlsx', Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(50, 1)]), /Excel/)

      // --- flujo completo con CSV
      await page.setInputFiles('#imp-file', csvPath)
      await page.locator('#map-date').waitFor({ timeout: 10000 })
      check('paso 2: detecta la fila de títulos tras el preámbulo', (await page.locator('#map-header').inputValue()) === '1')
      check('paso 2: propone fecha, concepto e importe (y NO el saldo)', (await page.locator('#map-date').inputValue()) === '0' && (await page.locator('#map-description').inputValue()) === '1' && (await page.locator('#map-amount').inputValue()) === '2')
      const prev = await page.getByTestId('mapping-preview').innerText()
      check('previsualización: acentos de Windows-1252, importes con coma y rechazos visibles', /NÓMINA EXTRACTO/.test(prev) && /1234,56|1\.234,56/.test(prev) && /-77,77/.test(prev.replace(/\u2212/g, '-')), prev.slice(0, 200))
      const mapText = await page.locator('main').innerText()
      check('previsualización: cuenta filas válidas y con problemas', /7\s*filas válidas/.test(mapText) && /2\s*con problemas/.test(mapText), mapText.match(/\d+\s*filas válidas[^\n]*/)?.[0])
      await page.screenshot({ path: path.join(SHOTS, '15-import-mapping.png'), fullPage: true })

      await page.getByRole('button', { name: 'Continuar' }).click()
      await page.getByTestId('review-list').waitFor({ timeout: 10000 })
      const summary = await page.getByTestId('review-summary').innerText()
      check('revisión: 5 a importar, 1 duplicado exacto, 1 posible, 2 rechazados', /Se importarán\s*5/.test(summary) && /1 exactos y 1 posibles/.test(summary) && /rechazados: 2/.test(summary), summary)
      check('revisión: las dos filas idénticas del mismo extracto NO se toman por duplicado', (await page.getByLabel('Descripción de la fila 5').inputValue()) === 'Cafetería Luna' && (await page.getByLabel('Descripción de la fila 6').inputValue()) === 'Cafetería Luna')
      await page.getByRole('tab', { name: /Duplicados/ }).click()
      const dupText = await page.getByTestId('review-list').innerText()
      check('duplicado exacto: explica con qué movimiento coincide', /Duplicado: Ya existe un movimiento igual/.test(dupText) && /Nómina extracto/.test(dupText), dupText.slice(0, 300))
      check('posible duplicado: mismo día e importe, con el movimiento manual a la vista y excluido por defecto', /Posible duplicado/.test(dupText) && /Compra Mercadona/.test(dupText) && (await page.getByLabel('Importar fila 4').isChecked()) === false)
      check('categoría sugerida a partir del historial real (Mercadona → Alimentación)', (await page.getByLabel('Categoría de la fila 4').inputValue()) === alimentacion.id)
      await page.getByRole('tab', { name: /Rechazados/ }).click()
      const rejText = await page.getByTestId('review-list').innerText()
      check('rechazados: sin fecha y fecha imposible, con su motivo', /Falta la fecha/.test(rejText) && /Fecha no válida: «31\/02\/2026»/.test(rejText))
      await page.getByRole('tab', { name: /Nuevos/ }).click()
      await page.getByLabel('Descripción de la fila 7').fill('Spotify Premium')
      await page.getByLabel('Categoría de la fila 7').selectOption({ label: 'Ocio' })
      await page.screenshot({ path: path.join(SHOTS, '16-import-review.png'), fullPage: true })

      // fallo del servidor: todo o nada + reintento seguro con el mismo lote
      mock.state.failImport = true
      const before = mock.state.transactions.length
      await page.getByRole('button', { name: 'Importar 5' }).first().click()
      const failMsg = await waitFor(async () => /No se pudo completar la importación\. No se ha importado nada/.test(await page.locator('main').innerText()), { timeout: 8000 })
      check('si el servidor falla: mensaje claro y NADA importado (sin parciales)', !!failMsg && mock.state.transactions.length === before && mock.state.importBatches.length === 0)
      mock.state.failImport = false
      await page.getByRole('button', { name: 'Importar 5' }).first().click()
      await page.getByTestId('import-result').waitFor({ timeout: 10000 })
      const calls = mock.state.rpcLog.filter((r) => r.fn === 'import_transactions')
      check('el reintento reutiliza el mismo identificador de lote (idempotente)', calls.length === 2 && calls[0].args.p_batch_id === calls[1].args.p_batch_id)
      check('resumen: 5 importados, 2 duplicados omitidos, 2 rechazados', (await page.getByTestId('result-imported').innerText()) === '5' && (await page.getByTestId('result-duplicates').innerText()) === '2' && (await page.getByTestId('result-rejected').innerText()) === '2')

      const imp = importedTx()
      const byDesc = (d) => imp.filter((t) => t.description === d)
      check('en la base: 5 movimientos nuevos en la cuenta elegida, todos contabilizados', imp.length === 5 && imp.every((t) => t.account_id === bbva.id && t.status === 'posted'))
      check('importes exactos (coma decimal → céntimos) y tipos por signo', byDesc('Cafetería Luna').length === 2 && byDesc('Cafetería Luna').every((t) => t.type === 'expense' && t.amount === 1.37) && byDesc('Bizum de Ana')[0].type === 'income' && byDesc('Bizum de Ana')[0].amount === 25.43)
      check('edición respetada (descripción y categoría) y fila sin descripción importada', byDesc('Spotify Premium')[0]?.category_id === ocio.id && imp.some((t) => t.description === '' && t.amount === 5.19))
      check('las dos filas idénticas tienen huellas distintas (#1 y #2)', new Set(byDesc('Cafetería Luna').map((t) => t.import_fingerprint)).size === 2 && byDesc('Cafetería Luna').every((t) => /^[0-9a-f]{32}#[12]$/.test(t.import_fingerprint)))
      check('no se tocó el movimiento manual posible duplicado', mock.state.transactions.filter((t) => t.description === 'Compra Mercadona' && t.amount === 77.77).length === 1)
      const batch1 = mock.state.importBatches[0]
      check('lote registrado con contadores y fuente', batch1 && batch1.source === 'csv' && batch1.file_name === 'extracto-banco.csv' && batch1.total_rows === 9 && batch1.imported_count === 5 && batch1.duplicate_count === 2 && batch1.rejected_count === 2)

      // --- historial
      await page.getByRole('link', { name: 'Ver el detalle fila a fila' }).click()
      await page.waitForURL('**/imports/' + batch1.id)
      const det = await page.locator('main').innerText()
      check('detalle: nombre de fichero, cuenta y 9 filas con su estado', /extracto-banco\.csv/.test(det) && new RegExp(bbva.name).test(det) && (await page.getByTestId('import-rows').locator('li').count()) === 9, det.slice(0, 300) + ' n=' + (await page.getByTestId('import-rows').locator('li').count()))
      await page.getByRole('link', { name: 'Rechazadas' }).click()
      await page.waitForURL('**status=rejected')
      const rj = await page.getByTestId('import-rows').innerText()
      check('detalle: filtro de rechazadas con sus motivos', /Falta la fecha/.test(rj) && /Fecha no válida/.test(rj) && (await page.getByTestId('import-rows').locator('li').count()) === 2)
      await page.goto(APP + '/imports')
      const hist = await page.getByTestId('import-history').innerText()
      check('historial lista la importación con sus cifras', /extracto-banco\.csv/.test(hist) && /5 importados · 2 duplicados · 2 rechazados/.test(hist) && /Completada/.test(hist), hist)
      await page.screenshot({ path: path.join(SHOTS, '17-import-history.png'), fullPage: true })

      // --- reimportar el MISMO fichero: nada nuevo
      await page.goto(APP + '/imports/new')
      await page.setInputFiles('#imp-file', csvPath)
      await page.locator('#map-date').waitFor({ timeout: 10000 })
      check('el mapeo se recuerda para el mismo formato de banco', (await page.locator('#map-amount').inputValue()) === '2' && (await page.locator('#map-header').inputValue()) === '1')
      await page.getByRole('button', { name: 'Continuar' }).click()
      await page.getByTestId('review-summary').waitFor({ timeout: 10000 })
      const s2 = await page.getByTestId('review-summary').innerText()
      check('reimportar el mismo extracto: 0 a importar (6 exactos + 1 posible)', /Se importarán\s*0/.test(s2) && /6 exactos y 1 posibles/.test(s2), s2)
      check('con 0 a importar el botón de confirmar está desactivado', await page.getByRole('button', { name: 'Importar 0' }).first().isDisabled())
      // forzar un posible duplicado a conciencia
      await page.getByRole('tab', { name: /Duplicados/ }).click()
      await page.getByLabel('Importar fila 4').check()
      check('forzar un duplicado avisa de que se ha incluido a mano', /marcado como duplicado/.test(await page.locator('main').innerText()))
      await page.getByRole('button', { name: 'Importar 1' }).first().click()
      await page.getByTestId('import-result').waitFor({ timeout: 10000 })
      const forcedTx = mock.state.transactions.find((t) => t.import_batch_id === mock.state.importBatches[1].id)
      check('duplicado forzado: se importa sin huella (no choca con la existente)', forcedTx && forcedTx.import_fingerprint === null && importedTx().length === 6)

      // --- Excel real (.xlsx) con cargo/abono, fechas de Excel y 3 hojas
      const serial = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000)
      const is = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`
      const xlsx = zipSync({
        'xl/workbook.xml': strToU8('<workbook xmlns:r="x"><sheets><sheet name="Movimientos" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/styles.xml': strToU8('<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
        'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>
          <row r="1">${is('A1', 'Fecha')}${is('B1', 'Descripción')}${is('C1', 'Cargo')}${is('D1', 'Abono')}${is('E1', 'Saldo')}</row>
          <row r="2"><c r="A2" s="1"><v>${serial('2026-11-16')}</v></c>${is('B2', 'Tienda Ñandú')}<c r="C2"><v>8.4</v></c><c r="E2"><v>41.6</v></c></row>
          <row r="3"><c r="A3" s="1"><v>${serial('2026-11-17')}</v></c>${is('B3', 'Ingreso efectivo')}<c r="D3"><v>100</v></c><c r="E3"><v>141.6</v></c></row>
          <row r="4"><c r="A4" s="1"><v>${serial('2026-11-18')}</v></c>${is('B4', 'Gasolina')}<c r="C4"><v>40.05</v></c><c r="E4"><v>101.55</v></c></row>
        </sheetData></worksheet>`),
      })
      const xlsxPath = path.join(tmp, 'efectivo.xlsx')
      fs.writeFileSync(xlsxPath, Buffer.from(xlsx))
      await page.goto(APP + '/imports/new')
      await page.waitForLoadState('networkidle')
      await page.locator('#imp-account').selectOption(cash.id)
      await page.setInputFiles('#imp-file', xlsxPath)
      await page.locator('#map-date').waitFor({ timeout: 10000 })
      check('Excel: detecta cargo/abono separados y no usa el saldo', (await page.getByRole('radio', { name: 'Cargo y abono aparte' }).getAttribute('aria-checked')) === 'true' && (await page.locator('#map-debit').inputValue()) === '2' && (await page.locator('#map-credit').inputValue()) === '3')
      const xprev = await page.getByTestId('mapping-preview').innerText()
      check('Excel: las fechas de Excel se leen como fechas reales', /2026-11-16/.test(xprev) && /2026-11-17/.test(xprev) && /Tienda Ñandú/.test(xprev), xprev.slice(0, 200))
      await page.getByRole('button', { name: 'Continuar' }).click()
      await page.getByTestId('review-list').waitFor({ timeout: 10000 })
      await page.getByRole('button', { name: 'Importar 3' }).first().click()
      await page.getByTestId('import-result').waitFor({ timeout: 10000 })
      const xl = mock.state.transactions.filter((t) => t.import_batch_id === mock.state.importBatches[2].id).sort((a, b) => a.occurred_on.localeCompare(b.occurred_on))
      check('Excel: cargos → gasto, abonos → ingreso, céntimos exactos (40,05 sin error de coma flotante)', xl.length === 3 && xl[0].type === 'expense' && xl[0].amount === 8.4 && xl[1].type === 'income' && xl[1].amount === 100 && xl[2].amount === 40.05 && xl.every((t) => t.account_id === cash.id), JSON.stringify(xl.map((t) => [t.type, t.amount])))
      check('Excel: el lote queda como xlsx', mock.state.importBatches[2].source === 'xlsx')

      // --- deshacer la primera importación
      await page.goto(APP + '/imports/' + batch1.id)
      await page.getByRole('button', { name: 'Deshacer esta importación' }).click()
      check('deshacer pide confirmación explícita', /Se borrarán los movimientos importados/.test(await page.locator('main').innerText()))
      await page.getByRole('button', { name: 'Sí, deshacer' }).click()
      await page.waitForURL('**reverted=1')
      check('deshacer: borra los movimientos del lote y conserva el registro', mock.state.transactions.filter((t) => t.import_batch_id === batch1.id).length === 0 && batch1.status === 'reverted' && mock.state.importRows.filter((r) => r.batch_id === batch1.id).length === 9)
      check('tras deshacer se avisa y desaparece el botón', /Importación revertida/.test(await page.locator('main').innerText()) && (await page.getByRole('button', { name: 'Deshacer esta importación' }).count()) === 0)
      await page.goto(APP + '/imports')
      check('el historial marca la importación como revertida', /Revertida/.test(await page.getByTestId('import-history').innerText()))

      // --- sin conexión: avisa y no deja confirmar
      await page.goto(APP + '/imports/new')
      await page.waitForLoadState('networkidle')
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      check('sin conexión: avisa de que importar necesita red', await waitFor(async () => /Importar necesita conexión/.test(await page.locator('main').innerText()), { timeout: 5000 }))
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      fs.rmSync(tmp, { recursive: true, force: true })
    }

    console.log('\n[15] Fase 5 · planificación (calendario, previsión, recurrentes, presupuestos, objetivos, avisos)')
    {
      const rnd = () => require('node:crypto').randomUUID()
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' })
      const addD = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
      const bbva = mock.state.accounts[0]
      const cash = mock.state.accounts[1]
      const ocio = mock.state.categories.find((c) => c.name === 'Ocio')
      const txByDesc = (d) => mock.state.transactions.filter((t) => t.description === d)
      const rpc = async (fn, args) => (await fetch(`http://127.0.0.1:54321/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })).json()
      const bodyText = async () => page.locator('main').innerText()

      // --- calendario: vistas
      await page.goto(APP + '/calendar')
      await page.waitForLoadState('networkidle')
      check('calendario mensual con cuadrícula y título', (await page.getByTestId('month-grid').count()) === 1 && (await page.getByTestId('calendar-title').innerText()).length > 4)
      await page.goto(APP + '/calendar?view=week')
      await page.waitForLoadState('networkidle')
      check('vista semanal se muestra', (await page.getByTestId('calendar-title').count()) === 1)
      await page.goto(APP + '/calendar?view=agenda')
      await page.waitForLoadState('networkidle')
      check('vista agenda se muestra', await waitFor(async () => (await page.getByTestId('agenda').count()) === 1))
      check('previsión rotulada como estimación, con 7/30/90 días', /no son operaciones realizadas/.test(await bodyText()) && (await page.getByTestId('forecast').first().innerText()).match(/A (7|30|90) días/g)?.length === 3)

      // --- evento puntual creado desde la interfaz (ingreso +100 en 2 días) y gasto sembrado (−30 en 10 días)
      await page.goto(APP + '/calendar/new')
      await page.waitForLoadState('networkidle')
      await page.getByRole('radio', { name: 'Ingreso' }).click()
      await page.fill('#amount', '100')
      await page.fill('#description', 'Cobro e2e')
      await page.selectOption('#accountId', bbva.id)
      await page.fill('#scheduledOn', addD(today, 2))
      await page.getByRole('button', { name: /Guardar|Crear|Añadir/ }).click()
      await page.waitForURL(/\/calendar\?.*saved=1/, { timeout: 15000 })
      const ev = mock.state.scheduled.find((s) => s.description === 'Cobro e2e')
      check('evento puntual: queda PREVISTO, sin regla y sin movimiento real', !!ev && ev.status === 'planned' && ev.rule_id === null && txByDesc('Cobro e2e').length === 0)
      mock.state.scheduled.push({ id: rnd(), rule_id: null, account_id: bbva.id, to_account_id: null, category_id: null, type: 'expense', amount: 30, description: 'Pago e2e', notes: null, scheduled_on: addD(today, 10), original_on: addD(today, 10), status: 'planned', is_override: false, completed_on: null, transaction_id: null, transfer_id: null, created_at: new Date().toISOString() })
      const f = Object.fromEntries((await rpc('balance_forecast', { p_today: today })).map((r) => [r.horizon, r.projected]))
      check('previsión: +100 entra a 7 días y −30 a 30 días (aritmética independiente)', Math.round((f[7] - f[0]) * 100) === 10000 && Math.round((f[30] - f[7]) * 100) === -3000 && f[90] === f[30], JSON.stringify(f))
      await page.goto(APP + `/calendar?view=agenda&date=${today}`)
      check('la agenda muestra lo previsto distinguido de lo realizado', /Previsto/.test(await bodyText()) && /Cobro e2e/.test(await bodyText()))
      await page.screenshot({ path: path.join(SHOTS, '16-calendar-agenda.png'), fullPage: true })
      await page.goto(APP + '/calendar')
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: path.join(SHOTS, '17-calendar-month.png'), fullPage: true })

      // --- recurrente: crear serie mensual y comprobar ocurrencias únicas
      await page.goto(APP + '/recurring')
      await page.waitForLoadState('networkidle')
      check('recurrentes vacío al principio', /Sin recurrencias|Aún no|No tienes/i.test(await bodyText()))
      await page.goto(APP + '/recurring/new')
      await page.waitForLoadState('networkidle')
      await page.fill('#amount', '9,99')
      await page.fill('#description', 'Netflix e2e')
      await page.selectOption('#accountId', bbva.id)
      await page.selectOption('#frequency', 'monthly')
      await page.fill('#startDate', addD(today, 3))
      await page.getByRole('button', { name: 'Crear recurrencia' }).click()
      await page.waitForURL(/\/recurring\/[0-9a-f-]{36}\?saved=1/, { timeout: 15000 })
      const rule = mock.state.recurringRules.find((r) => r.description === 'Netflix e2e')
      const occ = mock.state.scheduled.filter((s) => s.rule_id === rule?.id)
      check('serie mensual: genera ~12 ocurrencias, una por fecha (sin duplicados)', occ.length >= 12 && occ.length <= 13 && new Set(occ.map((o) => o.original_on)).size === occ.length, String(occ.length))
      check('la primera ocurrencia cae en la fecha de inicio y no se rellena el pasado', occ.map((o) => o.original_on).sort()[0] === addD(today, 3))
      check('el detalle de la serie lista las próximas ocurrencias', (await page.getByTestId('next-occurrences').locator('li').count()) >= 5)
      // reabrir la pantalla no duplica (idempotente)
      await page.goto(APP + '/calendar')
      await page.goto(APP + '/calendar')
      check('abrir el calendario varias veces no duplica ocurrencias', mock.state.scheduled.filter((s) => s.rule_id === rule.id).length === occ.length)

      // --- editar UNA ocurrencia vs TODA la serie
      const second = [...occ].sort((a, b) => a.original_on.localeCompare(b.original_on))[1]
      await page.goto(APP + `/calendar/${second.id}`)
      await page.waitForLoadState('networkidle')
      await page.locator('form:has(#scheduledOn) #amount').fill('12,50')
      await page.getByRole('button', { name: 'Guardar cambios' }).click()
      await waitFor(() => mock.state.scheduled.find((s) => s.id === second.id)?.amount === 12.5)
      const sec = mock.state.scheduled.find((s) => s.id === second.id)
      check('editar una ocurrencia: cambia solo esa y queda marcada como editada', sec.amount === 12.5 && sec.is_override === true && rule.amount === 9.99 && occ.filter((o) => o.id !== second.id).every((o) => o.amount === 9.99))
      await page.goto(APP + `/recurring/${rule.id}`)
      await page.waitForLoadState('networkidle')
      await page.fill('#amount', '11')
      await page.getByRole('button', { name: 'Guardar la serie' }).click()
      await page.waitForURL(/\/recurring\/.*saved=1/, { timeout: 15000 })
      const after = mock.state.scheduled.filter((s) => s.rule_id === rule.id)
      check('editar la serie: las futuras pasan a 11 € salvo la editada a mano', after.filter((s) => !s.is_override).every((s) => s.amount === 11) && after.find((s) => s.id === second.id).amount === 12.5)
      check('editar la serie no duplica fechas', new Set(after.map((s) => s.original_on)).size === after.length)

      // --- vencidos: marcar realizado crea UN movimiento; reintentar no duplica; omitir no crea nada
      const seedPlanned = (o) => { const row = { id: rnd(), rule_id: null, to_account_id: null, category_id: null, notes: null, status: 'planned', is_override: false, completed_on: null, transaction_id: null, transfer_id: null, created_at: new Date().toISOString(), original_on: o.scheduled_on, ...o }; mock.state.scheduled.push(row); return row }
      const od1 = seedPlanned({ account_id: bbva.id, type: 'expense', amount: 42.42, description: 'Recibo vencido e2e', scheduled_on: addD(today, -2) })
      const od2 = seedPlanned({ account_id: bbva.id, type: 'expense', amount: 5, description: 'Omitir e2e', scheduled_on: addD(today, -1) })
      await page.goto(APP + '/calendar')
      await page.waitForLoadState('networkidle')
      check('los vencidos sin confirmar aparecen en su propia lista', /Vencidos sin confirmar \(2\)/.test(await bodyText()))
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('inicio: recordatorio de vencidos', (await page.getByTestId('overdue-reminder').count()) === 1 && /2 movimientos vencidos/.test(await page.getByTestId('overdue-reminder').innerText()))
      await page.screenshot({ path: path.join(SHOTS, '18-dashboard-planning.png'), fullPage: true })
      await page.goto(APP + '/calendar')
      await page.locator('li', { hasText: 'Recibo vencido e2e' }).getByRole('button', { name: /Realizado/ }).click()
      await waitFor(() => txByDesc('Recibo vencido e2e').length >= 1)
      check('«Realizado» crea exactamente UN movimiento real con lo previsto', txByDesc('Recibo vencido e2e').length === 1 && txByDesc('Recibo vencido e2e')[0].amount === 42.42 && od1.status === 'done' && od1.transaction_id === txByDesc('Recibo vencido e2e')[0].id)
      const done = await rpc('complete_scheduled', { p_id: od1.id })
      check('repetir «Realizado» es idempotente (no crea un segundo movimiento)', done.already_done === true && txByDesc('Recibo vencido e2e').length === 1)
      await page.locator('li', { hasText: 'Omitir e2e' }).getByRole('button', { name: /Omitir/ }).click()
      await waitFor(() => od2.status === 'skipped')
      check('«Omitir» no crea movimiento y sale de los pendientes', od2.status === 'skipped' && txByDesc('Omitir e2e').length === 0)
      await page.goto(APP + `/calendar/${od1.id}`)
      await page.waitForLoadState('networkidle')
      await page.getByRole('button', { name: 'Volver a prever' }).click()
      await waitFor(() => od1.status === 'planned')
      check('«Volver a prever» borra el movimiento real y deja el previsto', od1.status === 'planned' && txByDesc('Recibo vencido e2e').length === 0)
      // traspaso previsto → realizado = un traspaso con dos patas; no cambia el patrimonio
      const trf = seedPlanned({ account_id: bbva.id, to_account_id: cash.id, type: 'transfer', amount: 20, description: 'Traspaso e2e', scheduled_on: addD(today, 0) })
      await rpc('complete_scheduled', { p_id: trf.id })
      check('traspaso previsto realizado: un traspaso con 2 patas', mock.state.transactions.filter((t) => t.description === 'Traspaso e2e').length === 2 && mock.state.transfers.filter((t) => t.id === trf.transfer_id).length === 1)

      // --- presupuestos
      await page.goto(APP + '/budgets')
      await page.waitForLoadState('networkidle')
      check('presupuestos: estado vacío', /Sin presupuestos/.test(await bodyText()))
      await page.goto(APP + '/budgets/new')
      await page.waitForLoadState('networkidle')
      await page.selectOption('#categoryId', ocio.id)
      await page.fill('#amount', '100')
      await page.getByRole('button', { name: 'Guardar presupuesto' }).click()
      await page.waitForURL(/\/budgets\?.*saved=1|\/budgets$/, { timeout: 15000 })
      const month = today.slice(0, 8) + '01'
      const spendOcio = (amount, d) => mock.state.transactions.push({ id: rnd(), account_id: bbva.id, category_id: ocio.id, type: 'expense', status: 'posted', amount, description: d, notes: null, tags: [], occurred_on: today, transfer_id: null, transfer_direction: null, created_at: new Date().toISOString() })
      spendOcio(60, 'Cine e2e')
      await page.goto(APP + '/budgets')
      check('presupuesto al 60 %: «Quedan 40 €»', /60 %/.test(await page.getByTestId('budget-percent').first().innerText()) && /Quedan\s*40/.test((await bodyText()).replace(/\s+/g, ' ')))
      spendOcio(25, 'Cena e2e')
      await page.goto(APP + '/budgets')
      check('presupuesto al 85 %: «Cerca del límite» y alerta del 80 %', /85 %/.test(await page.getByTestId('budget-percent').first().innerText()) && /Cerca del límite/.test(await bodyText()) && /alerta del 80 %/.test(await bodyText()))
      await rpc('create_transfer', { p_id: rnd(), p_from_account_id: bbva.id, p_to_account_id: cash.id, p_amount: '500', p_occurred_on: today, p_description: 'Traspaso grande e2e', p_notes: null })
      await page.goto(APP + '/budgets')
      check('los traspasos entre cuentas NO afectan al presupuesto', /85 %/.test(await page.getByTestId('budget-percent').first().innerText()))
      spendOcio(30, 'Concierto e2e')
      await page.goto(APP + '/budgets')
      check('superado: 115 % y «Excedido en 15 €»', /115 %/.test(await page.getByTestId('budget-percent').first().innerText()) && /Presupuesto superado/.test(await bodyText()) && /Excedido en\s*15/.test((await bodyText()).replace(/\s+/g, ' ')))
      await page.screenshot({ path: path.join(SHOTS, '19-budgets.png'), fullPage: true })
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('inicio: aviso de presupuesto superado', (await page.getByTestId('budget-alert').count()) >= 1)
      await page.goto(APP + '/budgets/new')
      await page.waitForLoadState('networkidle')
      await page.selectOption('#categoryId', ocio.id)
      await page.fill('#amount', '50')
      await page.getByRole('button', { name: 'Guardar presupuesto' }).click()
      const dupMsg = await waitFor(async () => /Ya existe uno igual/.test(await bodyText()))
      check('segundo presupuesto para la misma categoría → error claro, sin duplicar', !!dupMsg && mock.state.budgets.length === 1)

      // --- objetivos
      await page.goto(APP + '/goals')
      await page.waitForLoadState('networkidle')
      check('objetivos: estado vacío', /Sin objetivos/.test(await bodyText()))
      await page.goto(APP + '/goals/new')
      await page.waitForLoadState('networkidle')
      await page.fill('#name', 'Viaje e2e')
      await page.fill('#target', '1000')
      await page.getByRole('button', { name: 'Guardar objetivo' }).click()
      await page.waitForURL(/\/goals\/[0-9a-f-]{36}/, { timeout: 15000 })
      const goal = mock.state.goals.find((g) => g.name === 'Viaje e2e')
      check('objetivo creado con 0 % y falta todo el importe', !!goal && /0 %/.test(await page.getByTestId('goal-percent').first().innerText()) && /1\.?000/.test(await page.getByTestId('goal-remaining').innerText()))
      await page.fill('#c-amount', '250')
      await page.getByRole('button', { name: 'Añadir aportación' }).click()
      await page.waitForURL(/added=1/, { timeout: 15000 })
      check('aportación de 250 € → 25 % y faltan 750 €', /25 %/.test(await page.getByTestId('goal-percent').first().innerText()) && /750/.test(await page.getByTestId('goal-remaining').innerText()))
      check('el objetivo NO crea movimientos ni cambia saldos', !mock.state.transactions.some((t) => /Viaje/.test(t.description)))
      await page.fill('#sim-monthly', '150')
      check('simulador: 750 € a 150 €/mes → 5 meses', /5 meses/.test(await page.getByTestId('sim-result-monthly').innerText()))
      await page.fill('#sim-months', '10')
      check('simulador: llegar en 10 meses → 75 €/mes', /75/.test(await page.getByTestId('sim-result-months').innerText()))
      await page.fill('#c-amount', '-50')
      await page.getByRole('button', { name: 'Añadir aportación' }).click()
      await waitFor(() => mock.state.contributions.length === 2)
      await page.reload()
      check('retirada de 50 € → 20 % (200 € ahorrados)', /20 %/.test(await page.getByTestId('goal-percent').first().innerText()))
      check('barra de objetivo: aria real (20) y desplazamiento coherente (-80 %)', await waitFor(async () => (await page.locator('[role=progressbar]').first().getAttribute('aria-valuenow')) === '20' && (await page.locator('[role=progressbar] > div').first().evaluate((el) => el.style.transform)) === 'translateX(-80%)', { timeout: 5000 }))
      await page.screenshot({ path: path.join(SHOTS, '20-goal-detail.png'), fullPage: true })
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('inicio: módulo de objetivos con el progreso', (await page.getByTestId('goals-module').count()) === 1 && /Viaje e2e/.test(await page.getByTestId('goals-module').innerText()))
      check('inicio: módulo de próximos movimientos', (await page.getByTestId('upcoming-module').count()) === 1 && (await page.getByTestId('upcoming-list').count()) === 1)
      await page.goto(APP + '/settings')
      check('Ajustes enlaza con Presupuestos, Objetivos y Recurrentes', (await page.getByRole('link', { name: /Presupuestos/ }).count()) === 1 && (await page.getByRole('link', { name: /Objetivos/ }).count()) === 1 && (await page.getByRole('link', { name: /Recurrentes/ }).count()) === 1)

      // --- migración sin aplicar: la app sigue viva y avisa
      mock.state.failRpc = ['materialize_recurring', 'balance_forecast', 'budget_status']
      await page.goto(APP + '/calendar')
      check('sin migración: el calendario avisa en vez de romperse', /Falta aplicar la migración de la Fase 5/.test(await bodyText()))
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('sin migración: el inicio sigue funcionando y avisa en el módulo', /Mis cuentas|Patrimonio/i.test(await page.locator('main').innerText()) && /No se pudo cargar la planificación/.test(await page.getByTestId('upcoming-module').innerText()))
      mock.state.failRpc = []

      // --- modo oscuro
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto(APP + '/calendar')
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: path.join(SHOTS, '21-calendar-dark.png'), fullPage: true })
      await page.goto(APP + '/budgets')
      await page.screenshot({ path: path.join(SHOTS, '22-budgets-dark.png'), fullPage: true })
      await page.emulateMedia({ colorScheme: 'light' })
    }

    console.log('\n[16] Ajustes v0.5.1 · inicio sencillo y pantalla Patrimonio (saldo total, cuentas, «Añadir»)')
    {
      const todayM = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' })
      const fmtEur = (c) => (c / 100).toFixed(2).replace('.', ',')
      const r2 = (n) => Math.round(n * 100) / 100
      const nb = (t) => t.replace(/\u00a0/g, ' ')
      // un layout guardado con el inicio antiguo (sin «Gastado hoy») pasa al sencillo
      mock.state.dashboardPrefs.layout = ['net_worth', 'accounts', 'monthly_summary', 'investments', 'upcoming', 'goals', 'recent_transactions'].map((id) => ({ id, visible: true }))
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('inicio sencillo: solo patrimonio, gastado hoy y actividad reciente', (await page.locator('#nw-title').count()) === 1 && (await page.getByTestId('spent-today').count()) === 1 && (await page.locator('#recent-title').count()) === 1 && (await page.locator('#accounts-title, #summary-title, #upcoming-title, #goals-title').count()) === 0)
      const heroTxt = nb(await page.locator('#nw-title').locator('xpath=..').innerText())
      check('patrimonio neto en grande, sin activos/pasivos ni gráfica en el inicio', !/Pasivos|Activos/.test(heroTxt) && (await page.locator('#nw-title').locator('xpath=..').locator('svg[role="img"]').count()) === 0)
      const spentExpected = mock.state.transactions.filter((t) => t.status === 'posted' && t.type === 'expense' && t.occurred_on === todayM).reduce((q, t) => q + Math.round(t.amount * 100), 0)
      const spentTxt = nb(await page.getByTestId('spent-today-amount').innerText())
      check(`«Gastado hoy» = suma de los gastos realizados hoy (${fmtEur(spentExpected)} €)`, spentTxt.includes(fmtEur(spentExpected)) && spentExpected > 0, spentTxt)
      // un traspaso grande hoy NO cuenta como gasto
      await rpcPost('create_transfer', { p_id: require('node:crypto').randomUUID(), p_from_account_id: mock.state.accounts[0].id, p_to_account_id: mock.state.accounts[1].id, p_amount: '300', p_occurred_on: todayM, p_description: 'Traspaso hoy e2e', p_notes: null })
      await page.reload()
      await page.waitForLoadState('networkidle')
      check('los traspasos no cuentan como gasto de hoy', nb(await page.getByTestId('spent-today-amount').innerText()).includes(fmtEur(spentExpected)))
      await page.screenshot({ path: path.join(SHOTS, '23-home-simple.png'), fullPage: true })
      await page.getByRole('button', { name: 'Ocultar saldos' }).click()
      check('ocultar saldos también enmascara «Gastado hoy»', /••••••/.test(await page.getByTestId('spent-today-amount').innerText()))
      await page.getByRole('button', { name: 'Mostrar saldos' }).click()
      await page.goto(APP + '/customize')
      check('Personalizar sigue ofreciendo los módulos ocultos (cuentas, resumen, objetivos…)', (await page.getByRole('checkbox', { name: /Mis cuentas/ }).count()) === 1 && !(await page.getByRole('checkbox', { name: /Mis cuentas/ }).isChecked()) && (await page.getByRole('checkbox', { name: /Gastado hoy/ }).isChecked()))

      // --- Patrimonio
      await page.goto(APP + '/wealth')
      await page.waitForLoadState('networkidle')
      const counted = mock.state.accounts.filter((a) => !a.is_archived && a.include_in_net_worth && a.currency === 'EUR')
      const sumCents = counted.reduce((q, a) => q + Math.round(mock.state.transactions.filter((t) => t.account_id === a.id && t.status === 'posted' && t.occurred_on >= a.initial_balance_date).reduce((x, t) => x + (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : t.transfer_direction === 'in' ? t.amount : -t.amount), a.initial_balance) * 100), 0)
      const totalTxt = nb(await page.getByTestId('wealth-total').innerText())
      check(`primera tarjeta: «Saldo total» = suma de cuentas (${fmtEur(sumCents)} €)`, /Saldo total/.test(totalTxt) && totalTxt.includes(fmtEur(sumCents)), totalTxt)
      const cards = page.getByTestId('wealth-carousel').locator('a[href^="/accounts/"]').filter({ hasNot: page.locator('text=Nueva') })
      const accountLinks = await page.getByTestId('wealth-carousel').locator('a[href^="/accounts/"]:not([href="/accounts/new"]):not([href="/accounts"])').count()
      check('a la derecha, una tarjeta por cuenta activa', accountLinks === mock.state.accounts.filter((a) => !a.is_archived).length, String(accountLinks))
      const firstCard = page.getByTestId('wealth-carousel').locator('a[href^="/accounts/"]:not([href="/accounts/new"]):not([href="/accounts"])').first()
      const box1 = await page.getByTestId('wealth-total').boundingBox()
      const box2 = await firstCard.boundingBox()
      check('el saldo total va primero y las cuentas se deslizan a su derecha', box2.x > box1.x + box1.width - 1 && Math.abs(box2.y - box1.y) < 40)
      check('Patrimonio muestra además el patrimonio neto con activos/pasivos y gráfica', (await page.locator('#nw-title').count()) === 1 && /Pasivos/.test(await page.locator('main').innerText()) && (await page.locator('svg[role="img"]').count()) >= 1)
      await page.screenshot({ path: path.join(SHOTS, '24-wealth.png'), fullPage: true })
      void cards

      // --- «Añadir»
      await page.getByRole('button', { name: 'Añadir' }).click()
      const dlg = page.getByRole('dialog')
      check('«Añadir» abre la hoja con las opciones de cuenta', await dlg.isVisible() && (await dlg.getByTestId('add-menu').locator('a').count()) === 7)
      const dtxt = await dlg.innerText()
      check('hipoteca/préstamo e inversión ya son enlaces reales (/debts/new, /investments/new) y no quedan «Fase 6»', /Hipoteca o préstamo/.test(dtxt) && /Inversión/.test(dtxt) && (await dlg.getByText('Fase 6', { exact: true }).count()) === 0 && (await dlg.locator('a[href="/debts/new"]').count()) === 1 && (await dlg.locator('a[href="/investments/new"]').count()) === 1)
      await page.screenshot({ path: path.join(SHOTS, '25-wealth-add.png') })
      await page.keyboard.press('Escape')
      check('Esc cierra la hoja', await waitFor(async () => !(await dlg.isVisible())))
      await page.getByRole('button', { name: 'Añadir' }).click()
      await dlg.getByRole('link', { name: /Cuenta de ahorro/ }).click()
      await page.waitForURL(/\/accounts\/new\?type=savings/)
      check('elegir «Cuenta de ahorro» abre el alta con ese tipo ya seleccionado', (await page.locator('#type').inputValue()) === 'savings')
      await page.goto(APP + '/accounts/new?type=hack')
      check('un tipo inválido en la URL se ignora (por defecto: cuenta corriente)', (await page.locator('#type').inputValue()) === 'checking')
    }

    console.log('\n[17] Fase 6 · deudas, inversiones, cotizaciones y patrimonio')
    {
      await page.emulateMedia({ colorScheme: 'light' })
      const r2 = (n) => Math.round(n * 100) / 100
      const nb = (t) => t.replace(/\u00a0/g, ' ')
      const mainText = async () => nb(await page.locator('main').innerText())
      const todayMadrid = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' })
      const bbva = mock.state.accounts.find((a) => a.name === 'BBVA Principal')
      const bal = async (id) => (await (await fetch('http://127.0.0.1:54321/rest/v1/account_balances')).json()).find((b) => b.account_id === id).balance
      const nw = async () => (await rpcPost('net_worth_history', { p_today: todayMadrid, p_months: 2 })).find((r) => r.is_current)
      const fullLayout = () => { mock.state.dashboardPrefs.layout = ['net_worth', 'spent_today', 'accounts', 'monthly_summary', 'investments', 'upcoming', 'goals', 'recent_transactions'].map((id) => ({ id, visible: true })) }
      fullLayout()

      // --- Sin migración: mensajes claros y la app no se rompe
      mock.state.failTables = ['debts', 'debt_payments', 'instruments', 'investment_trades', 'investment_prices']
      mock.state.failRpc = ['instrument_valuation']
      await page.goto(APP + '/debts')
      check('sin migración 0006, /debts avisa con claridad', /Falta aplicar la migración de la Fase 6/.test(await mainText()))
      await page.goto(APP + '/investments')
      check('sin migración 0006, /investments avisa con claridad', /Falta aplicar la migración de la Fase 6/.test(await mainText()))
      await page.goto(APP + '/wealth')
      check('sin migración 0006, Patrimonio sigue funcionando (carrusel y neto)', (await page.getByTestId('wealth-carousel').count()) === 1 && (await page.locator('#nw-title').count()) === 1)
      await page.goto(APP + '/')
      check('sin migración 0006, el inicio sigue cargando', (await page.getByTestId('mod-investments').count()) === 1 || (await page.locator('main').innerText()).length > 50)
      mock.state.failTables = []
      mock.state.failRpc = []
      fullLayout()

      // --- Deudas
      await page.goto(APP + '/debts')
      check('sin deudas: estado vacío con acción', /Sin deudas/.test(await mainText()))
      const bbva0 = await bal(bbva.id)
      const nw0 = await nw()
      await page.goto(APP + '/debts/new')
      await page.locator('#creditor').fill('Préstamo coche')
      await page.locator('#initialPrincipal').fill('10.000,00')
      await page.locator('#outstanding').fill('8.000,00')
      await page.locator('#interestRate').fill('3,6')
      await page.locator('#paymentAmount').fill('500')
      await page.locator('#nextDueOn').fill('2027-01-15')
      await page.locator('#paymentAccountId').selectOption({ label: 'BBVA Principal' })
      await page.getByRole('button', { name: 'Guardar deuda' }).click()
      await page.waitForURL(/\/debts\/[0-9a-f-]{36}\?saved=1/)
      const debtUrl = page.url().split('?')[0]
      const debt = mock.state.debts[0]
      check('crear deuda: capital pendiente 8.000,00 €', /8000,00 €/.test(nb(await page.getByTestId('debt-outstanding').innerText())))
      const debtAcc = mock.state.accounts.find((a) => a.id === debt.account_id)
      check('la deuda es una cuenta oculta con saldo negativo (−capital pendiente)', debtAcc.is_debt === true && (await bal(debtAcc.id)) === -8000)
      const nw1 = await nw()
      check('la deuda RESTA del patrimonio neto (pasivos +8.000)', r2(nw1.liabilities - nw0.liabilities) === 8000 && r2((nw1.assets - nw1.liabilities) - (nw0.assets - nw0.liabilities)) === -8000)
      await page.goto(APP + '/accounts')
      check('la cuenta de deuda NO aparece en el listado de cuentas', !/Préstamo coche/.test(await mainText()))
      await page.goto(APP + '/add')
      check('la cuenta de deuda NO aparece al registrar movimientos', (await page.locator('select option', { hasText: 'Préstamo coche' }).count()) === 0)
      await page.goto(APP + '/wealth')
      check('Patrimonio: carrusel sin la deuda y módulo Deudas con el pendiente', !/Préstamo coche/.test(await page.getByTestId('wealth-carousel').innerText()) && /8000,00 €/.test(nb(await page.getByTestId('mod-debts').innerText())))

      await page.goto(debtUrl)
      check('el interés sugerido se calcula con el tipo (8.000 × 3,6 % / 12 = 24,00)', (await page.locator('#p-interest').inputValue()) === '24,00')
      check('el cuadro de amortización estimado y los intereses estimados se muestran', (await page.getByTestId('schedule-table').count()) === 1 && /€/.test(await page.getByTestId('debt-est-interest').innerText()))
      await page.locator('#p-principal').fill('450')
      await page.getByRole('button', { name: 'Registrar pago' }).click()
      await page.waitForURL(/paid=1/)
      check('pago regular: capital pendiente 7.550,00 €', /7550,00 €/.test(nb(await page.getByTestId('debt-outstanding').innerText())))
      check('intereses pagados = 24,00 €', /24,00 €/.test(nb(await page.getByTestId('debt-interest-paid').innerText())))
      check('la cuenta de pago baja capital + intereses (474)', Math.abs((await bal(bbva.id)) - (bbva0 - 474)) < 0.001)
      const interestTx = mock.state.transactions.filter((t) => t.description === 'Intereses · Préstamo coche')
      const capitalLegs = mock.state.transactions.filter((t) => t.type === 'transfer' && t.description === 'Capital · Préstamo coche')
      check('el capital es un traspaso (2 patas) y los intereses un único gasto', capitalLegs.length === 2 && interestTx.length === 1 && interestTx[0].type === 'expense' && interestTx[0].amount === 24)
      const nw2 = await nw()
      check('el patrimonio solo baja por los intereses (24)', Math.round((nw2.assets - nw2.liabilities - (nw0.assets - nw0.liabilities) + 8000) * 100) / 100 === -24, JSON.stringify([nw0, nw2]))
      check('una cuota regular adelanta la próxima cuota (15 feb 2027)', mock.state.debts[0].next_due_on === '2027-02-15')
      check('la evolución del capital pendiente se dibuja', (await page.getByTestId('capital-chart').count()) === 1)

      await page.locator('#p-kind').selectOption('extra')
      await page.locator('#p-principal').fill('1000')
      await page.getByRole('button', { name: 'Registrar pago' }).click()
      await waitFor(() => mock.state.debtPayments.length === 2)
      await page.goto(debtUrl)
      check('amortización extraordinaria: pendiente 6.550,00 € y próxima cuota sin cambios', /6550,00 €/.test(nb(await page.getByTestId('debt-outstanding').innerText())) && mock.state.debts[0].next_due_on === '2027-02-15')
      await page.locator('#p-principal').fill('99999')
      await page.getByRole('button', { name: 'Registrar pago' }).click()
      check('amortizar más del pendiente se rechaza con mensaje claro', await waitFor(async () => /supera el capital pendiente/.test(await mainText())))
      await page.getByRole('button', { name: 'Archivar deuda (liquidada)' }).click()
      check('archivar con capital pendiente se rechaza', await waitFor(async () => /Solo se puede archivar una deuda liquidada/.test(await mainText())))
      await page.goto(debtUrl)
      check('historial: 2 pagos', (await page.getByTestId('payment-list').locator('li').count()) === 2)
      await page.screenshot({ path: path.join(SHOTS, '26-debt-detail.png'), fullPage: true })
      await page.getByTestId('payment-list').locator('li').first().getByRole('button', { name: 'Borrar pago' }).click()
      await waitFor(() => mock.state.debtPayments.length === 1)
      await page.goto(debtUrl)
      check('borrar un pago restaura capital pendiente y saldo de la cuenta', /7550,00 €/.test(nb(await page.getByTestId('debt-outstanding').innerText())) && Math.abs((await bal(bbva.id)) - (bbva0 - 474)) < 0.001)
      await page.goto(APP + '/debts')
      check('lista de deudas: total pendiente y próximos pagos', /7550,00 €/.test(nb(await page.getByTestId('debts-total').innerText())) && (await page.getByTestId('debts-upcoming').locator('li').count()) === 1)
      await page.screenshot({ path: path.join(SHOTS, '27-debts.png'), fullPage: true })

      // --- Inversiones: alta de activos
      await page.goto(APP + '/investments')
      check('sin inversiones: estado vacío y estado de proveedores (Twelve Data con clave)', /Sin inversiones/.test(await mainText()) && /Twelve Data: clave configurada/.test(await page.getByTestId('provider-status').innerText()))
      const addInstrument = async (f) => {
        await page.goto(APP + '/investments/new')
        await page.locator('#kind').selectOption(f.kind)
        await page.locator('#name').fill(f.name)
        await page.locator('#symbol').fill(f.symbol)
        if (f.isin) await page.locator('#isin').fill(f.isin)
        await page.locator('#currency').fill(f.currency || 'EUR')
        await page.locator('#provider').selectOption(f.provider)
        if (f.externalId) await page.locator('#externalId').fill(f.externalId)
        await page.getByRole('button', { name: 'Guardar activo' }).click()
        await page.waitForURL(/\/investments\/[0-9a-f-]{36}\?saved=1/)
        return page.url().split('?')[0]
      }
      const btcUrl = await addInstrument({ kind: 'crypto', name: 'Bitcoin', symbol: 'BTC', provider: 'coingecko', externalId: 'bitcoin' })
      const aaplUrl = await addInstrument({ kind: 'stock', name: 'Apple', symbol: 'AAPL', currency: 'USD', provider: 'twelvedata', externalId: 'AAPL:NASDAQ' })
      const fundUrl = await addInstrument({ kind: 'fund', name: 'Vanguard Global', symbol: 'VGL', isin: 'IE00B4L5Y983', provider: 'manual' })
      check('3 activos creados (cripto CoinGecko, acción Twelve Data, fondo manual)', mock.state.instruments.length === 3)
      await page.goto(APP + '/investments/new')
      await page.locator('#kind').selectOption('fund')
      check('para un fondo solo se ofrece precio manual (no se simulan cotizaciones)', (await page.locator('#provider option').count()) === 1)
      await page.locator('#kind').selectOption('crypto')
      check('para cripto se ofrece CoinGecko o manual', (await page.locator('#provider option').allInnerTexts()).join('|') === 'Manual|CoinGecko')
      await page.goto(APP + '/investments/new')
      await page.locator('#name').fill('Duplicado'); await page.locator('#symbol').fill('btc'); await page.locator('#kind').selectOption('crypto')
      await page.getByRole('button', { name: 'Guardar activo' }).click()
      check('un símbolo repetido del mismo tipo se rechaza', await waitFor(async () => /Ya existe uno igual/.test(await mainText())))

      // --- Operaciones
      const trade = async (url, t) => {
        await page.goto(url)
        await page.locator('#t-side').selectOption(t.side || 'buy')
        await page.locator('#t-qty').fill(t.qty)
        await page.locator('#t-price').fill(t.price)
        if (t.fee) await page.locator('#t-fee').fill(t.fee)
        if (t.fx) await page.locator('#t-fx').fill(t.fx)
        if (t.account) await page.locator('#t-account').selectOption({ label: t.account })
        await page.getByRole('button', { name: /Registrar (compra|venta)/ }).click()
        await page.waitForURL(/traded=1|error=/, { timeout: 8000 }).catch(() => {})
      }
      const cashBefore = await bal(bbva.id)
      const nwBefore = await nw()
      await trade(btcUrl, { qty: '0,1', price: '80000', fee: '5', account: 'BBVA Principal' })
      check('compra con cuenta: el efectivo baja importe + comisión (8.005)', Math.abs((await bal(bbva.id)) - (cashBefore - 8005)) < 0.001)
      const nwAfterBuy = await nw()
      check('comprar NO reduce el patrimonio salvo la comisión (regla 13)', Math.round(((nwAfterBuy.assets - nwAfterBuy.liabilities) - (nwBefore.assets - nwBefore.liabilities)) * 100) / 100 === -5, JSON.stringify([nwBefore, nwAfterBuy]))
      check('la compra no es un gasto ni un movimiento', !mock.state.transactions.some((t) => /Bitcoin|BTC/.test(t.description)))
      await trade(aaplUrl, { qty: '10', price: '200', fx: '0,8' })
      await trade(fundUrl, { qty: '20', price: '50' })
      check('3 operaciones guardadas', mock.state.trades.length === 3)
      await page.goto(btcUrl)
      check('el precio inicial es el de la última operación y se indica su origen', /precio de tu última operación/.test(await page.getByTestId('pos-price-info').innerText()))
      await trade(btcUrl, { side: 'sell', qty: '5', price: '1' })
      check('vender más de lo que tienes se rechaza', await waitFor(async () => /No tienes tantas unidades/.test(await mainText())))

      // --- Fondo: precio manual
      await page.goto(fundUrl)
      await page.locator('#pr-price').fill('55')
      await page.getByRole('button', { name: 'Guardar precio' }).click()
      await waitFor(() => mock.state.prices.some((p) => p.source === 'manual'))
      await page.goto(fundUrl)
      check('fondo: valor = 20 × 55 = 1.100,00 € con la fecha del precio', /1100,00 €/.test(nb(await page.getByTestId('pos-value').innerText())) && /Manual/.test(await page.getByTestId('pos-price-info').innerText()))
      check('fondo: precio medio 50 y rentabilidad latente +100,00 € (+10,00 %)', /\+100,00 € \(\+10,00 %\)/.test(nb(await page.getByTestId('pos-unrealized').innerText())))
      await trade(fundUrl, { side: 'sell', qty: '5', price: '60', fee: '1' })
      await page.goto(fundUrl)
      check('venta parcial: ganancia realizada FIFO = 300 − 1 − 250 = 49,00 €', /49,00 €/.test(nb(await page.getByTestId('pos-realized').innerText())))
      check('quedan 15 unidades', /^15$/.test((await page.getByTestId('pos-qty').innerText()).trim()))

      // --- Actualización de cotizaciones (proveedores simulados en local)
      await page.goto(APP + '/investments')
      await page.getByTestId('refresh-quotes').click()
      check('refrescar: informa de cotizaciones y de divisas actualizadas', await waitFor(async () => /Cotizaciones actualizadas: 2 · cambios de divisa: 1/.test(nb(await page.getByTestId('refresh-report').innerText()).replace(/\s+/g, ' '))))
      check('se guardaron precios de CoinGecko y Twelve Data y el tipo EUR/USD (1/1,25 = 0,8)', mock.state.prices.some((p) => p.source === 'coingecko' && p.price === 90000) && mock.state.prices.some((p) => p.source === 'twelvedata' && p.price === 250) && mock.state.fxRates.some((f) => f.currency === 'USD' && f.rate === 0.8))
      check('Twelve Data se llamó con la clave en la cabecera Authorization (no en la URL)', quotes.requests.some((r) => r.path === '/td/quote' && r.authorization === 'apikey td-secret-test-key' && !r.search.includes('secret') && r.search.includes('exchange=NASDAQ')))
      await page.reload()
      const invText = await mainText()
      const expectedValue = 9000 + 2000 + 15 * 60 // el fondo toma el precio de la última operación (venta a 60) por ser la más reciente
      const fmt = (n) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
      check(`cartera: valor total ${fmt(expectedValue)}`, invText.includes(fmt(expectedValue)), invText.slice(0, 400))
      const invested = 8005 + 1600 + 15 * 50 // coste de lo que sigue en cartera (FIFO)
      check(`cartera: capital invertido ${fmt(invested)} y rentabilidad latente`, nb(await page.getByTestId('inv-invested').innerText()).includes(fmt(invested)) && /\+/.test(await page.getByTestId('inv-unrealized').innerText()))
      check('distribución por tipo (cripto/acción/fondo)', (await page.getByTestId('inv-distribution').locator('li').count()) === 3)
      check('cada posición muestra la fecha de su cotización', (await page.getByTestId('position-list').getByText(/Precio del/).count()) === 3)
      await page.screenshot({ path: path.join(SHOTS, '28-investments.png'), fullPage: true })
      const nwInv = await nw()
      check('el patrimonio incluye las inversiones valoradas al último precio', Math.abs(nwInv.investments - expectedValue) < 0.01)
      await page.goto(APP + '/')
      await page.waitForLoadState('networkidle')
      check('inicio: el módulo Inversiones muestra el valor real', nb(await page.getByTestId('mod-investments').first().innerText()).includes(fmt(expectedValue)))
      await page.goto(APP + '/wealth')
      await page.waitForLoadState('networkidle')
      check('Patrimonio: módulos Inversiones y Deudas', nb(await page.getByTestId('mod-investments').first().innerText()).includes(fmt(expectedValue)) && (await page.getByTestId('mod-debts').count()) === 1)
      check('la página no contiene la clave del proveedor', !(await page.content()).includes('td-secret-test-key'))

      // --- Cotización no disponible: se mantiene el último precio y se marca desactualizado
      quotes.fail = true
      const old = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString()
      for (const p of mock.state.prices.filter((x) => x.source === 'coingecko')) p.as_of = old
      for (const p of mock.state.prices.filter((x) => x.instrument_id === mock.state.instruments.find((i) => i.symbol === 'BTC').id && x.source === 'trade')) p.as_of = old
      await page.goto(APP + '/investments')
      await page.getByTestId('refresh-quotes').click()
      check('si el proveedor falla se avisa y se conserva el último precio conocido', await waitFor(async () => /Se mantiene el último precio conocido/.test(await page.getByTestId('refresh-report').innerText())))
      await page.reload()
      check('la cripto con precio de hace 3 días aparece «desactualizado»', (await page.getByTestId('stale-badge').count()) >= 1 && nb(await page.locator('main').innerText()).includes(fmt(expectedValue)))
      quotes.fail = false

      // --- Borrados y reversibilidad
      await page.goto(btcUrl)
      await page.getByRole('button', { name: 'Borrar operación' }).first().click()
      await page.waitForURL(/trade_deleted=1/)
      check('borrar la compra devuelve el efectivo a la cuenta', Math.abs((await bal(bbva.id)) - cashBefore) < 0.001)
      await page.getByRole('button', { name: 'Eliminar activo' }).click()
      await page.getByRole('button', { name: 'Sí, borrar' }).click()
      await page.waitForURL(/\/investments\?deleted=1/)
      check('eliminar un activo borra sus operaciones y precios', mock.state.instruments.length === 2 && !mock.state.trades.some((t) => !mock.state.instruments.some((i) => i.id === t.instrument_id)))
      await page.goto(debtUrl)
      await page.getByRole('button', { name: 'Eliminar deuda' }).click()
      await page.getByRole('button', { name: 'Sí, borrar' }).click()
      await page.waitForURL(/\/debts\?deleted=1/)
      check('eliminar la deuda borra la cuenta oculta, pagos, traspasos e intereses', mock.state.debts.length === 0 && !mock.state.accounts.some((a) => a.is_debt) && !mock.state.transactions.some((t) => /Préstamo coche/.test(t.description)) && Math.abs((await bal(bbva.id)) - (bbva0 - 0)) < 0.001)

      // --- Ajustes
      await page.goto(APP + '/settings')
      check('Ajustes enlaza con Inversiones y Deudas y muestra v0.6 · Fase 6', (await page.locator('a[href="/investments"]').count()) === 1 && (await page.locator('a[href="/debts"]').count()) === 1 && /v0.7.0 · Fase 7/.test(await page.locator('main').innerText()))
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto(APP + '/investments')
      await page.screenshot({ path: path.join(SHOTS, '29-investments-dark.png'), fullPage: true })
      await page.emulateMedia({ colorScheme: 'light' })
    }

    console.log('\n[18] Motion · conteo de cifras (movimiento normal) y ocultar/mostrar')
    {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const tabA = await context.newPage()
      await tabA.emulateMedia({ reducedMotion: 'no-preference' })
      await tabA.goto(APP + '/')
      await tabA.waitForLoadState('networkidle')
      const heroSel = '#nw-title >> xpath=.. >> .tabular-nums'
      await tabA.locator(heroSel).first().waitFor()
      const before = (await tabA.locator(heroSel).first().innerText()).trim()
      // otra pestaña registra un gasto grande; la A refresca sus datos del servidor
      const tabB = await context.newPage()
      await tabB.goto(APP + '/add')
      await tabB.waitForLoadState('networkidle')
      await tabB.locator('#amount').fill('777,77')
      await tabB.getByRole('button', { name: /Restaurantes/ }).click()
      await tabB.locator('#description').fill('Motion check')
      await tabB.getByRole('button', { name: 'Guardar gasto' }).click()
      await waitFor(() => mock.state.transactions.some((t) => t.description === 'Motion check'))
      await tabB.close()
      await tabA.evaluate(() => {
        window.__samples = []
        const el = document.querySelector('#nw-title').parentElement.querySelector('.tabular-nums')
        const t0 = performance.now()
        const loop = () => { window.__samples.push(el.firstChild.nodeValue); if (performance.now() - t0 < 1500) requestAnimationFrame(loop) }
        requestAnimationFrame(loop)
        window.next.router.refresh()
      })
      await sleep(1700)
      const samples = await tabA.evaluate(() => window.__samples)
      const distinct = [...new Set(samples)]
      const finalTxt = (await tabA.locator(heroSel).first().innerText()).trim()
      check('el patrimonio cambia tras el gasto', finalTxt !== before, `${before} → ${finalTxt}`)
      check('el conteo pasa por valores intermedios (no salta)', distinct.length >= 4, `${distinct.length} valores distintos`)
      check('el valor final es el real del servidor', finalTxt === distinct[distinct.length - 1] && !!finalTxt)
      // el último texto debe ser el real: coincide con un render nuevo de la misma página
      await tabA.reload()
      await tabA.waitForLoadState('networkidle')
      check('el valor final animado == valor de una carga nueva', (await tabA.locator(heroSel).first().innerText()).trim() === finalTxt)
      // ocultar / mostrar: aparece la clase de fundido solo al conmutar
      check('sin conmutar no hay fundido', (await tabA.locator('.animate-fade').count()) === 0)
      await tabA.getByRole('button', { name: 'Ocultar saldos' }).click()
      check('al ocultar hay fundido y se oculta la cifra', (await tabA.locator('.animate-fade').count()) > 0 && /••••••/.test(await tabA.locator('main').innerText()))
      await tabA.getByRole('button', { name: 'Mostrar saldos' }).click()
      await waitFor(() => mock.state.preferences.hide_balances === false)
      await tabA.close()
      await page.emulateMedia({ reducedMotion: 'reduce' })
    }

    console.log('\n[19] Fase 7 · informes, cierre mensual, exportaciones y copia de seguridad')
    {
      const { unzipSync, strFromU8 } = require('fflate')
      const crypto = require('node:crypto')
      const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' })
      const month = todayIso.slice(0, 7)
      const norm = (t) => String(t).replace(/\s/g, '')
      const eur = (c, signed = false) => norm(new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', signDisplay: signed ? 'exceptZero' : 'auto' }).format(c / 100))
      const okAcc = new Set(mock.state.accounts.filter((a) => a.include_in_net_worth !== false && a.is_debt !== true).map((a) => a.id))
      const inMonth = mock.state.transactions.filter((t) => t.status === 'posted' && (t.type === 'income' || t.type === 'expense') && t.occurred_on.startsWith(month) && okAcc.has(t.account_id))
      const sumC = (type) => Math.round(inMonth.filter((t) => t.type === type).reduce((a, t) => a + Number(t.amount) * 100, 0))
      const inc = sumC('income'), exp = sumC('expense')
      check('hay movimientos del mes para el informe', inMonth.length > 0 && exp > 0, `${inMonth.length} mov.`)

      // ---- Informe mensual
      await page.goto(APP + '/reports')
      await page.waitForLoadState('networkidle')
      await page.getByTestId('report-expense').first().waitFor()
      check('informe: gastos del mes = suma real de los movimientos', norm(await page.getByTestId('report-expense').innerText()) === eur(exp), `${await page.getByTestId('report-expense').innerText()} vs ${eur(exp)}`)
      check('informe: ingresos del mes = suma real', norm(await page.getByTestId('report-income').innerText()) === eur(inc))
      check('informe: balance = ingresos − gastos', norm(await page.getByTestId('report-balance').innerText()) === eur(inc - exp, true))
      const rate = await page.getByTestId('report-savings').innerText()
      check('informe: tasa de ahorro coherente', inc > 0 ? /%/.test(rate) : rate.trim() === '—', rate)
      check('informe: hay gastos por categoría', (await page.locator('[data-testid=report-expense-cats] li').count()) >= 1)
      check('informe: sección de evolución del patrimonio', (await page.getByRole('heading', { name: /Evolución del patrimonio/ }).count()) + (await page.getByText('Evolución del patrimonio').count()) >= 1)
      await page.screenshot({ path: path.join(SHOTS, '30-report-month.png'), fullPage: true })
      // navegación: periodo anterior y otros tipos
      const label0 = await page.getByTestId('report-period').innerText()
      await page.getByRole('link', { name: 'Periodo anterior' }).click()
      await page.waitForURL(/period=month&date=/)
      check('informe: el periodo anterior cambia la etiqueta', (await page.getByTestId('report-period').innerText()) !== label0)
      await page.getByRole('link', { name: 'Año', exact: true }).click()
      await page.waitForURL(/period=year/)
      check('informe: vista anual', new RegExp(`^${month.slice(0, 4)}|\\b\\d{4}\\b`).test(await page.getByTestId('report-period').innerText()))
      await page.goto(APP + `/reports?period=custom&from=${month}-01&to=${todayIso}`)
      await page.waitForLoadState('networkidle')
      check('informe: rango personalizado respeta las fechas', norm(await page.getByTestId('report-expense').innerText()) === eur(exp))
      await page.goto(APP + '/reports?period=month&date=1999-01-15')
      await page.waitForLoadState('networkidle')
      check('informe: periodo sin datos muestra estado vacío, no errores', (await page.getByText('Sin movimientos en este periodo').count()) === 1)
      await page.goto(APP + '/reports?period=zzz&date=no-fecha&from=x')
      check('informe: parámetros basura no rompen la página', (await page.getByRole('heading', { name: 'Informes' }).count()) === 1)

      // ---- Cierre mensual
      await page.goto(APP + `/reports/close?month=${month}`)
      await page.waitForLoadState('networkidle')
      const incText = norm(await page.getByTestId('close-income').innerText())
      check('cierre: «han entrado» con el importe real', incText.includes(eur(inc)), incText)
      check('cierre: «has gastado» con el importe real', norm(await page.getByTestId('close-expense').innerText()).includes(eur(exp)))
      check('cierre: aviso de mes en curso', (await page.getByText('Mes en curso').count()) === 1)
      await page.screenshot({ path: path.join(SHOTS, '31-report-close.png'), fullPage: true })
      await page.goto(APP + '/reports/close?month=2999-13')
      check('cierre: mes inválido cae al mes actual sin romperse', (await page.getByTestId('close-highlights').count()) === 1)

      // ---- Ocultar saldos también en informes y frases del cierre
      await page.goto(APP + '/')
      await page.getByRole('button', { name: 'Ocultar saldos' }).click()
      await waitFor(() => mock.state.preferences.hide_balances === true)
      await page.goto(APP + '/reports')
      await page.waitForLoadState('networkidle')
      check('informe con saldos ocultos: sin importes', /••••••/.test(await page.getByTestId('report-expense').innerText()) && !/\d,\d\d/.test(await page.getByTestId('report-summary').innerText()))
      await page.goto(APP + `/reports/close?month=${month}`)
      await page.waitForLoadState('networkidle')
      check('cierre con saldos ocultos: las frases no muestran importes', !/\d[\d.,]*\s?€/.test(await page.getByTestId('close-highlights').innerText()) && /••••••/.test(await page.getByTestId('close-highlights').innerText()))
      await page.goto(APP + '/')
      await page.getByRole('button', { name: 'Mostrar saldos' }).click()
      await waitFor(() => mock.state.preferences.hide_balances === false)

      // ---- Exportaciones (descarga real con la sesión del navegador)
      await page.goto(APP + '/exports')
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: path.join(SHOTS, '32-exports.png'), fullPage: true })
      const get = (qs) => context.request.get(APP + '/api/export?' + qs, { maxRedirects: 0 })
      const allTx = mock.state.transactions.length
      let r = await get('kind=transactions&format=csv')
      let body = await r.text()
      check('CSV movimientos: 200, text/csv y adjunto con nombre', r.status() === 200 && /text\/csv/.test(r.headers()['content-type']) && /attachment; filename="obolos-movimientos-\d{4}-\d{2}-\d{2}\.csv"/.test(r.headers()['content-disposition']))
      check('CSV movimientos: BOM, cabecera y una fila por movimiento', body.charCodeAt(0) === 0xfeff && body.split('\r\n')[0].includes('Fecha;Tipo;Estado;Cuenta;Categoría;Importe') && body.trim().split('\r\n').length === allTx + 1, `${body.trim().split('\r\n').length - 1} vs ${allTx}`)
      check('CSV: sin caché', /no-store/.test(r.headers()['cache-control']))
      const acc0 = mock.state.accounts[0].id
      r = await get(`kind=transactions&format=csv&accounts=${acc0}`)
      check('CSV: filtro por cuenta', (await r.text()).trim().split('\r\n').length - 1 === mock.state.transactions.filter((t) => t.account_id === acc0).length)
      r = await get(`kind=transactions&format=csv&from=${todayIso}`)
      check('CSV: filtro por fecha (desde)', (await r.text()).trim().split('\r\n').length - 1 === mock.state.transactions.filter((t) => t.occurred_on >= todayIso).length)
      r = await get('kind=transactions&format=xlsx')
      let zip = unzipSync(new Uint8Array(await r.body()))
      check('Excel movimientos: .xlsx válido con hoja «Movimientos»', r.status() === 200 && /\.xlsx"/.test(r.headers()['content-disposition']) && strFromU8(zip['xl/workbook.xml']).includes('name="Movimientos"'))
      r = await get('kind=accounts&format=csv')
      check('CSV cuentas: una fila por cuenta (sin las ocultas de deuda)', (await r.text()).trim().split('\r\n').length - 1 === mock.state.accounts.filter((a) => a.is_debt !== true).length)
      r = await get('kind=debts&format=xlsx')
      zip = unzipSync(new Uint8Array(await r.body()))
      check('Excel deudas: hojas Deudas y Pagos', r.status() === 200 && /name="Deudas"/.test(strFromU8(zip['xl/workbook.xml'])) && /name="Pagos"/.test(strFromU8(zip['xl/workbook.xml'])))
      r = await get('kind=investments&format=xlsx')
      zip = unzipSync(new Uint8Array(await r.body()))
      check('Excel inversiones: hojas Posiciones y Operaciones', r.status() === 200 && /name="Posiciones"/.test(strFromU8(zip['xl/workbook.xml'])) && /name="Operaciones"/.test(strFromU8(zip['xl/workbook.xml'])))
      r = await get(`kind=report&format=xlsx&from=${month}-01&to=${todayIso}`)
      zip = unzipSync(new Uint8Array(await r.body()))
      const repXml = strFromU8(zip['xl/worksheets/sheet1.xml'])
      check('Excel informe: hoja «Informe» con el gasto real del mes', r.status() === 200 && /name="Informe"/.test(strFromU8(zip['xl/workbook.xml'])) && repXml.includes(`<v>${(exp / 100).toFixed(2)}</v>`))
      r = await get('kind=nope')
      check('parámetros no válidos → 400', r.status() === 400)
      r = await get('kind=transactions&from=2026-12-31&to=2026-01-01')
      check('rango invertido → 400', r.status() === 400)
      r = await get('kind=transactions&accounts=no-es-uuid')
      check('cuenta no válida → 400', r.status() === 400)
      const anon = await require('playwright').request.newContext()
      r = await anon.get(APP + '/api/export?kind=transactions&format=csv', { maxRedirects: 0 })
      check('sin sesión no se entrega ningún dato', r.status() !== 200 && !(await r.text()).includes('Fecha;Tipo'), `status ${r.status()}`)
      await anon.dispose()

      // ---- Copia de seguridad
      r = await get('kind=backup')
      const backupText = await r.text()
      const backup = JSON.parse(backupText)
      check('copia: JSON con formato, versión y recuentos reales', r.status() === 200 && backup.format === 'obolos-backup' && backup.version === 1 && backup.counts.transactions === mock.state.transactions.length && backup.counts.accounts === mock.state.accounts.length)
      check('copia: suma de comprobación correcta', crypto.createHash('sha256').update(JSON.stringify(backup.tables)).digest('hex') === backup.checksum)

      // ---- Restauración (UI): primero todo existe → no hay nada que añadir
      const upload = async (text) => {
        await page.goto(APP + '/exports')
        await page.waitForLoadState('networkidle')
        await page.getByTestId('restore-file').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(text) })
      }
      await upload(backupText)
      await page.getByTestId('restore-preview').waitFor({ timeout: 15000 })
      check('restaurar: el simulacro no modifica nada', mock.state.transactions.length === backup.counts.transactions)
      check('restaurar: «Restaurar» está desactivado hasta confirmar', await page.getByTestId('restore-apply').isDisabled())
      // ---- se borra un movimiento y se restaura: vuelve exactamente ese
      const victim = mock.state.transactions.find((t) => t.description === 'Motion check') || mock.state.transactions[mock.state.transactions.length - 1]
      mock.state.transactions.splice(mock.state.transactions.findIndex((t) => t.id === victim.id), 1)
      await upload(backupText)
      await page.getByTestId('restore-preview').waitFor({ timeout: 15000 })
      check('restaurar: el simulacro anuncia 1 movimiento por añadir y no lo añade aún', mock.state.transactions.every((t) => t.id !== victim.id) && /Movimientos[\s\S]*?\b1\b/.test(await page.getByTestId('restore-preview').innerText()))
      await page.getByTestId('restore-confirm').check()
      await page.getByTestId('restore-apply').click()
      await page.getByTestId('restore-done').waitFor({ timeout: 15000 })
      check('restaurar: el movimiento borrado vuelve, igual, y nada se duplica', mock.state.transactions.filter((t) => t.id === victim.id).length === 1 && mock.state.transactions.length === backup.counts.transactions)
      await page.screenshot({ path: path.join(SHOTS, '33-restore-done.png'), fullPage: true })
      // ---- archivo manipulado / ajeno → rechazo sin tocar nada
      const before = mock.state.transactions.length
      await upload(backupText.replace(/"amount":(\d)/, '"amount":9$1'))
      await page.getByTestId('restore-error').waitFor({ timeout: 15000 })
      check('restaurar: archivo manipulado rechazado (suma de comprobación) sin cambios', /suma de comprobación/.test(await page.getByTestId('restore-error').innerText()) && mock.state.transactions.length === before)
      await upload('{"hola": "mundo"}')
      await page.getByTestId('restore-error').waitFor({ timeout: 15000 })
      check('restaurar: archivo que no es una copia de Óbolos rechazado', /No es una copia de seguridad de Óbolos|formato/.test(await page.getByTestId('restore-error').innerText()))
    }

    console.log('\n[20] Cerrar sesión limpia el dispositivo')
    await page.goto(APP + '/settings')
    await page.waitForLoadState('networkidle')
    page.once('dialog', (d) => d.accept())
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await page.waitForURL('**/login', { timeout: 15000 }).catch(() => {})
    check('tras cerrar sesión se vuelve a /login', page.url().includes('/login'), page.url())
    const leftovers = await page.evaluate(
      () => new Promise((resolve) => {
        const open = indexedDB.open('nivora')
        open.onsuccess = () => {
          const db = open.result
          const names = [...db.objectStoreNames]
          const tx = db.transaction(names)
          const counts = {}
          let pending = names.length
          names.forEach((n) => { const c = tx.objectStore(n).count(); c.onsuccess = () => { counts[n] = c.result; if (--pending === 0) { db.close(); resolve(counts) } } })
        }
      }),
    )
    check('IndexedDB vaciada al cerrar sesión', Object.values(leftovers).every((n) => n === 0), JSON.stringify(leftovers))

    check('sin errores de JavaScript en consola durante todo el recorrido', consoleErrors.length === 0, '\n' + consoleErrors.join('\n'))
  } catch (e) {
    failures.push('EXCEPCIÓN: ' + e.message)
    console.log('  ✗ EXCEPCIÓN', e.stack)
    await page.screenshot({ path: path.join(SHOTS, 'error.png') }).catch(() => {})
  } finally {
    await browser.close()
    try { process.kill(-server.pid, 'SIGTERM') } catch {}
    await mock.close()
    quotesServer.close()
  }

  console.log(`\n${passed} comprobaciones correctas, ${failures.length} fallidas`)
  if (failures.length) {
    console.log('Fallos:\n - ' + failures.join('\n - '))
    console.log('\n--- log del servidor (cola) ---\n' + serverLog.split('\n').slice(-25).join('\n'))
    process.exit(1)
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
