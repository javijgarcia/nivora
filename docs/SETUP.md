# Puesta en marcha: Supabase + Vercel + iPhone

Todo con planes gratuitos. Tiempo estimado: 20–30 min.

## 1. Supabase (base de datos y login)

1. Crea cuenta en <https://supabase.com> → **New project**. Elige una región de la UE (p. ej. Frankfurt) y guarda la contraseña de la base de datos.
   - Recomendado: **dos proyectos**, `nivora-dev` (pruebas) y `nivora-prod` (tus datos reales).
2. **Aplica la migración.** Opción simple: *SQL Editor → New query* → pega el contenido de
   `supabase/migrations/20261210000001_foundation.sql` → **Run**. Debe terminar sin errores.
   (Opción CLI: `npx supabase link --project-ref <ref>` y `npx supabase db push`.)
3. **Authentication → URL Configuration**
   - *Site URL*: `http://localhost:3000` (en prod, tu dominio de Vercel).
   - *Redirect URLs*: añade `http://localhost:3000/**` y `https://TU-APP.vercel.app/**`.
4. **Authentication → Sign In / Providers → Email**
   - Para uso personal puedes desactivar **Confirm email** (entras al registrarte). Si lo dejas activo, abre el email desde el **mismo navegador/dispositivo** donde te registraste.
   - Sube la longitud mínima de contraseña a 8 o más.
5. **Una vez creada tu cuenta**, desactiva *Allow new users to sign up* (mismo menú de Auth). Así nadie más puede registrarse en tu proyecto. Cuando quieras abrirla a más gente, vuelves a activarlo.
6. **Project Settings → API** → copia:
   - `Project URL`
   - La clave pública: **publishable key** (`sb_publishable_…`) o, en proyectos antiguos, `anon`.
   - ⚠️ **No uses nunca la `service_role` / secret key** en esta app: no la necesita y daría acceso total a tus datos.

### 1b. Actualizar a la Fase 2 (si ya tienes la Fase 1 funcionando)

*SQL Editor → New query* → pega `supabase/migrations/20261220000002_basic_finance.sql` → **Run**. Es aditiva: no toca tus datos. Aplícala **antes** de desplegar la nueva versión en Vercel (si no, Actividad fallará porque no existirá `search_transactions`). Orden: 1) migración, 2) subir código y desplegar.

### 1c. Actualizar a la Fase 3

Mismo procedimiento: *SQL Editor* → pega `supabase/migrations/20261221000003_dashboard.sql` → **Run** (aditiva). Aplícala antes de desplegar. Si despliegas antes, el inicio sigue funcionando pero los módulos de patrimonio y resumen mostrarán un aviso hasta que la apliques. Requiere haber aplicado antes la 0002.

### 1d. Actualizar a la Fase 4

*SQL Editor* → pega `supabase/migrations/20261222000004_import.sql` → **Run** (aditiva; requiere la 0002 y la 0003). Aplícala **antes** de desplegar: sin ella, `/imports` mostrará error al cargar. Orden de las tres: 0002 → 0003 → 0004. No hay variables de entorno nuevas ni claves nuevas.

### 1e. Actualizar a la Fase 5

*SQL Editor* → pega `supabase/migrations/20261223000005_planning.sql` → **Run** (aditiva; requiere 0002, 0003 y 0004). Orden de las cuatro: 0002 → 0003 → 0004 → 0005. Aplícala **antes** de desplegar: sin ella, el calendario, presupuestos y objetivos mostrarán un aviso (el resto de la app sigue funcionando). No hay variables ni claves nuevas.

**Recomendado — generar las recurrencias sin abrir la app (opcional).** Por defecto las ocurrencias previstas se generan al abrir las pantallas de planificación. Para que se generen a diario aunque no abras la app, activa la extensión **pg_cron** (*Database → Extensions*) y ejecuta en el *SQL Editor*:

```sql
select cron.schedule('nivora-materialize', '5 3 * * *',
  $$select public.materialize_recurring_all(current_date)$$);
```

(No lo he podido probar contra un Supabase real: el test usa Postgres en memoria, que no ejecuta `pg_cron`. Si no lo programas, nada se rompe.)

### 1f. Actualizar a la Fase 6 (deudas e inversiones)

*SQL Editor* → pega `supabase/migrations/20261224000006_wealth.sql` → **Run** (aditiva; requiere 0002–0005). Orden: 0002 → 0003 → 0004 → 0005 → 0006. Sin ella, Deudas e Inversiones muestran un aviso y el resto sigue funcionando.

**Fase 7:** *SQL Editor* → pega `supabase/migrations/20261225000007_backup_restore.sql` → **Run** (aditiva; requiere 0002–0006; orden …→ 0006 → 0007). Solo añade la función de restauración de copias. Sin ella, Informes y Exportar funcionan igual; solo falla «Restaurar» (la app lo avisa). Exportar y restaurar usan únicamente tu sesión y la clave pública, nunca la `service_role`.

**Claves de cotizaciones (opcionales; sin ellas todo funciona con precio manual).** Van SOLO en variables de entorno del servidor (Vercel → *Settings → Environment Variables*, y `.env.local`). Nunca con prefijo `NEXT_PUBLIC_` y **NUNCA pongas aquí la `service_role` key**.

| Proveedor | Para qué | Cómo conseguir la clave | Variable | Plan gratuito |
|---|---|---|---|---|
| Twelve Data | Acciones | Regístrate en twelvedata.com → *API Keys* | `TWELVEDATA_API_KEY` | Basic: 8 peticiones/min y 800/día. Confirmadas acciones de EE. UU.; **las bolsas europeas no las he podido confirmar en el plan gratuito**. Sus condiciones no lo licencian para uso comercial o público: vale para uso personal. |
| CoinGecko | Cripto en EUR | Sin clave funciona (límite bajo, unas 5 peticiones/min). Opcional: clave *Demo* gratuita en coingecko.com/api | `COINGECKO_API_KEY` (opcional) | Exige atribución a CoinGecko (la app la indica) |
| Frankfurter (BCE) | Tipos de cambio | Sin clave | — | Sin límites relevantes para uso personal |
| Manual | Fondos y lo que no tenga proveedor | — | — | Tú anotas precio y fecha |

Tras añadir una variable en Vercel hay que **redesplegar**. En la ficha de cada acción el identificador de Twelve Data va como `SÍMBOLO:BOLSA` (p. ej. `AAPL:NASDAQ`) y el de CoinGecko es su «id» (`bitcoin`, `ethereum`…). Opcionales solo para pruebas: `TWELVEDATA_BASE_URL`, `COINGECKO_BASE_URL`, `FX_BASE_URL`.

> Importante: los proveedores solo se han probado con respuestas simuladas, no contra las APIs reales (en mi entorno no hay red ni claves). El formato v2 de Frankfurter no está verificado; el lector es tolerante y también prueba el v1. Si una cotización falla, la app lo dice y mantiene el último precio.

## 2. Variables de entorno

```bash
cp .env.example .env.local
```

```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

Las variables `NEXT_PUBLIC_*` acaban en el navegador. Es seguro **porque RLS protege los datos** (probado en `tests/db`), pero por eso mismo nunca pongas aquí un secreto.

## 3. Probar en local

```bash
npm install
npm run dev          # desarrollo (sin service worker)
# para probar PWA + offline:
npm run build && npm start
```

Regístrate en `/register`. La primera vez se crean automáticamente tu perfil, preferencias y las categorías por defecto.

## 4. Vercel (publicar)

1. Sube el proyecto a un repositorio de GitHub (el `.gitignore` ya excluye `.env*`).
2. <https://vercel.com> → **Add New → Project** → importa el repo (framework: Next.js, sin cambiar nada).
3. En **Environment Variables** añade las tres variables de arriba usando el proyecto Supabase **de producción** y `NEXT_PUBLIC_SITE_URL=https://TU-APP.vercel.app`.
4. Deploy. Después, vuelve a Supabase y añade esa URL en *Site URL* y *Redirect URLs* (paso 1.3).

## 5. Instalar en el iPhone y probar el modo offline

1. Abre la URL en **Safari** (no en Chrome) → botón Compartir → **Añadir a pantalla de inicio**.
2. Abre Óbolos desde el icono, inicia sesión y deja que cargue **una vez con conexión** (así guarda cuentas y categorías en el dispositivo).
3. Crea al menos una cuenta.
4. **Modo avión** → abre Óbolos desde el icono → debe mostrar "Sin conexión" con el formulario → registra un gasto → debe decir "Guardado en el dispositivo".
5. Quita el modo avión → abre Óbolos → el movimiento debe aparecer en *Actividad* y el saldo actualizarse.

### Lista de comprobación en iPhone (no he podido probarla yo)

- [ ] La app se instala y abre a pantalla completa con el icono "N".
- [ ] La barra de estado (hora/batería) se lee bien en modo claro y oscuro. *(Configurado como `default`; si se ve mal, se cambia en `src/app/layout.tsx`.)*
- [ ] Al abrir sin red aparece la pantalla offline y no el error de Safari.
- [ ] Los movimientos registrados sin red siguen ahí tras cerrar la app del todo y reabrirla.
- [ ] Al volver la red se sincronizan solos (puede tardar unos segundos tras abrir la app).
- [ ] Teclado numérico al escribir el importe; sin zoom al enfocar campos.
- [ ] Zona segura inferior: la barra de navegación no queda tapada por la barra de gestos.
- [ ] Pantalla de carga (splash): iOS puede mostrar una pantalla en blanco unos instantes al abrir; es cosmético y se mejora con imágenes de arranque en una fase posterior.

## 6. Mantenimiento

- **Proyecto pausado por inactividad (plan gratuito):** entra al panel de Supabase y pulsa *Restore*; los datos se conservan. Usar la app con regularidad lo evita.
- **Copia de seguridad:** hasta que llegue la exportación (Fase 7), Supabase → *Database → Backups* (según plan) o `pg_dump`. Hazlo antes de cambios grandes.
- **Cambios de esquema:** siempre como migración nueva en `supabase/migrations/` (nunca editando la anterior una vez aplicada en producción).
