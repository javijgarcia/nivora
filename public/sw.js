/*
 * Óbolos · Service Worker
 *
 * Política de seguridad (datos financieros):
 *   - NUNCA se cachea HTML autenticado, respuestas de la API de Supabase ni RSC.
 *   - Solo se cachean activos estáticos públicos (/_next/static, iconos) y la página /offline.
 *   - Los datos del usuario viven en IndexedDB (no en Cache Storage) y se borran al cerrar sesión.
 *
 * Qué hace:
 *   1. install  → precachea /offline y los JS/CSS que necesita (los extrae de su HTML).
 *   2. fetch    → estáticos: cache-first · navegaciones: red primero, y si no hay red → /offline.
 *   3. El resto (API, RSC, POST…) pasa directo a la red sin tocar.
 */
const VERSION = 'obolos-v2'
const CACHE = `${VERSION}-static`
const OFFLINE_URL = '/offline'
const PRECACHE = ['/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()))
})

async function precache() {
  const cache = await caches.open(CACHE)
  const res = await fetch(OFFLINE_URL, { cache: 'reload', credentials: 'same-origin' })
  if (!res.ok) throw new Error('No se pudo precachear /offline: ' + res.status)
  const html = await res.clone().text()
  await cache.put(OFFLINE_URL, res)

  // Activos que la página offline necesita para arrancar sin red
  const assets = new Set(PRECACHE)
  for (const m of html.matchAll(/\/_next\/static\/[^"'\\\s)<>]+/g)) assets.add(m[0])
  await Promise.all(
    [...assets].map(async (url) => {
      try {
        const r = await fetch(url, { credentials: 'same-origin' })
        if (r.ok) await cache.put(url, r)
      } catch {
        /* un activo que falle no debe impedir la instalación */
      }
    }),
  )
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => (k.startsWith('nivora-') || k.startsWith('obolos-')) && k !== CACHE).map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  )
})

const isStaticAsset = (url) =>
  url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest'

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return // Supabase y otros dominios: nunca se interceptan

  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(req))
    return
  }

  if (req.mode === 'navigate') {
    event.respondWith(navigate(req))
  }
})

async function cacheFirst(req) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) cache.put(req, res.clone())
  return res
}

async function navigate(req) {
  const url = new URL(req.url)
  try {
    const res = await fetch(req)
    // Mantener fresca la copia de /offline (es pública y estática)
    if (url.pathname === OFFLINE_URL && res.ok) {
      const cache = await caches.open(CACHE)
      cache.put(OFFLINE_URL, res.clone())
    }
    return res
  } catch {
    const cache = await caches.open(CACHE)
    const offline = await cache.match(OFFLINE_URL)
    return (
      offline ||
      new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    )
  }
}
