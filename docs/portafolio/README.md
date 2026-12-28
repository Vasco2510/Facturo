# Facturo: caso de estudio

**Un punto de venta y back office completo para una bodega peruana, construido con agentes de IA en bloques
verificables.** Funciona sin internet desde el celular o la PC, y pasa a la nube cuando el negocio lo necesita.

> Demo local con datos ficticios: `npm install && npm run demo` → http://localhost:5173 (PIN `123456`).
> Ver [cómo publicar la demo](#publicar-la-demo-plan-gratis).

![Análisis de la demo: ventas de 30 días contra los 30 anteriores, ganancia, horas pico y medios de pago](img/demo-analisis.png)

## El problema
Una bodega de barrio vende cientos de productos con y sin código de barras: arroz a granel, «S/ 0.50 de apio», pan por
bolsa. Fía a sus vecinos, cobra con Yape y efectivo, y compra a varios proveedores con facturas en papel. Sus problemas
concretos:
- **La caja tiene que ser rápida y no puede depender del internet del barrio.**
- **Cargar el catálogo a mano es imposible:** son cientos de productos, y la mitad sin precio claro.
- **No sabe cuánto gana**, porque no tiene los costos ordenados. Tampoco sabe qué se le vence ni qué pedir.
- **El dueño no programa**, pero decide: quién puede dar descuentos, cómo se ve su tienda, qué se hace primero.

## Decisiones clave
| Decisión | Por qué | Cómo se verifica |
|---|---|---|
| **PWA offline-first** (React + Vite, IndexedDB, service worker propio) | Vende aunque se caiga el internet. Se instala en el celular sin tienda de apps | Pruebas de almacenamiento particionado por mes: un cobro pasó de ~300 ms a ~20 ms con 20 000 ventas |
| **Lógica pura en `src/domain/`** (174 módulos, 159 con pruebas) | Cada regla de negocio (vuelto, IGV, fiado, granel, márgenes) se prueba en milisegundos, sin navegador | ~1 700 pruebas de vitest en ~16 s |
| **Un contrato, dos backends** (local y Supabase) | El negocio empieza gratis en un equipo y migra a la nube sin reescribir pantallas | Las mismas suites de contrato corren contra los dos |
| **La base repite las reglas** (43 migraciones, RLS, funciones SQL) | Un cliente modificado no puede saltarse un permiso ni un precio | 44 archivos de pruebas SQL en un Postgres desechable, con inventario estricto de objetos |
| **Dinero en céntimos enteros, días de Lima** | Sin errores de redondeo ni ventas que «cambian de día» | Convención en todo el dominio, con pruebas |
| **Permisos por casilla, autorización con PIN de otro** | El vendedor pide permiso para un descuento y queda registrado quién autorizó | Pruebas de acceso por rol en la app y en SQL |
| **IA intercambiable y con tope** | Leer facturas y dictar fichas cuesta: cadena de proveedores gratis primero, tope mensual por negocio, sin IA como respaldo | Lógica del proxy probada con un `fetch` falso. Las claves nunca llegan al navegador |
| **El dueño elige la apariencia; el sistema garantiza el contraste** | Su marca, sus colores, pero siempre legible | Cada tema, en claro y en oscuro, probado ≥ 4.5:1 |

## Arquitectura
```
 Navegador (PWA)                                   Nube (opcional)
 ┌──────────────────────────────┐                  ┌──────────────────────────────┐
 │ components/  pantallas       │                  │ Supabase: Postgres + RLS     │
 │   └─ facturo/ kit (shadcn)   │                  │   43 migraciones, funciones  │
 │ domain/  reglas puras + tests│                  │   que repiten las reglas     │
 │ data/repository.ts  contrato ├── SupabaseRepo ──►  Auth, Storage (fotos)       │
 │   ├─ LocalRepository         │                  │ Edge function ai-proxy       │
 │   │   IndexedDB por mes      │                  │   (facturas, dictado; topes) │
 │   └─ SupabaseRepository      │                  └──────────────────────────────┘
 │ pwa/  service worker propio  │                  ┌──────────────────────────────┐
 └──────────────┬───────────────┘                  │ Cloudflare Worker            │
                └────── /api/precios, /api/vivo ───►  precios de mercado (caché,   │
                                                   │  límites), carrito en vivo   │
                                                   │  por WebSocket, avisos Yape  │
                                                   └──────────────────────────────┘
```
Detalle de cada módulo: [`CLAUDE.md`](../../CLAUDE.md) § Architecture.

## El proceso
- **Bloques de 20–60 minutos con un criterio de terminado verificable**, en un `BACKLOG.md` ordenado. Cada bloque se hizo con un agente nuevo, lanzado por un scheduler que revisa cada 10 minutos. El repositorio es la memoria: `CLAUDE.md`, `PROGRESS.md` y `RETOMAR.md`.
- **236 bloques terminados en ~2 semanas** (desde el 2026-12-16), 165 commits y unas 51 000 líneas de código de aplicación más 21 000 de pruebas.
- **Barreras automáticas en cada push:**
  - lint, pruebas, compilación con presupuesto de tamaño, licencias y `npm audit`;
  - pruebas SQL;
  - 27 recorridos de Playwright en PC y celular, en claro y en oscuro, con axe;
  - Lighthouse con presupuestos.
- **Seguridad por defecto en un repositorio público:**
  - ninguna clave en el código, con revisión de fugas antes de cada commit;
  - migraciones que solo agregan, y respaldo automático antes de tocar la base real;
  - datos reales, como facturas con DNI, nunca fuera de `.cache/`.

Cómo repetirlo: [el playbook](../playbook/README.md).

## Antes y después
El rediseño (etapas U–W) se hizo pantalla por pantalla. Primero se auditaron con 7 criterios
([`AUDITORIA-UI.md`](../AUDITORIA-UI.md)). Las capturas las sacan las pruebas de Playwright con los mismos datos de ejemplo.

| Antes | Después |
|---|---|
| ![Movimiento del día antes: navegación arriba, cifras con etiquetas en mayúsculas](img/movimiento-antes.png) | ![Movimiento del día después: menú lateral, título con explicación, fecha a la derecha y cifras en tarjetas](img/movimiento-despues.png) |
| **Movimiento del día:** pestañas en fila y etiquetas difíciles de leer. | Menú lateral con las pantallas del módulo, título con su explicación y cifras en tarjetas con el detalle debajo. |
| ![Caja antes: carrito vacío con solo una línea de texto y «Cancelar venta» visible sin venta](img/caja-antes.png) | ![Caja después: carrito vacío con ícono e indicación de qué hacer; sin «Cancelar venta» cuando no hay nada](img/caja-despues.png) |
| **Caja:** el carrito vacío no decía cómo empezar y «Cancelar venta» aparecía sin venta. | Indica las tres formas de empezar. «Cobrar» deshabilitado se distingue sin depender del color. |
| ![Cargar mi tienda antes](img/cargar-antes.png) | ![Cargar mi tienda después: porcentaje grande y pasos numerados con el siguiente resaltado](img/cargar-despues.png) |
| **Cargar mi tienda:** lista de tareas sin orden visible. | Avance en grande, pasos numerados y el siguiente paso con su botón principal. |

## La demo
Una bodega ficticia con **2 meses de historia**:
- 26 productos con costo, 2 proveedores y 3 clientes con fiado;
- más de 1 500 ventas con horas pico y fines de semana más fuertes;
- pagos en efectivo, Yape, tarjeta y fiado;
- devoluciones, abonos y cierres de caja que casi siempre cuadran;
- la reposición de mercadería dos veces por semana.

La historia se arma al abrir la demo pasando por el mismo repositorio que usa la tienda real, con un reloj simulado.
Por eso los datos cumplen todas las reglas. Es determinista (misma semilla, mismos datos) y vive solo en memoria:
no toca lo guardado en el navegador ni la nube. Código: [`src/data/demo.ts`](../../src/data/demo.ts), pruebas en
`demo.test.ts` y `e2e/demo.e2e.ts`.

| Vitrina › Productos | Caja en el celular (modo oscuro del navegador) |
|---|---|
| ![Productos de la demo](img/demo-productos.png) | ![Caja de la demo en un celular](img/demo-caja-celular.png) |

### Publicar la demo (plan gratis)
`npm run build:demo` deja la demo en `dist-demo/`: son archivos estáticos que no necesitan servidor ni claves.
Se puede subir a cualquier hosting estático gratuito, por ejemplo Cloudflare Pages:
`npx wrangler pages deploy dist-demo --project-name facturo-demo`.
Las funciones que usan `/api/` (precios de mercado, carrito en vivo, yapeos) solo existen en el Worker: en un hosting
estático no responden. La consulta de precios toma esa respuesta como «sin datos»; esto no se probó todavía en un
hosting real. El resto de la app no depende de `/api/`.
