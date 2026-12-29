# Retomar el trabajo (para otra cuenta de Claude, Codex u otro agente)

Este archivo es la puerta de entrada para quien llega sin la conversación anterior. Todo lo necesario está en el repo:
no hay memoria guardada fuera de él. Actualízalo cuando cambie el rumbo (no en cada bloque: para eso está PROGRESS.md).

**Última actualización:** 2026-12-20 17:30 UTC. Estado: migraciones **0001–0033 aplicadas** al proyecto real y la
**0034 pendiente** (`db-apply.sh --estado`); bloques **157–159 terminados y subidos** (Etapas H e I cerradas); la PC del dueño usa
`VITE_BACKEND=supabase` (las pruebas ya no leen eso: usan siempre el backend local); app sin publicar; función
`ai-proxy` sin desplegar.

## 1. Qué leer, en este orden
1. [`CLAUDE.md`](../CLAUDE.md): comandos, arquitectura, convenciones y reglas de trabajo (vale también para Codex: ver
   [`AGENTS.md`](../AGENTS.md)).
2. [`docs/ROADMAP.md`](ROADMAP.md): objetivo del producto, módulos, roles, etapas, orden de trabajo, costos y decisiones
   pendientes del dueño.
3. [`BACKLOG.md`](../BACKLOG.md): las reglas para tomar un bloque (arriba) y cada bloque con su estado y su «Terminado:».
4. La entrada más nueva de [`PROGRESS.md`](../PROGRESS.md) (arriba del todo).
5. [`docs/GUIA.md`](GUIA.md) si necesitas saber cómo se usa la app hoy, pantalla por pantalla.

## 2. Dónde estamos
- **Al 2026-12-25:** hechos 237–244. Nuevo: **Vitrina › Precios y ofertas** (`admin/PricingStudio.tsx`): costos unitarios desde la factura (foto con IA o texto pegado), precio razonable con justificación y plan de ofertas. `ai-proxy` **desplegada** en Supabase con el secreto `GROQ_API_KEY` (lee fotos con `qwen/qwen3.8-27b`; Llama 4 ya no está en Groq): el bloque 226 quedó hecho de paso. Falta: las fotos de facturas reales de V45C0 en `.cache/facturas/` para calibrar y una prueba con sesión real (la nube aún no tiene `FACTURO_SMOKE_EMAIL`). La CLI de Supabase en modo agente pide `--yes` (permitido por las reglas).
- **Al 2026-12-23:** hechos 196–198 (licencias, Playwright, axe) y la **Etapa C2 220–229** salvo **226** (encender la IA:
  V45C0 guarda `GROQ_API_KEY` y las demás como secretos de Supabase y despliega `ai-proxy`). C2 = pitido grabado,
  sesión recordada, cantidad rápida en la cámara, pantalla Escanear, Inicio en vino y azul marino (tema de fábrica nuevo),
  cadena de IA gratuita (Groq → Gemini → OpenRouter → Claude al final; probada en real con Groq), recolector de precios
  (`npm run precios:mercado`) y Vitrina › Mercado. Migración 0037 **aplicada** el 2026-12-25 (respaldo `.cache/respaldos/2026-12-25_035539_antes-0037`).
  Lo siguiente en el BACKLOG: el bloque 199 (Etapa U). Pruebas: 1289 con `npm test`; SQL 37 archivos.
- **Plan vigente (2026-12-21):** Etapas U a Y, bloques 196–219 (herramientas, sistema de diseño, rediseño pantalla por
  pantalla, CI, playbook y portafolio), antes del Almacén. El porqué y el orden: [`docs/PLAN-REDISENO.md`](PLAN-REDISENO.md).
- **Producto:** Facturo, «el sistema todo en uno para tu negocio». Primer cliente: una tienda/bodega en Perú.
  Dueño del proyecto: **V45C0**. Todo (textos, código, docs) se escribe en **español**.
- **Hecho:** bloques 0–129, 140–147, 150–159, 172–181 y 182–184. Módulos Caja, Vitrina (con Apariencia, Registrar,
  Plantilla, Porciones, precio sugerido), Cuentas (movimiento del día, comprobantes de compra con foto, cuentas por pagar),
  Equipo (usuarios, roles OWNER/ADMIN/VENDEDOR, permisos por casilla, PIN, invitaciones, respaldo y subida a la nube).
- **Base de datos real (Supabase):** migraciones **0001–0033 aplicadas** y **0034 pendiente** (bloque 157, interruptor de Open Food Facts).
  Qué hace cada una: tabla de `supabase/README.md`. Una migración nueva se aplica con `bash scripts/db-apply.sh` y se
  comprueba con `bash scripts/db-apply.sh --revisar` («SIN FALTANTES»). El 2026-12-19 la nube no tenía ninguna cuenta:
  **la primera que se registre queda como dueño del negocio** (tiene que ser V45C0). Pendiente con el dueño: crear esa
  cuenta, poner `FACTURO_SMOKE_EMAIL`/`FACTURO_SMOKE_PASSWORD` en `.env.local` y correr `npm run smoke:supabase` (deja
  un producto y una venta `zz-prueba-`; ver `supabase/README.md`).
- **Pruebas (bloque 158):** 1128 en verde con `npm test`; `npm run build` pasa (con los dos backends);
  pruebas SQL (34 archivos, más db-check) con `bash scripts/sql-test.sh`.
- **Git:** rama de trabajo `desarrollo` (todo subido). PR #1 `desarrollo → main` abierto: **lo une solo el dueño**.
- **Backend:** por defecto (sin variables) los datos viven en el navegador (IndexedDB). Con `VITE_BACKEND=supabase` en
  `.env.local` la app pide correo y contraseña de Supabase Auth antes del PIN (el primero de un negocio vacío queda como
  dueño) y, desde el bloque 176, **todos los datos van a la nube** (`repo` = `SupabaseRepository`); en ese equipo solo
  entra con PIN la persona de la cuenta. Los demás del equipo se **invitan** desde Equipo (correo) y crean su cuenta con
  «Crear mi cuenta»; el dueño los activa. Lo que ya estaba en el navegador (o un respaldo `.json`) se sube desde Equipo › Respaldo › «Subir mis datos a la nube» (bloque 177: `data/cloudUpload.ts`, solo el dueño, idempotente por id, por partes con resumen; necesita la 0027). La publicación y
  SUNAT esperan al dueño.

### 2.2 Configurar `.env.local` (no va en git: el repo es público)
Plantilla: `.env.example`. Para otra PC hay que pasarlo por un canal privado (nunca por el repo, un issue o un chat
público). Claves:

| Variable | Para qué | De dónde sale |
|---|---|---|
| `VITE_BACKEND` | `supabase` = datos en la nube (lo que usa el dueño); `local` o ausente = solo en el navegador | — |
| `VITE_SUPABASE_URL` | URL del proyecto (pública, va dentro de la app) | Supabase › Project Settings › API |
| `VITE_SUPABASE_ANON_KEY` | clave **publishable**/anon (pública). Una `sb_secret_…` la rechaza la app | mismo lugar |
| `SUPABASE_DB_URL` | solo scripts de la PC (`db-apply.sh`); **nunca** con prefijo `VITE_` | Supabase › Connect › Session pooler |
| `FACTURO_SMOKE_EMAIL` / `_PASSWORD` | solo `npm run smoke:supabase` (cuenta del dueño) | la cuenta del dueño |

`PROYECT_URL` (si aparece) no la usa nada. Vite lee `.env.local` al arrancar: tras cambiarlo, reiniciar `npm run dev`.

### 2.3 Publicar (decisión del dueño 2026-12-21: Cloudflare **Workers**, plan gratis; lo hace el dueño)
Archivos estáticos y, desde el bloque 232, un Worker pequeño (`worker/index.ts`) que solo atiende `/api/precios`
(precios de mercado en vivo; no usa claves ni variables). `wrangler.jsonc` publica `./dist` con el nombre `facturo`
(debe ser igual al nombre del proyecto en Cloudflare); `run_worker_first` hace que solo `/api/*` pase por el Worker.
Búsqueda web de precios (bloques 235 y 237, opcional): cadena Tavily → Serper → Brave → SerpApi; se usan las que
tengan clave, en ese orden, y la que agota su cupo o falla queda en pausa (cupo 1 h, clave mala 6 h, caída 1 min).
Secretos del Worker (panel: Worker › Settings › Variables and Secrets, tipo Secret, o `npx wrangler secret put …`):
`TAVILY_API_KEY`, `SERPER_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SERPAPI_API_KEY`. En la PC, las mismas en `.env.local`.
Sin ninguna la app consulta solo las tiendas (Plaza Vea, Metro, Wong, Tottus, Makro).
Protección de `/api/precios` (bloque 238, `src/domain/apiGuard.ts`): solo responde a la propia app (403 a otras webs y
scripts), guarda 24 h cada respuesta completa en la caché de Cloudflare (la segunda consulta del mismo producto no gasta
cupo) y limita a 30 consultas por minuto por IP con el binding `PRECIOS_LIMIT` de `wrangler.jsonc` (gratis, no hay que
crear nada). `public/_headers` pone las cabeceras de seguridad de la app (sin marcos ajenos, nosniff, HSTS, cámara y
micrófono solo para la app). wrangler va fijado en `devDependencies` (4.172.1: la última que acepta Node 22.12; la
4.173+ pide 22.19); para revisar sin publicar: `npx wrangler deploy --dry-run --outdir .cache/wrangler-dry`.
Tope de créditos y caché larga (bloque 239, `src/domain/webBudget.ts` + Durable Object `worker/preciosStore.ts`,
declarado en `wrangler.jsonc`, tipo SQLite, gratis): cada buscador tiene un tope bajo su cuota gratis (Tavily 1.400/mes
de 1.500, Brave 900, SerpApi 230, Serper 200/mes y 2.400 en total) gastado a ritmo durante el mes de Lima (día d de D:
como mucho tope × d/D + 10 %); al llegar al tope se salta al siguiente y, sin ninguno, solo tiendas: **nunca entra a la
parte de pago**. Si el contador no responde, no se gasta. Lo que dijo la web de un producto se reusa 7 días (3 si no
encontró nada). Probar el Worker de verdad en la PC: `npm run build` y `npx wrangler dev --local --port 8799` (lee
`.env.local` solo en local; `wrangler deploy` no sube ese archivo); su estado queda en `.wrangler/` (ignorado por git). En Workers & Pages › Create application, conectar `Vasco2510/Facturo`: comando de
compilación `npm run build`, publicación `npx wrangler deploy`, rama `desarrollo` hasta que se fusione el PR. Las
variables van como **variables de compilación** (Build variables), no las del Worker en ejecución, porque Vite las
incrusta al compilar: `NODE_VERSION=22`, `VITE_BACKEND=supabase`, URL y clave publishable; nunca `SUPABASE_DB_URL`.
Después, en
Supabase › Authentication › URL Configuration: **Site URL** = la dirección publicada (el enlace de confirmación del
correo lleva ahí; la app no manda `emailRedirectTo`) y agregarla en Redirect URLs. La app no usa rutas por URL, así que
no hace falta `_redirects`. El service worker solo se registra en producción.

## 3. Hacia dónde vamos (orden de los próximos bloques)
0. **Etapa S** 172–178 hechos (base de datos real en Supabase; reglas extra en el comentario de BACKLOG). Falta con el dueño el checklist de PROGRESS.md (bloque 178): cuenta del dueño, smoke real, login real, invitación real;
   la Etapa R 182–184 hecha y
   185 (encender la IA) espera al dueño.
   Después, **Etapa T** 179+ (diseño, solo CSS).
1. **MVP de la tienda** (pedido del dueño el 2026-12-17):
   - H Granel 150–153 (150–153 hechos): vender sin código por peso, monto o porción.
   - I Catálogo base 154–159 (154–159 hechos): ficha completa, plantilla de bodega, precio sugerido, alta por escaneo (Open Food Facts,
     apagado por defecto), asistente «Cargar mi tienda».
   - I2 Catálogo base propio 186–189 (hechos): tabla `catalog_base` (0035) cargada el 2026-12-20 con 6230
     productos de Perú (Open Food Facts y hermanas + plantilla). Para recargar: `node scripts/off-extract.mjs todas` →
     `npm run catalog:build` → `bash scripts/db-apply.sh --catalogo` (repetible, no pisa lo corregido a mano).
     Al escanear, la app lo usa (188, copia en el celular); el dueño lo corrige en Vitrina › Catálogo base (189).
   - I3 Registro claro, por voz y con trazabilidad 190–195 (hechos 2026-12-22): `docs/UX.md` (Norman, Nielsen,
     Shneiderman), pitido de caja, guía «Qué decir» y «Dictar» en el formulario, `Product.audit` + Vitrina › Registros,
     avisos de datos incompletos por peso, migración 0036 (aplicada).
   - J Almacén 160–167: módulo nuevo con lotes y vencimientos, estadísticas, proyecciones, pedido de la semana,
     evaluador de promociones y sobrestock.
   - K Asistente IA 168–170: IA intercambiable («Sin IA» por defecto), recomendación de la semana, ordenar catálogo.
2. **Finanzas** 130–137 y **Calidad** 138.
3. **Con el dueño** (no tomar): 26–32, 139, 171 — Supabase, login real, publicar, SUNAT, OCR/IA con clave.

Siempre manda el BACKLOG: se toma el **primer** bloque `[todo]` en el orden del archivo.

## 4. Reglas que no se negocian
- Un bloque por vez, con su criterio «Terminado:». `npm test` y `npm run build` deben pasar (y `bash scripts/sql-test.sh`
  si tocaste `supabase/`).
- Al terminar: marcar `[hecho AAAA-MM-DD]` en BACKLOG, entrada nueva arriba en PROGRESS, un commit
  `Bloque N: título` en `desarrollo` y `git push origin desarrollo`.
- **Paquetes npm:** permitidos desde el 2026-12-21 si cumplen [`docs/PAQUETES.md`](PAQUETES.md).
- **Permisos (V45C0, 2026-12-25): todo está permitido menos pagar servicios.** Se puede publicar, cargar secretos desde
  `.env.local`, aplicar migraciones (con respaldo) y unir el PR `desarrollo → main` cuando pasan pruebas, build y CI.
  **Nunca:** commit directo a `main`, `--force`, claves en el repo (es **público**) ni nada que cueste dinero. Lo que
  necesite pago o una decisión real del dueño se marca `[necesita a V45C0: motivo]` y se salta.
- Cada dato persistido nuevo necesita migración de los datos guardados (con prueba). Dinero en céntimos enteros, precios
  con IGV, días de Lima (`localDayKey`).
- **Los datos del dueño no se pierden:** las migraciones solo agregan (lo vigila `migrationSafety.test.ts`) y
  `db-apply.sh` respalda antes de cambiar la base. Restaurar: `bash scripts/db-restore.sh <carpeta> --confirmo-reemplazar`.
  Los respaldos (`.cache/respaldos/`) tienen datos reales: nunca al repo ni a un chat. Ver `supabase/README.md`.
- Cada tanda/etapa termina con su bloque SQL (migración + prueba en `supabase/tests/` + fila en `supabase/README.md`).

## 5. Entorno (lo que costó descubrir)
- Node 22 y npm 11 (probado con v22.16.0 / 11.4.1). Primera vez: `npm install`.
- En Windows con el proyecto en la unidad `Z:`, `npm test` puede fallar en Git Bash con «Cannot read properties of
  undefined (reading 'config')»: correrlo en **PowerShell**.
- Pruebas SQL: necesitan **PostgreSQL 16** instalado (en Windows busca `C:\Program Files\PostgreSQL\16\bin`). El script
  crea un clúster temporal en `.cache/pgtest` (puerto 5439, locale ICU es-PE) y no toca otro Postgres. Con locale C la
  prueba 13 falla.
- Una prueba de `activity.test.ts` es lenta bajo carga: tiene timeout de 20 s a propósito.
- `scripts/cloud-session.sh` es de sesiones viejas en la nube; en una PC no se usa.
- **Base real (Supabase):** `bash scripts/db-apply.sh` aplica las migraciones pendientes al proyecto de `SUPABASE_DB_URL`
  (`.env.local`, cadena del Session pooler; nunca imprimirla ni commitearla), `--estado` dice qué falta aplicar y
  `--revisar` corre `scripts/db-check.sql`. Una migración aplicada no se edita: va una nueva, y lo que crea se suma a
  las listas de `db-check.sql`. Nunca cargar `seed.sql` en el proyecto real. Si el pooler rechaza la clave, no
  reintentar en bucle (bloquea la IP).
- Si clonas en otra PC: `git clone https://github.com/Vasco2510/Facturo.git`, luego `git switch desarrollo`.

## 6. Cómo retomar según la herramienta

### Claude Code (esta u otra cuenta)
Abre Claude Code en la carpeta del proyecto. `CLAUDE.md` se carga solo. Escribe:
```
Lee docs/RETOMAR.md y sigue sus indicaciones. Haz el siguiente bloque pendiente del BACKLOG.
```
Para trabajar en automático varias horas (scheduler cada 10 minutos, un agente en segundo plano por bloque):
```
/loop 10m Tick del scheduler de Facturo: si ya son las HH:MM de Lima, detén el loop. Si el bloque en curso de
BACKLOG.md tiene su agente corriendo, déjalo. Si no hay bloque en curso, marca el primer [todo] como
[en curso desde AAAA-MM-DD HH:MM UTC] y lanza un agente en segundo plano que haga SOLO ese bloque según las reglas de
BACKLOG.md y docs/RETOMAR.md (pruebas, build, commit 'Bloque N: título' y push a desarrollo). Si no quedan [todo],
detén el loop.
```
El loop vive mientras la sesión esté abierta. `claude --continue` retoma la última conversación **de esa cuenta en esa
PC**; desde otra cuenta no hay conversación que retomar: por eso existe este archivo.

### Codex (u otro agente que lea AGENTS.md)
`AGENTS.md` se carga solo y remite a CLAUDE.md y a este archivo. Escribe:
```
Lee AGENTS.md, CLAUDE.md y docs/RETOMAR.md. Haz el siguiente bloque pendiente de BACKLOG.md siguiendo sus reglas,
y al terminar haz el commit y el push a desarrollo.
```
Codex no tiene el `/loop` de Claude Code: pide un bloque por mensaje (o «haz los siguientes 3 bloques, uno por commit»).

### Si dos herramientas trabajan a la vez
No lo hagas sobre la misma carpeta. Si es inevitable: cada una toma un bloque distinto, márcalo `[en curso desde …]` y
haz `git pull` antes de empezar y antes de hacer push.

## 7. Decisiones tomadas por agentes que el dueño aún no revisó
(Detalle en PROGRESS.md, resumen del 2026-12-17.) Un usuario inactivo no puede hacer nada, aunque sea dueño · el primero
que abre la app crea el PIN del Dueño si no hay · importar es todo o nada · los retiros del dueño no cuentan como gasto ·
anular un comprobante puede dejar stock negativo · el costo del producto no tiene historial propio (solo bitácora) · el
vendedor ve Historial y Cierre dentro de Cuentas · (176) en la nube solo entra con PIN la persona de la cuenta de Supabase ·
un usuario nuevo de la nube es una invitación por correo que queda desactivada hasta que el equipo la active · autorizar
con el PIN de otro deja un permiso de un solo uso de 10 minutos · recepción, merma, conteo, devolución a proveedor y
precios en lote piden ahora su casilla de permiso en la nube (0028, bloque 178; antes dueño o administrador) · las pruebas `zz-prueba-` solo las borra el dueño · hay que ser la PRIMERA cuenta de la nube (quien se registra antes que el dueño bloquea que el dueño reclame el negocio) · (241–244) los pesos del precio sugerido (costo 0.45, mercado 0.40, actual 0.15; +5 % de bodega; ±15 % por vez; −4 %/+3 % por rotación) y las reglas de ofertas (≥ 8 % de margen, ≤ 25 % de descuento, 60 días de stock, 14 días de promoción) son valores de partida: se cambian en la pantalla y se guardan por equipo · en el celular las pestañas de un módulo van en una fila que se desliza · el gris secundario (`--muted`) se oscureció lo justo para 4.5:1 en todos los temas. · (160) Inventario pasó de Cuentas a Almacén (los enlaces viejos a `cuentas/inventario` abren Almacén); los permisos «ver el almacén», «armar pedidos» y «usar el asistente» se agregan recién con los bloques que los usan (164, 166, K), para no mostrar casillas que no hacen nada. · (161) los lotes de vencimiento no se guardan: se reconstruyen de los movimientos (cada venta sale del lote que vence primero; lo que había antes de anotar fechas es el lote «anterior» y sale primero; la merma «vencido» saca de los lotes con fecha); en Vencimientos ya no se elige con cuántos días avisar: siempre vencidos / 7 / 15 / 30 días. · (162) Almacén › Estadísticas se ve con el permiso «ver reportes» (el mismo de Finanzas › Reportes); un vendedor con ese permiso ve ahora el módulo Almacén solo con esa pantalla. · (163) la proyección pesa las últimas 8 semanas completas 8…1 (la más nueva pesa más) y el ajuste por día de la semana sale de toda la tienda, no de cada producto (por producto hay pocos datos); la ganancia esperada usa el precio y el costo actuales. · (164) el pedido de la semana usa 7 días + 2 de seguridad por defecto; con presupuesto se prioriza la clase ABC (28 días) y luego la venta esperada en soles; «Pedido por ventas» de Por reponer se quitó (ahora es Pedido de la semana); la casilla «armar pedidos» queda para el 167 y mientras tanto basta «registrar compras». · (165) el evaluador de promociones supone 2 % mensual de costo del dinero (editable en la pantalla), que un pedido normal cubre 7 días y que más de 30 días para venderlo es «con cuidado»; lo que llega se vende después del stock que ya hay. · (166) el Resumen es la primera pantalla del Almacén y se ve con cualquier permiso de sus pantallas (registrar compras, ajustar stock, ver reportes o cambiar precios) hasta la casilla «ver el almacén» del 167. · (167) las casillas «Ver el almacén» (Resumen) y «Armar pedidos» (Pedido de la semana) existen desde el 167: quien ya veía esas pantallas las recibió una vez (registrar compras → las dos; ajustar stock, ver reportes o cambiar precios → ver el almacén); después el dueño puede desmarcarlas. Los lotes y vencimientos también se ven con ajustar stock o registrar compras (Inventario › Vencimientos). La proyección de la nube (`sales_projection`) es la simple, sin el ajuste por día de la semana. El vencimiento por línea del comprobante no viaja en «Subir a la nube» (los ingresos ya aplicados sí llevan su fecha). · (168) la «API compatible con OpenAI» se llama desde el equipo con la clave que escriba el dueño, guardada solo en ese equipo (no en la nube ni en respaldos); el tope de gasto (por defecto US$ 1 y 200 consultas al mes) se estima con los tokens que diga la API y los precios que anote el dueño; la IA solo ordena y explica hechos ya calculados: si su explicación trae una cifra que no está en el hecho, se usa el texto de las reglas. · (169) la recomendación de la semana vive dentro de Almacén › Resumen (no es otra pestaña), empieza siempre con «Sin IA» y lo aceptado / editado / descartado no se guarda (al volver se arma de nuevo con los datos del día). · (170) «Ordenar catálogo» solo parte nombres escritos todo en mayúsculas (los importados); a un nombre escrito a mano solo le propone la categoría que falte, y nunca pisa marca, contenido o categoría ya cargados. Las categorías que se proponen son las de la tienda más las conocidas de bodega. A la IA solo viajan los nombres y las categorías; usa el mismo tope del mes que los consejos del Almacén. · (130) las ventas y compras no se copian a Finanzas: se calculan cada vez desde la app (ventas por día y cuenta: efectivo = caja, tarjeta/Yape/Plin/transferencia = banco; compras al contado al aplicarse, en caja; las a crédito cuando se pagan). Para corregir una de esas se guarda un registro que la reemplaza. Hasta el bloque 137 los registros a mano solo viven en el equipo (backend local).
