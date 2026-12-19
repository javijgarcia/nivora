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
    check('con sesión, "/" muestra el inicio', await page.getByText('Saldo total de tus cuentas').isVisible(), page.url())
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
    const backInApp = await waitFor(() => page.getByText('Saldo total de tus cuentas').isVisible(), { timeout: 20000 })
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

    console.log('\n[8] Cerrar sesión limpia el dispositivo')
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
