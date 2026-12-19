# Retomar el trabajo (para otra cuenta de Claude, Codex u otro agente)

Este archivo es la puerta de entrada para quien llega sin la conversación anterior. Todo lo necesario está en el repo:
no hay memoria guardada fuera de él. Actualízalo cuando cambie el rumbo (no en cada bloque: para eso está PROGRESS.md).

**Última actualización:** 2026-12-19 01:30 UTC. Estado verificado: migraciones **0001–0033 aplicadas** al proyecto real
(`db-apply.sh --estado` → 0 pendientes; `--revisar` → «SIN FALTANTES»); la nube está **vacía** (0 cuentas, 0 productos);
la PC del dueño ya usa `VITE_BACKEND=supabase`; bloque **157 a medias y SIN subir** (ver §2.1); app sin publicar;
función `ai-proxy` sin desplegar.

## 1. Qué leer, en este orden
1. [`CLAUDE.md`](../CLAUDE.md): comandos, arquitectura, convenciones y reglas de trabajo (vale también para Codex: ver
   [`AGENTS.md`](../AGENTS.md)).
2. [`docs/ROADMAP.md`](ROADMAP.md): objetivo del producto, módulos, roles, etapas, orden de trabajo, costos y decisiones
   pendientes del dueño.
3. [`BACKLOG.md`](../BACKLOG.md): las reglas para tomar un bloque (arriba) y cada bloque con su estado y su «Terminado:».
4. La entrada más nueva de [`PROGRESS.md`](../PROGRESS.md) (arriba del todo).
5. [`docs/GUIA.md`](GUIA.md) si necesitas saber cómo se usa la app hoy, pantalla por pantalla.

## 2. Dónde estamos
- **Producto:** Facturo, «el sistema todo en uno para tu negocio». Primer cliente: una tienda/bodega en Perú.
  Dueño del proyecto: **V45C0**. Todo (textos, código, docs) se escribe en **español**.
- **Hecho:** bloques 0–129, 140–147, 150–156, 172–181 y 182–184. Módulos Caja, Vitrina (con Apariencia, Registrar,
  Plantilla, Porciones, precio sugerido), Cuentas (movimiento del día, comprobantes de compra con foto, cuentas por pagar),
  Equipo (usuarios, roles OWNER/ADMIN/VENDEDOR, permisos por casilla, PIN, invitaciones, respaldo y subida a la nube).
- **Base de datos real (Supabase):** migraciones **0001–0033 aplicadas** (última: 0033 = bloque 156, precio sugerido).
  Qué hace cada una: tabla de `supabase/README.md`. Una migración nueva se aplica con `bash scripts/db-apply.sh` y se
  comprueba con `bash scripts/db-apply.sh --revisar` («SIN FALTANTES»). El 2026-12-19 la nube no tenía ninguna cuenta:
  **la primera que se registre queda como dueño del negocio** (tiene que ser V45C0). Pendiente con el dueño: crear esa
  cuenta, poner `FACTURO_SMOKE_EMAIL`/`FACTURO_SMOKE_PASSWORD` en `.env.local` y correr `npm run smoke:supabase` (deja
  un producto y una venta `zz-prueba-`; ver `supabase/README.md`).
- **Pruebas (último commit, bloque 156):** 1090 en verde con `npm test`; `npm run build` pasa (con los dos backends);
  pruebas SQL (32 archivos, más db-check) con `bash scripts/sql-test.sh`.
- **Git:** rama de trabajo `desarrollo` (subido hasta el bloque 156; el 157 está solo en la PC del dueño, ver §2.1). PR #1 `desarrollo → main` abierto: **lo une solo el dueño**.
- **Backend:** por defecto (sin variables) los datos viven en el navegador (IndexedDB). Con `VITE_BACKEND=supabase` en
  `.env.local` la app pide correo y contraseña de Supabase Auth antes del PIN (el primero de un negocio vacío queda como
  dueño) y, desde el bloque 176, **todos los datos van a la nube** (`repo` = `SupabaseRepository`); en ese equipo solo
  entra con PIN la persona de la cuenta. Los demás del equipo se **invitan** desde Equipo (correo) y crean su cuenta con
  «Crear mi cuenta»; el dueño los activa. Lo que ya estaba en el navegador (o un respaldo `.json`) se sube desde Equipo › Respaldo › «Subir mis datos a la nube» (bloque 177: `data/cloudUpload.ts`, solo el dueño, idempotente por id, por partes con resumen; necesita la 0027). La publicación y
  SUNAT esperan al dueño.

### 2.1 Bloque 157 a medias (solo en la PC del dueño)
BACKLOG lo marca `[en curso desde 2026-12-18 10:06 UTC]`, pero **no hay commit**: el trabajo está sin confirmar en la
carpeta del dueño (`src/domain/productLookup.ts`, `registerProposal.ts`, `src/lookup/`, `components/ScanProposal.tsx`,
cambios en `QuickRegister`, `RegisterProductsView`, `SettingsView`, `settings.ts`, `productRegister.ts`…). El 2026-12-19
pasaba `tsc` y fallaba 1 prueba de 1118: `registerProposal.test.ts` › «de punta a punta con LocalRepository: queda activo,
con el código real y el escaneo ya lo encuentra».
- **Si trabajas en esa PC:** termina el 157 desde ese estado (arregla la prueba, revisa si la opción nueva de
  Configuración necesita SQL —la 0033 no la tiene—, PROGRESS, commit `Bloque 157: …`, push).
- **Si clonaste en otra PC o cuenta:** ese código no te llega. Rehaz el 157 desde cero según su texto en BACKLOG; avisa
  al dueño para que descarte su copia local (`git stash`) antes de hacer `git pull`, o habrá conflictos.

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

### 2.3 Publicar (decisión: Cloudflare Pages, plan gratis; lo hace el dueño)
Archivos estáticos: comando `npm run build`, carpeta `dist`, variable `NODE_VERSION=22`, y en Settings › Environment
variables las tres `VITE_*` (`VITE_BACKEND=supabase`, URL y clave publishable; nunca `SUPABASE_DB_URL`). Después, en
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
   - I Catálogo base 154–159 (154–156 hechos, 157 a medias: §2.1): ficha completa, plantilla de bodega, precio sugerido, alta por escaneo (Open Food Facts,
     apagado por defecto), asistente «Cargar mi tienda».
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
- **Nunca:** commit a `main`, `--force`, merge del PR, instalar paquetes npm nuevos, crear cuentas, poner claves en el
  repo (es **público**), publicar la app. Lo que necesite eso se marca `[necesita a V45C0: motivo]` y se salta.
- Cada dato persistido nuevo necesita migración de los datos guardados (con prueba). Dinero en céntimos enteros, precios
  con IGV, días de Lima (`localDayKey`).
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
precios en lote piden ahora su casilla de permiso en la nube (0028, bloque 178; antes dueño o administrador) · las pruebas `zz-prueba-` solo las borra el dueño · hay que ser la PRIMERA cuenta de la nube (quien se registra antes que el dueño bloquea que el dueño reclame el negocio).
