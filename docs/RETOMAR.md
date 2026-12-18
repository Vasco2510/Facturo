# Retomar el trabajo (para otra cuenta de Claude, Codex u otro agente)

Este archivo es la puerta de entrada para quien llega sin la conversación anterior. Todo lo necesario está en el repo:
no hay memoria guardada fuera de él. Actualízalo cuando cambie el rumbo (no en cada bloque: para eso está PROGRESS.md).

**Última actualización:** 2026-12-18 (bloque 156: precio sugerido desde el costo, migración **0033 sin aplicar** —además de las 0030–0032 pendientes—; antes, 155: plantilla de bodega; 154b: nombre completo; bloque 154: ficha de producto más completa, migración **0031 sin aplicar**; antes, 153: merma y margen del granel; antes, 152: guía de porciones; 151: granel en la Caja; migraciones 0001–0029 aplicadas al proyecto real, **0030 sin aplicar** (la aplica la sesión principal); función `ai-proxy` sin desplegar; falta la cuenta del dueño para las pruebas reales).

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
- **Hecho:** bloques 0–129, 140–147, 150–156, 172–181 y 182–184. Módulos Caja, Vitrina (con Apariencia), Cuentas (movimiento del día y comprobantes
  de compra con foto, lectura del texto, revisión, aplicar y anular; cuentas por pagar y lista de comprobantes con CSV), Equipo (usuarios, roles OWNER/ADMIN/VENDEDOR, permisos por casilla,
  PIN). SQL de Supabase hasta la migración 0031 (0031 = bloque 154: ficha de producto — marca, contenido, nota, unidades por caja, IGV, perecible, ubicación, stock máximo, alias, unidad SUNAT y `suppliers.lead_days`, con `save_products`, `catalog_products` y la bitácora actualizados; 0030 = bloque 151: `register_sale` acepta `bulk` por línea (monto, porción, peso) y la base recalcula; 0029 = bloque 150: `products.bulk`; 0028 = bloque 178: recepción, merma, conteo, devolución a proveedor y precios en lote piden su casilla de permiso en vez de «administrador», limpieza de pruebas solo del dueño, `ai_release_query` con permiso y anon sin EXECUTE en `public`; 0027 = bloque 177: `import_history`, la carga de la historia del equipo, solo el dueño; 0026 = bloque 176: importar en la nube, invitaciones del equipo, PIN revisado en la base y autorización con el PIN de otro como permiso de un solo uso; 0025 = limpieza de la prueba de caja; 0024 = tope mensual de la IA, la función `supabase/functions/ai-proxy/` espera el bloque 185). **0001–0029 ya aplicadas al proyecto real** (0029 = bloque 150, formas de venta a granel); las **0030** (bloque 151: `register_sale` con granel por monto y porción, `sale_items.no_stock`) y **0031** faltan (las aplica la sesión principal): `bash scripts/db-apply.sh` y luego `--revisar` («SIN FALTANTES»). Después, las
  pruebas contra el proyecto real (producto y venta `zz-prueba-`): `npm run smoke:supabase` con `FACTURO_SMOKE_EMAIL`/`FACTURO_SMOKE_PASSWORD` (cuenta
  del dueño) en `.env.local` (ver `supabase/README.md`).
- **Pruebas:** 1060 en verde (139 archivos) con `npm test`; `npm run build` pasa (con los dos backends); pruebas SQL (30 archivos, más db-check) con
  `bash scripts/sql-test.sh`.
- **Git:** rama de trabajo `desarrollo` (todo subido). PR #1 `desarrollo → main` abierto: **lo une solo el dueño**.
- **Backend:** por defecto (sin variables) los datos viven en el navegador (IndexedDB). Con `VITE_BACKEND=supabase` en
  `.env.local` la app pide correo y contraseña de Supabase Auth antes del PIN (el primero de un negocio vacío queda como
  dueño) y, desde el bloque 176, **todos los datos van a la nube** (`repo` = `SupabaseRepository`); en ese equipo solo
  entra con PIN la persona de la cuenta. Los demás del equipo se **invitan** desde Equipo (correo) y crean su cuenta con
  «Crear mi cuenta»; el dueño los activa. Lo que ya estaba en el navegador (o un respaldo `.json`) se sube desde Equipo › Respaldo › «Subir mis datos a la nube» (bloque 177: `data/cloudUpload.ts`, solo el dueño, idempotente por id, por partes con resumen; necesita la 0027). La publicación y
  SUNAT esperan al dueño.

## 3. Hacia dónde vamos (orden de los próximos bloques)
0. **Etapa S** 172–178 hechos (base de datos real en Supabase; reglas extra en el comentario de BACKLOG). Falta con el dueño el checklist de PROGRESS.md (bloque 178): cuenta del dueño, smoke real, login real, invitación real;
   la Etapa R 182–184 hecha y
   185 (encender la IA) espera al dueño.
   Después, **Etapa T** 179+ (diseño, solo CSS).
1. **MVP de la tienda** (pedido del dueño el 2026-12-17):
   - H Granel 150–153 (150–153 hechos): vender sin código por peso, monto o porción.
   - I Catálogo base 154–159 (154 hecho): ficha completa, plantilla de bodega, precio sugerido, alta por escaneo (Open Food Facts,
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
