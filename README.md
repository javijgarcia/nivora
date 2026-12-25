# Óbolos

> Tu dinero. Tu visión. Tu control.

Aplicación de finanzas personales (PWA) con Next.js 16, Supabase y Vercel. Pensada para instalarse en el iPhone y **registrar movimientos aunque no haya internet**.

**Estado: Fase 6 — Patrimonio avanzado (deudas, acciones, cripto y fondos).** Ver [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) para el diseño completo y [docs/SETUP.md](docs/SETUP.md) para ponerla en marcha.

## Qué incluye la Fase 1

| Área | Estado |
|---|---|
| Base de datos PostgreSQL (7 tablas + vista de saldos + RPC de traspasos) con **RLS** y migración versionada | ✅ probada en Postgres real |
| Autenticación: registro, login, logout, recuperar y cambiar contraseña, perfil | ✅ |
| Navegación inferior (Inicio · Actividad · **Añadir** · Calendario · Patrimonio) y barra lateral en escritorio | ✅ |
| Sistema visual: paleta Óbolos, modo claro/oscuro/automático, safe areas de iOS | ✅ |
| PWA instalable (manifest, iconos, service worker seguro) | ✅ (ver "Pendiente de verificar en iPhone") |
| **Registro de ingresos/gastos sin conexión** (cola local + sincronización idempotente) | ✅ probado en Chromium |
| Cuentas: crear y listar con saldo conciliado | ✅ |
| Inicio con saldo total, cuentas y últimos movimientos (datos reales) · ocultar saldos con el ojo | ✅ |
| Calendario, Patrimonio avanzado | ⏳ pantallas honestas "disponible en la Fase N", sin datos falsos |

## Qué añade la Fase 2

| Área | Estado |
|---|---|
| Historial: búsqueda (descripción, notas, etiquetas), filtros (tipo, cuenta, categoría, estado, fechas), rangos rápidos, paginación y totales del filtro | ✅ |
| Detalle de movimiento: editar, duplicar, borrar (con confirmación), marcar pendiente/realizado, etiquetas, notas | ✅ |
| Traspasos entre cuentas (crear **también sin conexión**, editar, borrar) | ✅ |
| Subcategorías en el registro rápido y en filtros | ✅ |
| Cuentas: editar, archivar/restaurar, borrar si están vacías, ficha con ingresos/gastos del mes | ✅ |
| Categorías: crear, editar, icono y color, reordenar, archivar, borrar (los movimientos se conservan) | ✅ |

## Qué añade la Fase 6
**Deudas** (préstamos, hipotecas, financiaciones, personas): capital pendiente que resta del patrimonio, próximos pagos, pagos con capital e intereses separados (los intereses son gasto, el capital no), amortizaciones extraordinarias, cuadro y intereses estimados. **Inversiones** (acciones, cripto, fondos; sin ETF en v1): operaciones de compra/venta, precio medio, rentabilidad latente y realizada (FIFO), distribución, cotizaciones automáticas (Twelve Data, CoinGecko, BCE) o manuales, siempre con su fecha y marcadas «desactualizado» si son viejas. Solo seguimiento: no opera. Migración `20261224000006_wealth.sql` (orden 0002 → … → 0006); claves en docs/SETUP.md §1f.

## Qué añade la Fase 5
Planificación: **calendario** (mes, semana y agenda) con lo previsto y lo realizado, **previsión de saldo** a 7/30/90 días, **movimientos recurrentes** (semanal a anual y personalizada; editar una ocurrencia o toda la serie; marcar realizado/omitir/reabrir sin duplicar), **presupuestos mensuales** por categoría (alertas configurables; los traspasos no cuentan) y **objetivos de ahorro** con simulador. El inicio muestra próximos movimientos, vencidos, avisos de presupuesto y objetivos. Migración `20261223000005_planning.sql` (orden 0002 → 0003 → 0004 → 0005). Sin notificaciones push (recordatorios dentro de la app).

## Qué añade la Fase 4
Importación de extractos bancarios CSV y Excel (.xlsx): cuenta de destino → fichero → mapeo de columnas → revisión (duplicados, categorías sugeridas, edición) → confirmación atómica → resumen. Historial de importaciones con detalle fila a fila y «deshacer». Migración `20261222000004_import.sql`.

## Qué añade la Fase 3

| Área | Estado |
|---|---|
| Patrimonio neto (activos − pasivos), variación respecto al mes anterior y gráfica de evolución de 12 meses | ✅ calculado desde la BD |
| Carrusel de cuentas (cada tarjeta abre su ficha) y saldo consolidado | ✅ |
| Resumen mensual: ingresos, gastos, balance, tasa de ahorro y gráfica comparativa de 6 meses | ✅ |
| Gráficas accesibles (tooltip, teclado, tabla alternativa) que respetan «ocultar saldos» | ✅ |
| Personalizar el inicio: reordenar, ocultar y mostrar módulos, por usuario | ✅ |
| Inversiones | ✅ valor, capital invertido y rentabilidad reales (Fase 6) |

Actualizar desde la Fase 2: ejecuta la migración `20261221000003_dashboard.sql` (docs/SETUP.md §1c).

Actualizar desde la Fase 1: ejecuta antes la migración `20261220000002_basic_finance.sql` (ver docs/SETUP.md §1b).

## Puesta en marcha rápida

```bash
npm install
cp .env.example .env.local        # y rellena las claves de Supabase (ver docs/SETUP.md)
npm run dev                       # http://localhost:3000
```

El service worker **solo se registra en producción**. Para probar la PWA/offline en local:

```bash
npm run build && npm start
```

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` / `npm start` | Compilación y servidor de producción |
| `npm run typecheck` | TypeScript estricto |
| `npm test` | 79 tests: BD + RLS (Postgres real en memoria), dinero, fechas, outbox/sincronización, colores |
| `npm run test:e2e` | Recorrido completo en Chromium (iPhone 13) contra un Supabase simulado; requiere `npm run build` antes |
| `npm run icons` | Regenera los iconos PNG de la PWA |

## Estructura

```
src/
  app/            rutas (App Router): (app) privadas · (auth) acceso · offline · auth/* callbacks
  components/     ui/ (botón, campos, tarjeta, logo), layout/ (navegación, cabeceras)
  features/       auth · accounts · transactions · offline · privacy · preferences
  lib/            money, dates, color, supabase/, offline/ (Dexie, outbox, sync)
  schemas/        validación Zod (cliente y servidor)
  types/          tipos de filas de la BD
supabase/migrations/   SQL versionado
public/sw.js           service worker
tests/                 db/ (RLS) · unit/
scripts/               e2e, mock de Supabase, generador de iconos
```

**Informes y copias (Fase 7):** informes por semana/mes/trimestre/año/rango con comparativa, cierre mensual con frases calculadas sobre tus datos, exportación a CSV y Excel (movimientos, cuentas, inversiones, deudas, informe), copia de seguridad en JSON con suma de comprobación y restauración con simulacro previo que solo añade lo que falta (nunca sobrescribe). Migración `20261225000007_backup_restore.sql` (orden … → 0006 → 0007).
