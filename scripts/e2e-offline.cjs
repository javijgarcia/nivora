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
const { startMock } = require('./mock-supabase.cjs')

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
  const server = spawn('npx', ['next', 'start', '-p', String(APP_PORT)], {
    env: { ...process.env, NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'mock-key', NEXT_PUBLIC_SITE_URL: APP, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', NEXT_TELEMETRY_DISABLED: '1' },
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
  const context = await browser.newContext({ ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'allow', colorScheme: 'light' })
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
    check('calendario muestra honestamente "Fase 5" (sin datos falsos)', await page.getByText('Disponible en la Fase 5').isVisible())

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
    await page.locator('#name').fill('BBVA Principal')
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
    await page.goto(APP + '/')
    await page.waitForLoadState('networkidle')
    const hero = page.locator('#nw-title').locator('xpath=..')
    let heroText = (await hero.innerText()).replace(/\u00a0/g, ' ')
    check('patrimonio neto = activos − pasivos, calculado desde la BD', heroText.includes(eur(nowNw.net)) && nowNw.net === nowNw.assets - nowNw.liab, heroText.slice(0, 200))
    check('muestra activos y pasivos', heroText.includes(eur(nowNw.assets)) && new RegExp('Pasivos\\s*' + eur(nowNw.liab)).test(heroText.replace(/\n/g, ' ')))
    const delta = nowNw.net - prevNw.net
    check('variación respecto al mes anterior (importe y %)', heroText.includes(eur(Math.abs(delta))) && heroText.includes(pct.format((delta / Math.abs(prevNw.net)) * 100) + ' %') && /respecto al mes anterior/.test(heroText), `esperado ${eur(delta)} · ${heroText.slice(0, 300)}`)
    const nwSvg = hero.locator('svg[role="img"]')
    check('gráfica de evolución del patrimonio (12 meses) con descripción accesible', /Evolución del patrimonio neto/.test((await nwSvg.getAttribute('aria-label')) || ''))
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
    check('los módulos futuros son honestos (Fase 5/6, sin cifras)', (await page.getByText('Fase 6', { exact: true }).isVisible()) && (await page.getByText('Fase 5', { exact: true }).first().isVisible()))
    await page.mouse.move(0, 0)

    // Ocultar saldos también protege las gráficas
    await page.getByRole('button', { name: 'Ocultar saldos' }).click()
    await sleep(300)
    const hiddenHome = (await page.locator('main').innerText()).replace(/\u00a0/g, ' ')
    check('ocultar saldos: ningún importe (patrimonio, activos, resumen) en pantalla', !hiddenHome.includes(eur(nowNw.net)) && !hiddenHome.includes(eur(mIncome)) && !hiddenHome.includes(eur(mExpense)), hiddenHome.slice(0, 300))
    const svgTexts = await page.locator('main svg text').allInnerTexts()
    check('ocultar saldos: el eje de la gráfica no muestra cifras', svgTexts.every((t) => !/\d/.test(t)), JSON.stringify(svgTexts))
    check('ocultar saldos: la descripción accesible tampoco revela importes', /ocultos/.test((await nwSvg.getAttribute('aria-label')) || ''))
    await page.mouse.move(box.x + 3, box.y + box.height / 2)
    check('ocultar saldos: el tooltip muestra ••••••', await waitFor(async () => (await hero.innerText()).includes('••••••') && !(await hero.innerText()).includes(eur(janNet.net))))
    await page.mouse.move(0, 0)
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
    check('personalizar: se guarda orden y visibilidad por usuario', JSON.stringify(saved.map((m) => [m.id, m.visible])) === JSON.stringify([['net_worth', true], ['monthly_summary', true], ['accounts', true], ['investments', false], ['upcoming', false], ['goals', false], ['recent_transactions', true]]), JSON.stringify(saved))
    await page.waitForLoadState('networkidle')
    const yOf = async (sel) => (await page.locator(sel).boundingBox()).y
    check('el nuevo orden se aplica en el inicio (resumen antes que cuentas)', (await yOf('#summary-title')) < (await yOf('#accounts-title')))
    check('los módulos ocultos desaparecen', (await page.getByText('Fase 6', { exact: true }).count()) === 0)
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
    check('restablecer devuelve el orden y los 7 módulos por defecto', mock.state.dashboardPrefs.layout.length === 7 && mock.state.dashboardPrefs.layout.every((m) => m.visible) && mock.state.dashboardPrefs.layout[0].id === 'net_worth', JSON.stringify(mock.state.dashboardPrefs.layout))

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

    console.log('\n[14] Cerrar sesión limpia el dispositivo')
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
  }

  console.log(`\n${passed} comprobaciones correctas, ${failures.length} fallidas`)
  if (failures.length) {
    console.log('Fallos:\n - ' + failures.join('\n - '))
    console.log('\n--- log del servidor (cola) ---\n' + serverLog.split('\n').slice(-25).join('\n'))
    process.exit(1)
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
