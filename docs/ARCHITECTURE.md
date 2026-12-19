# NIVORA · Arquitectura (Fase 1)

## 1. Stack

| Capa | Tecnología |
|---|---|
| Frontend | Next.js 16 (App Router, Turbopack), React 19, TypeScript estricto, Tailwind CSS 4 |
| Backend | Supabase: PostgreSQL, Auth, Row Level Security |
| Validación | Zod 4 (cliente y servidor) + restricciones CHECK/FK en la base de datos |
| Offline | Service worker propio (sin librerías) + IndexedDB con Dexie |
| Hosting | Vercel |
| Pruebas | Vitest (+ PGlite = Postgres real en memoria, fake-indexeddb) y Playwright/Chromium |

Dependencias de producción: `next`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `dexie`, `next-themes`, `lucide-react`, `server-only`. Nada más. (Recharts y React Hook Form se añadirán cuando haya gráficas/formularios complejos.)

Decisiones deliberadas: sin librería de PWA (el service worker son ~100 líneas auditables), sin shadcn/ui por ahora (componentes propios mínimos con la misma filosofía), fuentes del sistema (SF Pro en iPhone: carga instantánea y funciona offline).

## 2. Modelo de datos (migración `20261210000001_foundation.sql`)

```
auth.users ──┬─ profiles (1:1)               display_name, timezone, locale, currency
             ├─ user_preferences (1:1)       theme, hide_balances, auto_hide_on_open
             ├─ dashboard_preferences (1:1)  layout jsonb (orden/visibilidad de módulos)
             ├─ accounts (1:N)               tipo, saldo inicial + fecha, moneda, archivada, incluir_en_patrimonio
             ├─ categories (1:N, 1 nivel)    income|expense, parent_id, icono, color
             ├─ transfers (1:N)              cabecera de un traspaso entre cuentas propias
             └─ transactions (1:N)           income|expense|transfer, posted|pending, amount>0
                    └─ account_balances (vista, security_invoker)
```

Reglas que la base de datos hace cumplir (no la interfaz):

- **Dinero en `numeric(14,2)`**, `amount > 0`; el signo lo da el tipo (ingreso +, gasto −) o la dirección del traspaso. En JavaScript todo son **céntimos enteros** y se envía como texto (`"12.50"`): nunca coma flotante.
- **Aislamiento entre usuarios, doble barrera:** (1) RLS en todas las tablas (`user_id = auth.uid()`), (2) **claves foráneas compuestas** `(user_id, id)`: aunque RLS fallase, un movimiento no puede apuntar a la cuenta o categoría de otro usuario.
- **Traspasos** (`create_transfer`): una transacción atómica crea la cabecera y las dos patas (`out` / `in`). No cuentan como ingreso ni gasto; ambas cuentas se concilian. Es idempotente por `id`.
- **Saldo** = saldo inicial + movimientos `posted` con `occurred_on >= initial_balance_date`. El saldo inicial es el de primera hora de ese día. Los pendientes no cuentan. Es una vista: siempre conciliable con los movimientos.
- **Cuentas con historial no se borran** (`ON DELETE RESTRICT`): se archivan.
- **Idempotencia offline:** el `id` del movimiento lo genera el cliente (UUID); `INSERT … ON CONFLICT (id) DO NOTHING` hace seguros los reintentos y el multi-pestaña.
- `anon` no tiene ningún privilegio; `authenticated` solo lo necesario. Las funciones de alta de usuario no son invocables desde la API.
- Alta de usuario (`handle_new_user`): crea perfil, preferencias, dashboard y 18 categorías iniciales.

Tablas de fases posteriores (recurrentes, importación, inversiones, deudas, presupuestos, objetivos, snapshots…) se crearán como migraciones nuevas en su fase.

## 3. Flujo offline (lo que pediste)

```
 Añadir movimiento
        │  validar (Zod)  ──► guardar SIEMPRE primero en IndexedDB (outbox, id UUID)
        ▼
  ¿hay red? ── sí ──► flushOutbox(): upsert ignoreDuplicates ──► ok ► borrar del outbox ► refrescar saldos
        │                                   │
        no                                  ├─ error de red / 401 / 5xx → se conserva y se reintenta
        │                                   └─ rechazo del servidor (4xx) → "fallido" visible con motivo
        ▼                                        (Reintentar / Descartar); no bloquea al resto
  queda "pendiente" ─► se reintenta: al abrir la app · al volver la red · al volver a primer plano · cada 30 s
```

- **Abrir la app sin red:** el service worker sirve `/offline`, una página estática que funciona con las cuentas y categorías guardadas en el dispositivo y deja los movimientos en el mismo outbox. Al volver la red, esa pantalla recarga la app real y sincroniza.
- **Qué se cachea:** solo `/_next/static/*`, iconos y `/offline`. **Nunca** HTML autenticado, respuestas RSC ni la API de Supabase (verificado en el e2e).
- **Los datos locales viven en IndexedDB**, no en Cache Storage, y se **borran al cerrar sesión** (si hay movimientos sin enviar, se avisa antes).
- Límites conocidos: offline solo se *registran* ingresos/gastos (las transferencias, ediciones y borrados llegarán con su fase); los saldos mostrados offline son los de la última carga y no incluyen lo pendiente; iOS no permite sincronizar en segundo plano, así que la sincronización ocurre al abrir la app.

## 4. Seguridad

- Solo se usa la **clave pública** de Supabase; sin `service_role` en ningún sitio.
- `proxy.ts` (antes "middleware") refresca la sesión y redirige a `/login`; además el layout privado **vuelve a verificar** al usuario contra Auth (`getUser`) y cada consulta pasa por RLS.
- Errores de login genéricos (no revelan si un email existe); el reset siempre responde igual. `next=` solo admite rutas internas (anti open-redirect, con test).
- Cabeceras: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS; sin `X-Powered-By`. `robots: noindex`.
- Pendiente (Fase 8): Content-Security-Policy con nonces, limitación de intentos propia más allá de la de Supabase, auditoría de dependencias en CI.
- Ocultar saldos es **solo visual**; los datos siguen en el dispositivo (así se indica en Ajustes).

## 5. Sistema visual

Tokens CSS en `globals.css`; los textos de color se ajustan donde la paleta base no llega a 4.5:1 (p. ej. texto de gasto en claro `#B93C3C`, no el coral puro). El texto sobre colores elegidos por el usuario (cuentas, categorías) se calcula por contraste (`lib/color.ts`, con test). Zonas seguras de iOS con `env(safe-area-inset-*)`; `viewport-fit=cover`; campos a 16 px para evitar el zoom de iOS; objetivos táctiles ≥ 44 px; `prefers-reduced-motion` respetado.

## 6. Pruebas (79 + 57)

| Suite | Qué demuestra |
|---|---|
| `tests/db` (18) | Alta de usuario; **RLS**: un usuario no ve/edita/borra lo ajeno; FK compuestas; `anon` sin acceso; saldos conciliados; traspasos atómicos e idempotentes; restricciones; precisión decimal |
| `tests/unit/money` | Parseo de importes en formato español/inglés, céntimos exactos, sin errores de coma flotante |
| `tests/unit/outbox-sync` (17) | Guardar offline, validar, orden, reintentos, idempotencia, errores permanentes vs. transitorios, aislamiento por usuario, borrado al salir |
| `tests/unit/dates`, `color` | Zonas horarias, fechas válidas, anti open-redirect, contraste AA |
| `npm run test:e2e` (57) | App real en Chromium/iPhone: rutas protegidas, saldos, ocultar saldos, registro online, **registro sin red + persistencia + sincronización**, qué cachea el SW, cabeceras, cuentas, tema, cierre de sesión |

**Qué NO cubren:** Safari/iOS reales, un proyecto Supabase real (el e2e usa un simulador; RLS se prueba aparte con Postgres real), el despliegue en Vercel.

## 7. Hoja de ruta

Fase 2 finanzas básicas (editar/borrar, transferencias, filtros/búsqueda, categorías) → 3 dashboard (patrimonio neto, gráficas, personalización) → 4 importación CSV/Excel → 5 recurrentes, calendario, presupuestos, objetivos → 6 deudas e inversiones (acciones, cripto, fondos manuales) → 7 informes, exportación, copias → 8 lanzamiento.
