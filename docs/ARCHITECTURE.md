# Óbolos · Arquitectura (Fases 1–5)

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

### Fase 2 · migración `20261220000002_basic_finance.sql` (aditiva)

- `transactions.tags text[]` (≤10 etiquetas de 1–30 caracteres, comprobado por `tags_valid()` en la BD).
- Triggers de integridad: el **tipo** de una categoría no cambia; un solo nivel de subcategorías; la subcategoría es del mismo tipo que su padre; la categoría de un movimiento debe ser de su mismo tipo (gasto/ingreso). Se imponen en la BD, no solo en la interfaz.
- `search_transactions(...)`: búsqueda (descripción + notas + etiquetas, literal: `%` y `_` no son comodines), filtros (tipo, cuenta, categoría **incluyendo subcategorías**, estado, rango) y paginación en **una consulta**; devuelve también recuento e ingresos/gastos del conjunto filtrado completo (solo movimientos *realizados*; los traspasos nunca son ingreso ni gasto). `SECURITY INVOKER` → RLS aplica.
- `update_transfer(...)`: edita cabecera y las dos patas atómicamente.
- Borrados: un traspaso se borra por su cabecera (cascada a las dos patas); borrar una categoría deja sus movimientos «sin categoría»; las cuentas con historial no se borran, se **archivan**.

**Frontend:** el estado de búsqueda/filtros vive en la URL (`/activity?q=&type=&account=&category=&status=&from=&to=&page=`), validado por `lib/activity-filters.ts` (todo lo desconocido se descarta). Las ediciones, duplicados y borrados son *server actions* sobre formularios nativos (funcionan sin depender de JS en el cliente) con confirmación en dos pasos para lo destructivo.

**Offline (ampliado):** el outbox es una unión `transaction | transfer`. Los traspasos se guardan sin conexión y se envían con la RPC idempotente `create_transfer` (mismo id → no duplica). Editar y borrar requieren conexión (decisión consciente: resolver conflictos de edición entre dispositivos queda fuera de alcance).

### Fase 3 · migración `20261221000003_dashboard.sql` (aditiva)

- `net_worth_history(p_today, p_months)`: activos y pasivos al final de cada mes, **calculados desde los movimientos** (no hay instantáneas que puedan desfasarse). Mismos criterios que `account_balances`; el último punto es «ahora» y coincide exactamente con la suma de saldos (hay un test que lo exige).
- `monthly_summary(p_today, p_months)`: ingresos y gastos *realizados* por mes (los traspasos nunca cuentan).
- `dashboard_preferences.layout` validado en BD (`dashboard_layout_valid`): array de `{id, visible}`, ≤ 20.

**Decisiones de cálculo (revisables):**
- Patrimonio = suma de saldos de cuentas **no archivadas**, incluidas en el patrimonio y en EUR. **Activo** = saldo positivo; **pasivo** = saldo negativo (p. ej. tarjeta con deuda). Préstamos, deudas e inversiones propias llegan en la Fase 6.
- «Variación» compara con el **fin del mes anterior** (no con «hace 30 días»). Sin mes anterior con cuentas, no se muestra.
- La evolución histórica excluye las cuentas archivadas **también en el pasado**; el resumen mensual sí incluye sus ingresos/gastos (ocurrieron). Cambiar el saldo inicial de una cuenta reescribe su historia.
- Una cuenta no cuenta en meses anteriores a la fecha de su saldo inicial.

**Frontend:** el inicio se compone de módulos (`lib/dashboard-layout.ts`) en el orden y visibilidad guardados por usuario; un módulo oculto **no ejecuta su consulta**. Si una RPC falla (p. ej. falta aplicar la migración), solo ese módulo muestra un aviso. Las gráficas son SVG propio (sin librería): tooltip por mes (puntero y teclado), tabla alternativa, y con «ocultar saldos» no muestran ni cifras de eje, ni tooltip, ni descripción accesible con importes. Colores de las series validados contra daltonismo y contraste (verde/violeta; tokens `--viz-*`).

### Fase 4 · migración `20261222000004_import.sql` (aditiva)
- `import_batches` (historial: cuenta, fichero, fuente csv/xlsx, contadores, estado completada/revertida) e `import_rows` (resultado fila a fila: importada / duplicada / rechazada + motivo). Sin `DELETE` desde la app: el historial se conserva.
- `transactions.import_batch_id` + `import_fingerprint` y **índice único parcial** `(user_id, account_id, import_fingerprint)`.
- `import_transactions()` — RPC `SECURITY INVOKER`, **una sola transacción**: lote + movimientos + filas, o nada. Idempotente por `p_batch_id` (reenviar devuelve el resultado original). Máx. 10 000 filas; tipo solo `income|expense`.
- `revert_import()` — borra los movimientos del lote y lo marca revertido (idempotente).

**Decisiones**
- **El fichero no sale del dispositivo**: se lee y analiza en el navegador (`lib/import/*`); solo viajan a Supabase las filas ya revisadas, con la sesión de la persona y RLS. Límites: 5 MB, 5 000 filas, 60 columnas, celdas de 2 000 caracteres, 40 MB descomprimidos en `.xlsx` (anti *zip bomb*).
- **Sin SheetJS**: el paquete `xlsx` de npm está abandonado (0.18.5) con vulnerabilidades conocidas. El `.xlsx` se lee con un lector propio mínimo sobre `fflate` 0.8.3 (fijada; la 0.8.4 tenía <2 semanas). `.xls` antiguo no soportado (mensaje claro).
- **CSV**: UTF-8/UTF-16/Windows-1252, separador `; , tab |` detectado por consistencia, comillas RFC 4180, línea `sep=`.
- **Mapeo manual** (fecha, descripción +1 opcional, importe único con signo *o* cargo/abono, moneda, d/m/a vs m/d/a, decimales, invertir signo, fila de títulos) con propuesta automática y memoria por formato (localStorage, solo comodidad).
- **Duplicados**: *exacto* = misma fecha + importe + descripción normalizada (también por huella guardada, aunque editaras el texto); se cuentan ocurrencias, así que dos filas idénticas legítimas del mismo extracto no son duplicado. *Posible* = mismo día e importe con otra descripción (p. ej. lo apuntaste a mano). Ambos quedan **excluidos por defecto** y se pueden incluir a conciencia (se importan sin huella).
- Huella guardada = `sha256(cuenta|fecha|importe|descripción normalizada)[:32] + '#n'`.
- **Categorías sugeridas** solo del historial real de la persona (coincidencia exacta o palabra distintiva); nunca inventadas.
- Importar requiere conexión (como editar/borrar).

### Fase 5 · migración `20261223000005_planning.sql` (aditiva; requiere 0002–0004)
- `recurring_rules` (series: frecuencia semanal/quincenal/mensual/bimestral/trimestral/semestral/anual/personalizada, inicio, fin opcional, activa/pausada, `materialized_through`) y `scheduled_transactions` (**ocurrencias previstas**, separadas de los movimientos reales). `UNIQUE(rule_id, original_on)`: una sola ocurrencia por fecha. `is_override` (trigger) marca la editada a mano; la serie no la pisa.
- `occurrence_date()`: la k-ésima fecha se calcula **siempre desde el inicio** (el «31 de cada mes» cae en 28/30 y vuelve al 31; no se desplaza).
- `materialize_recurring()` (persona autenticada, al abrir pantallas y al guardar) y `materialize_recurring_all()` (para `pg_cron`; revocada a usuarios de la app). Idempotentes: la generación **no depende de abrir la app** si se programa el trabajo (SETUP §1e). Una regla nueva no rellena el pasado; los días perdidos de una regla existente salen como vencidos.
- `save_recurring_rule` / `delete_recurring_rule` (la serie se edita o borra atómicamente; el historial realizado se conserva), `complete_scheduled` (crea **un** movimiento real o un traspaso con sus dos patas; idempotente), `skip_scheduled`, `reopen_scheduled` (borra lo creado y vuelve a prever).
- `balance_forecast(p_today)`: saldo actual de cuentas activas en EUR que cuentan en el patrimonio + previstos a 0/7/30/90 días (incluye vencidos sin confirmar; los traspasos internos suman 0). Siempre rotulado como **previsión**.
- `budgets` (uno mensual por categoría; umbrales de alerta 1–5 valores en 1..500) y `budget_status(mes)`: solo gastos *posted*; el presupuesto de una categoría incluye sus subcategorías; **los traspasos nunca cuentan**.
- `savings_goals` + `goal_contributions` (importe con signo; negativo = retirada) + vista `savings_goal_progress`. Un objetivo **no crea movimientos ni suma al patrimonio**; la cuenta asociada es informativa.

**Decisiones**
- Previsto ≠ real: marcar «Realizado» es manual (nunca se contabiliza solo).
- Editar una ocurrencia afecta solo a esa; editar la serie regenera las futuras previstas no editadas a mano.
- La planificación es **solo online** (como editar/borrar/importar); el registro sin red sigue siendo solo de gastos/ingresos/traspasos.
- Recordatorios dentro de la app (vencidos, próximos 14 días, presupuestos en su umbral). **Sin notificaciones push** (en iOS exigen PWA instalada + servidor de push; queda como mejora futura). No se creó la tabla `notifications`.
- Sin la migración, calendario, presupuestos, objetivos e inicio siguen cargando y muestran un aviso claro.

### Fase 6 · migración `20261224000006_wealth.sql` (aditiva; requiere 0002–0005)
**Deudas**
- Cada deuda es una **cuenta oculta** (`accounts.is_debt`, saldo = −capital pendiente) + una fila 1:1 en `debts`. Así resta del patrimonio neto sin tocar los cálculos existentes. Las cuentas de deuda se filtran (en JS, para no romper si falta la migración) de selectores, listados y carrusel; `loadReference` devuelve además `accountsAll` solo para resolver nombres.
- Un pago = **traspaso** del capital (cuenta de pago → deuda; no es gasto) + un **gasto** por los intereses en la cuenta de pago. Por eso el patrimonio solo baja por los intereses (regla 12/13). Amortización extraordinaria = pago con `kind='extra'` (no mueve la próxima cuota). RPC idempotentes (`record_debt_payment`, `delete_debt_payment`, `set_debt_archived` —solo con pendiente 0—, `delete_debt`).
- Intereses estimados y cuadro de amortización: `src/lib/debts/amortization.ts` (cuota y TIN constantes; es una estimación, no el cuadro del contrato).

**Inversiones** (seguimiento; nunca opera)
- Tablas `instruments` (acción/cripto/fondo; sin ETF en v1), `investment_trades`, `investment_prices` (histórico; cada operación inserta un precio `trade`), `fx_rates` (EUR por 1 unidad de divisa). `record_trade` es idempotente, impide vender más de lo que hay (también con operaciones retroactivas) y, si se vincula una cuenta EUR, mueve su efectivo: comprar solo reduce el patrimonio por la comisión.
- Valoración = cantidad × último precio × cambio (`instrument_valuation`). El patrimonio histórico valora cada fin de mes con los precios de **esa** fecha. El precio de una operación de hoy se fecha como máximo en «ahora» (si no, taparía cotizaciones posteriores).
- Coste y plusvalías: **FIFO** con BigInt (`src/lib/investments/positions.ts`); las comisiones de compra suman al coste y las de venta restan del cobro. Informativo, no asesoramiento fiscal.
- **Proveedores** (`src/lib/quotes`, solo servidor): `manual` (fondos), `twelvedata` (acciones), `coingecko` (cripto en EUR) y Frankfurter/BCE (divisas). Claves solo en variables de entorno del servidor, en cabecera (nunca en la URL), sin `NEXT_PUBLIC_`. Nunca se inventa una cotización: se guarda la fecha que da el proveedor y, si falla, se conserva el último precio y se marca «desactualizado» (cripto 24 h, acciones 5 días, fondos 7 días).
- La actualización se ejecuta con la sesión de la persona (al abrir si hay datos viejos —máx. cada 6 h— o con el botón). No hay tarea en segundo plano porque necesitaría la `service_role`.
- Sin la migración, Deudas/Inversiones/inicio muestran un aviso y el resto sigue funcionando.

### Cambio de nombre a Óbolos (v0.6.1, sin migración)
- Nombre visible, manifest, título, SW, iconos (favicon, apple-touch, PWA 192/512/maskable) y wordmark «ÓBOLOS» generados desde el logo (`assets/obolos-mark.png`; regenerar con `npm run icons`). El fondo del splash es negro, como el logo.
- **Identificadores técnicos que NO cambian a propósito:** la base IndexedDB `nivora`, las claves `nivora:*` / `nivora.*` de localStorage y el prefijo histórico de las migraciones SQL. Renombrarlos haría perder la cola offline y preferencias de los dispositivos ya instalados. El service worker pasa a `obolos-v2` y borra las cachés `nivora-*` antiguas.
- Pendiente de tu lado: en el iPhone, borra el icono antiguo y vuelve a «Añadir a pantalla de inicio» para que Safari coja el nombre y el icono nuevos (iOS los guarda al instalar). Si quieres, renombra también el proyecto en Vercel/GitHub.

### Ajustes v0.5.1 (sin migración)
- **Inicio sencillo** (a petición, inspirado en Neto): patrimonio neto en grande (solo total y variación), «Gastado hoy» (gastos realizados hoy; los traspasos no cuentan; respeta «ocultar saldos») y últimos movimientos. Los demás módulos siguen en *Personalizar*, ocultos por defecto. Un layout guardado antes de existir `spent_today` se sustituye **una sola vez** por el sencillo; si ya personalizas, se respeta.
- **Patrimonio**: primera tarjeta «Saldo total» y, deslizando a la derecha, una tarjeta por cuenta; debajo, el patrimonio neto completo (activos, pasivos, gráfica; antes en el inicio). Botón **Añadir**: hoja con tipos de cuenta (`/accounts/new?type=…`, tipo validado) y, marcadas «Fase 6» y sin enlace, hipoteca/préstamo e inversión (se activarán al construir la Fase 6).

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

### Fase 7 · Analítica, exportación y copias (v0.7.0)

**Informes** (`/reports`): periodo semana / mes / trimestre / año / personalizado (≤ ~5 años), con navegación y comparativa con el periodo anterior equivalente. Se calculan en TypeScript puro y testeado (`lib/reports/{period,report,close}.ts`) sobre los movimientos REALIZADOS de las cuentas que cuentan en el patrimonio (mismo criterio que el Inicio); los traspasos no son ingreso ni gasto. Las subcategorías se agrupan bajo su categoría principal. La tasa de ahorro es `balance ÷ ingresos` y es «—» si no hay ingresos. La evolución de patrimonio, inversiones y deudas sale de `net_worth_history` (hasta 36 meses); «Deudas» incluye préstamos y cualquier saldo negativo.

**Cierre mensual** (`/reports/close`): cada frase sale de un cálculo (ingresado, gastado, ahorrado, mayor categoría, categorías que suben ≥ 20 € y ≥ 10 %, cambio de patrimonio, aportaciones a objetivos). Sin consejos ni estimaciones. Con «ocultar saldos» las frases enmascaran los importes (`MaskedText`).

**Exportación** (`GET /api/export`, solo lectura, con la sesión del usuario y RLS): movimientos, cuentas, inversiones, deudas e informe, en CSV (UTF-8 con BOM, «;» y coma decimal, fechas ISO; neutraliza fórmulas en texto) o Excel (.xlsx escrito con `fflate`, sin dependencias nuevas: importes y fechas como valores reales, cabecera congelada). Filtros por fechas y cuentas. Todo se pide por páginas (`fetchAll`) para no truncar nunca en 1000 filas. CSV exporta la hoja principal; Excel, todas.

**Copia de seguridad**: un `.json` (`format: obolos-backup`, `version: 1`) con 15 tablas y un SHA-256 de su contenido. **No incluye** perfil, ajustes ni historial de importaciones. Contiene datos financieros sin cifrar.

**Restauración** (migración `20261225000007_backup_restore.sql`, función `restore_backup(p_tables, p_dry_run)`):
1. El navegador valida el archivo (formato, versión, suma de comprobación, ids, referencias entre tablas).
2. **Simulacro** en la base de datos: ejecuta todo con las restricciones y triggers reales y lo revierte lanzando `OBDRY` con el resumen. No escribe nada.
3. Con confirmación explícita, la misma función en modo real.
Reglas: **solo añade lo que falta** (`ON CONFLICT DO NOTHING`); nunca sobrescribe. Atómica (todo o nada). `SECURITY INVOKER` con RLS; `user_id` se fuerza al usuario actual. Las categorías equivalentes por (tipo, nombre, padre) se reutilizan —así no se duplican las de por defecto— y se redirigen movimientos, recurrentes, programados y presupuestos. Una copia de OTRO usuario en la misma base falla con un error claro (ids ya existentes en otra cuenta). Sin `service_role`.

### Sistema de motion (v0.6.2, sin migración, coste cero, sin dependencias nuevas)

Una sola guía en `globals.css` (variables `--dur-*`, `--ease-*`, `--press-scale*`, `--reveal-distance`); `--default-transition-*` de Tailwind las hereda, así que todas las utilidades `transition` comparten duración y curva. Solo `transform` y `opacity` en animaciones continuas.

| Pieza | Dónde | Regla |
|---|---|---|
| Conteo de cifras | `Amount` + `lib/motion.ts` | Solo cuando el importe cambia (nunca en el primer render); termina siempre en el céntimo exacto; si se interrumpe queda el valor real |
| Fundido ocultar/mostrar saldos | `Amount` | Solo al conmutar |
| Pulsar | `.press`, `.press-card` | 0,97 botones · 0,985 tarjetas |
| Entrada del inicio | `.reveal` | Escalonado de 40 ms, máx. 5 pasos |
| Entrada de páginas | `Page` (`.page-enter`) | Fundido de 180 ms al llegar el contenido; no retrasa datos |
| Hojas `<dialog>` | `dialog[open]` | Entrada suave; la salida es inmediata (Safari no anima `display`) |
| Gráficos | `.chart-line/.chart-area/.chart-bar` | Dibujan al montar y al cambiar los datos (`key`) |
| Progreso | `components/ui/progress.tsx` | Desliza con `translateX`; aria real; destello al cruzar el 100 % en vivo |
| Skeletons | `components/ui/skeleton.tsx`, `loading.tsx` (inicio, actividad, detalle, patrimonio) | Sin retrasos artificiales |

`prefers-reduced-motion: reduce` pone todas las animaciones y transiciones a 0,01 ms y detiene los bucles (spinner, skeleton). El e2e corre con reducción de movimiento (determinista) y la sección [18] comprueba el conteo con movimiento normal.

## 6. Pruebas (408 + 343)

| Suite | Qué demuestra |
|---|---|
| `tests/db/phase6` (31) | Deudas (cuenta oculta, resta del patrimonio, capital = traspaso e intereses = gasto, idempotencia, límites, borrado), operaciones (efectivo, comisión, ventas imposibles, FIFO de orden), valoración (último precio, divisas, historial por mes), restricciones de proveedor, RLS y `anon` |
| `tests/unit/wealth` (24) | FIFO exacto, rentabilidad, amortización, y proveedores con `fetch` simulado (Twelve Data, CoinGecko, Frankfurter tolerante, antigüedad) |
| `tests/db/phase5` (36) | Ocurrencias (día 31, bisiesto, horizontes), idempotencia de la generación, sin retroactivos, edición de una vs. toda la serie, `complete_scheduled` (un solo movimiento, traspasos, idempotente), reabrir/omitir, previsión (vencidos, cuentas excluidas, traspasos), presupuestos (subcategorías, traspasos fuera, umbrales), objetivos (aportaciones con signo), RLS/`anon`, `materialize_recurring_all` no ejecutable por usuarios |
| `tests/unit/planning` (13) | Cuadrícula de calendario (semanas, meses de 4–6 filas), progreso/tonos de presupuesto, métricas y simulador de objetivos |
| `tests/unit/import` (81) | CSV (separadores, comillas, codificaciones, límites), `.xlsx` real en memoria (fechas, serial 1900/1904, *zip bomb*), fechas/importes sin coma flotante, mapeo, duplicados y ocurrencias, huellas, sugerencias, payload |
| `tests/db/phase4` (24) | Importación **todo o nada**, idempotencia, huella única, RLS, `anon`, historial sin DELETE, `revert_import` (saldo restaurado), cuentas con importaciones no borrables |
| `tests/db/phase3` (12) | Patrimonio mes a mes (cuenta nueva, pendientes, fecha futura, traspaso a cuenta excluida, archivadas); **el punto actual = `account_balances`**; resumen mensual (límites de mes, meses vacíos); RLS/anon; validación del layout |
| `tests/db/phase2` (25) | La migración 2 **sobre una base con datos de la Fase 1**; etiquetas; jerarquía y tipo de categorías; categoría↔tipo; búsqueda (mayúsculas, notas, etiquetas, `%`/`_` literales, filtros, padre+hijas, totales solo *posted*, paginación con totales globales, límites, RLS, `anon`); `update_transfer` (conciliación, atomicidad, ajeno); archivar/borrar cuentas |
| `tests/db` (18) | Alta de usuario; **RLS**: un usuario no ve/edita/borra lo ajeno; FK compuestas; `anon` sin acceso; saldos conciliados; traspasos atómicos e idempotentes; restricciones; precisión decimal |
| `tests/unit/money` | Parseo de importes en formato español/inglés, céntimos exactos, sin errores de coma flotante |
| `tests/unit/outbox-sync` (17) | Guardar offline, validar, orden, reintentos, idempotencia, errores permanentes vs. transitorios, aislamiento por usuario, borrado al salir |
| `tests/unit/dates`, `color` | Zonas horarias, fechas válidas, anti open-redirect, contraste AA |
| `tests/unit/dashboard` (12) | Layout (normalización, huecos, duplicados), patrimonio y variación en céntimos exactos, tasa de ahorro |
| `tests/unit/activity-filters`, `schemas` | Parseo defensivo de la URL, rangos rápidos (bisiesto, cambio de año), etiquetas, esquemas de traspaso/categoría |
| `npm run test:e2e` (296) | App real en Chromium/iPhone: rutas protegidas, saldos, ocultar saldos, registro online, **registro sin red + persistencia + sincronización**, qué cachea el SW, cabeceras, cuentas, tema, cierre de sesión; **Fase 5**: calendario (mes/semana/agenda), previsión, evento y serie recurrente, editar una ocurrencia vs. la serie, realizar/omitir/reabrir sin duplicar, presupuestos (60/85/115 %, traspasos fuera), objetivos y simulador, módulos del inicio, aviso sin migración; **Fase 6**: deuda de extremo a extremo, compras/ventas, fondo manual, actualización de cotizaciones con proveedores locales simulados, precio caducado, borrados y aviso sin migración |

**Qué NO cubren:** Safari/iOS reales, un proyecto Supabase real (el e2e usa un simulador; RLS se prueba aparte con Postgres real), el despliegue en Vercel.

## 7. Hoja de ruta

✅ Fase 2 finanzas básicas ✅ 3 dashboard ✅ 4 importación CSV/Excel ✅ 5 recurrentes, calendario, presupuestos, objetivos → 6 deudas e inversiones (acciones, cripto, fondos manuales) → 7 informes, exportación, copias → 8 lanzamiento.
