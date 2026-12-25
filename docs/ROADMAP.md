# Facturo — Hoja de ruta

**Objetivo:** el sistema todo en uno para tu negocio. El vendedor vende desde su celular escaneando códigos de barras,
y el dueño (o su administrador) maneja productos, compras, cuentas y finanzas sin complicarse.

Este documento dice **a dónde vamos y en qué orden**. El detalle de cada bloque de trabajo está en
[BACKLOG.md](../BACKLOG.md) y lo hecho en [PROGRESS.md](../PROGRESS.md).

## Dónde estamos (diciembre 2026)
Ya funciona, sin internet y en el navegador: caja con escaneo (lector USB y cámara del celular), carrito, pagos
mixtos, fiado, documento del cliente, ticket, anulaciones y devoluciones, turnos y cierre, productos con historial de
precios, combos, promociones, precios por mayor, inventario (recepciones, conteos, mermas, vencimientos), proveedores,
clientes, ~25 reportes, respaldo y la base SQL de Supabase lista para cuando se cree el proyecto (bloques 0–104).

Falta lo que pide el objetivo: **usuarios con roles y permisos**, una **caja pensada para el celular**, un
**administrador de productos con fotos y carga desde Excel**, el **registro de boletas y facturas de compra con foto**
y un **módulo de finanzas** (flujo de caja, pagos, IGV y renta).

## Módulos y nombres
| Módulo | Para quién | Qué hace |
|---|---|---|
| **Caja** | Vendedor | Escanear, consultar precio, apilar productos, cobrar, ticket. Pensada para el celular. |
| **Vitrina** | Dueño / Admin | El CMS del negocio. **Catálogo:** fotos, nombres, precios, stock, categorías; carga en lote desde Excel o CSV. **Apariencia:** logo, colores del sitio y de las letras, tipografía, temas y modo oscuro, estilo de botones, textos de la cabecera y del ticket, ícono de la app; con vista previa y versiones para volver atrás. Se llama Vitrina porque es donde el negocio muestra lo que vende y cómo se ve. |
| **Almacén** | Dueño / Admin | Lo que hay y lo que hay que pedir: stock actual, **vencimientos por lote** (vencidos y por vencer), más y menos vendidos, **proyecciones** (en cuántos días se acaba cada producto y cuánto deja por día, semana y mes), sobrestock y **¿conviene esta promoción del proveedor?**, ofertas vigentes y el **pedido equilibrado de la semana**. Un asistente con IA (configurable, apagado por defecto) resume y recomienda; nunca cambia nada solo. Inventario (recepción, conteos, mermas) vive aquí. |
| **Cuentas** | Dueño / Admin | El movimiento del día y las **compras**: registrar la boleta o factura del proveedor con una foto, revisar que los datos estén bien y, al aplicarla, subir stock y costos. |
| **Finanzas** | Dueño / Admin | Flujo de caja: ingresos, compras, sueldos, alquiler del local, servicios, IGV, renta y pagos extraordinarios. Ver, añadir y corregir registros, pagos que se repiten y lo que toca pagar. |
| **Equipo** | Dueño | Usuarios, roles y permisos. |

Los reportes, clientes, promociones y configuración que ya existen se reparten entre Vitrina, Almacén, Cuentas y Finanzas.

## Roles y permisos (acceso por rol)
- **OWNER (dueño):** todos los permisos, siempre. Hay al menos uno. Es el único que crea o cambia administradores.
- **ADMIN:** lo crea el OWNER. Por defecto tiene todo lo que tiene el OWNER, pero al crearlo (o después) el OWNER
  ve una lista de casillas, cada una con su explicación, y marca a qué puede entrar y a qué no.
- **VENDEDOR:** usa la Caja (vender, consultar precios, su historial del día). Lo crea el OWNER o un ADMIN con permiso
  de Equipo. También puede recibir permisos extra con casillas (por ejemplo, anular ventas).

Permisos (cada uno con texto de ayuda en la pantalla de Equipo): vender · consultar precios · ver historial de ventas ·
anular y devolver · dar descuentos · ver y editar productos (Vitrina) · cambiar precios · ajustar stock · importar en
lote · registrar compras (Cuentas) · ver el movimiento del día · ver finanzas · registrar y corregir finanzas · ver
reportes · configuración del negocio · respaldo y restauración · gestionar el equipo.

Mientras no haya Supabase, los usuarios y sus PIN viven en el navegador: es una barrera para el uso diario, no una
seguridad real. Con Supabase (Auth + RLS) los mismos permisos se aplican en la base.

## Etapas
Cada etapa deja la app funcionando y termina con su bloque SQL para Supabase.

| Etapa | Qué entrega | Bloques |
|---|---|---|
| **A. Equipo y permisos** | Usuarios con PIN, roles OWNER/ADMIN/VENDEDOR, casillas de permisos, ingreso por usuario, navegación por módulos | 105–111 |
| **B. Vitrina** | Fotos de productos, tarjetas con edición rápida, importación que crea y actualiza, Excel (.xlsx) sin paquetes, plantilla | 112–117 |
| **B2. Vitrina › Apariencia** | Panel de marca: temas y modo oscuro, colores de cabecera y botones, esquinas y densidad, letras por parte, textos editables, ícono de la app, versiones | 140–147 |
| **C. Caja móvil** | Consultar precio, caja táctil para el celular con cámara y productos apilados, fotos en la caja | 118–121 |
| **D. Cuentas** | Movimiento del día, comprobantes de compra con foto, revisión, aplicar a stock y costos, lectura del texto de la boleta, cuentas por pagar | 122–129 |
| **H. Granel** | Vender sin código: por peso, por monto («S/ 0.50 de apio») o por porciones con nombre; guía de cuánto entregar; merma y margen del granel | 150–153 |
| **I. Catálogo base** | Ficha más completa (marca, contenido, caja x N, IGV exonerado, perecible…), plantilla de ~300 productos de bodega, precio sugerido desde el costo, alta por escaneo con base pública, asistente «Cargar mi tienda» | 154–159 |
| **U–Y. Rediseño y proceso** | Herramientas (Playwright, axe, ESLint, Tailwind + shadcn/ui conectados al tema del dueño), sistema de diseño con los 7 criterios, rediseño pantalla por pantalla, CI, playbook replicable y portafolio. Detalle: [PLAN-REDISENO.md](PLAN-REDISENO.md) | 196–219 |
| **J. Almacén** | Módulo nuevo: lotes con vencimiento, estadísticas, proyecciones, pedido de la semana, evaluador de promociones y sobrestock, resumen | 160–167 |
| **K. Asistente IA** | IA intercambiable (sin IA / Claude Haiku / otra compatible), recomendación de la semana, ordenar el catálogo | 168–171 |
| **E. Finanzas** | Registros de ingresos y egresos, flujo de caja mensual, pagos recurrentes y calendario, IGV del mes, renta estimada, resumen del dueño | 130–137 |
| **F. Calidad** | Repaso de textos, accesibilidad y rendimiento con datos grandes | 138 |
| **G. Con el dueño** | Supabase y login real, OCR/IA para leer la foto, prueba en tienda, publicar, SUNAT, fuentes | 26–32 y nuevos |

**Orden de trabajo:** D (lo que falta de Cuentas) → **H, I, J, K = MVP de la tienda** → E (Finanzas) → F. El MVP es lo
mínimo para que el primer cliente (una tienda) trabaje con Facturo: cargar sus productos rápido, vender también lo que no
tiene código, controlar vencimientos y saber qué pedir. Para usarlo de verdad hace falta además la etapa G (Supabase y
publicar), que depende del dueño.

## Cargar los productos sin teclearlos uno por uno
No existe una base pública y confiable con **precios** de bodegas peruanas, así que el plan combina cuatro fuentes:
1. **Plantilla incluida** (~300 productos comunes por categoría, con nombre, marca, contenido y categoría): se marca lo que
   la tienda vende y se crea de golpe.
2. **Escanear el estante:** el código de cada producto se asocia a la plantilla; si no está, se busca en
   **Open Food Facts** (base pública y gratuita con muchos productos peruanos, sin cuenta ni clave; los datos pueden estar
   incompletos y hay que citar la fuente). Apagado hasta que el dueño lo active.
3. **Costos:** de la **lista de precios del distribuidor** (Excel/CSV, ya se puede importar) y de las **facturas de compra**
   (Cuentas: cada factura aplicada actualiza el costo).
4. **Precio de venta:** sugerido desde el costo con un margen por categoría y redondeo (.10, .50, .90), revisado en lote.

Copiar precios de las webs de supermercados no está en el plan: sus condiciones de uso suelen prohibirlo y sus precios
no son los de una bodega. Si el dueño lo quiere solo como referencia, se decide aparte.

Datos que vale la pena tener por producto, además de costo y precio: código(s) de barras, marca, contenido (500 ml),
categoría, **unidades por caja** del proveedor, **afectación del IGV** (las verduras y frutas frescas suelen ser
exoneradas; importa para el IGV del mes y la factura electrónica), **perecible y vida útil**, stock mínimo y máximo,
proveedor y días de entrega, ubicación en la tienda, foto y unidad SUNAT.

## Granel: ¿cuánto entregar?
El vendedor elige en el momento la forma de vender cada producto sin código:
- **Por peso:** con balanza (lee el código de la balanza, ya existe) o escribiendo los gramos.
- **Por monto:** el cliente pide «S/ 2 de queso»; la app calcula los gramos con el precio por kg y, si hay balanza, dice
  hasta cuánto pesar. Se guarda el monto exacto cobrado.
- **Por porciones:** para lo que no se pesa (apio, perejil, culantro, hierba buena), porciones con nombre, precio y una
  referencia de cuánto es («ramita S/ 0.20», «atado chico S/ 0.50 ≈ 3 tallos»), con foto opcional y una hoja para el
  mostrador. El stock de estos productos puede llevarse aproximado o no llevarse, y la merma se ve al contar.

## Funcionamiento 24/7 y costos aproximados
Facturo es una app web instalable (PWA): **corre en cada celular y PC**, sigue funcionando sin internet y no necesita una
computadora encendida en la tienda. Para tenerla 24/7 y con los datos compartidos entre equipos se necesitan tres piezas,
todas administradas por terceros (sin servidores propios que cuidar):

| Pieza | Opción | Costo aproximado al mes |
|---|---|---|
| Publicar la app (archivos estáticos) | Cloudflare Workers, plan gratis (permite uso comercial; el plan gratis de Vercel no) | US$ 0 |
| Base de datos, login, fotos | Supabase Free para el piloto → **Supabase Pro** para operar (respaldos diarios, no se pausa) | US$ 0 → US$ 25 |
| Asistente IA | Claude Haiku 5.5 (US$ 0.10 por millón de tokens de entrada, 0.50 de salida): la recomendación semanal cuesta menos de un centavo; leer ~20 boletas al día con foto, del orden de US$ 1 al mes | US$ 0 – 2 |
| Dominio propio (opcional) | .com ≈ US$ 12 al año; .pe más caro | US$ 1 – 4 |
| Factura electrónica SUNAT (cuando se conecte) | Un OSE/PSE con API; los planes para pequeños negocios suelen estar en decenas de soles | S/ 30 – 100 (cotizar) |

- **Piloto:** prácticamente US$ 0 – 2 al mes (planes gratis). El plan gratis de Supabase se pausa tras una semana sin uso y
  no tiene respaldos diarios: sirve para probar, no para guardar la información del negocio.
- **Operación segura:** unos **US$ 27 – 30 al mes (≈ S/ 100 – 115)**, más SUNAT si Facturo emite los comprobantes.
- Para vigilar que esté en línea: un monitor gratuito (p. ej. UptimeRobot) que avise si la app no responde.
- Los precios son referenciales (diciembre 2026) y deben confirmarse antes de contratar.

## Decisiones que esperan al dueño (no frenan el trabajo)
- **Proveedor de IA** para el asistente (sugerido Claude Haiku 5.5 por costo; se puede cambiar desde Configuración) y
  su clave, guardada en el servidor, nunca en la app. Hasta decidir, el Almacén funciona con reglas «sin IA».
- **Activar Open Food Facts** para completar fichas al escanear (solo se envía el código de barras).
- **Plan de Supabase** (Free para el piloto, Pro para operar). Dónde publicar ya está decidido: Cloudflare Workers.
- **Leer la foto de la boleta automáticamente:** OCR en el celular (Tesseract.js, gratis, menos preciso) o IA con
  visión (Claude u otro, más preciso, con costo por foto y una clave). Hasta decidir, la foto se guarda y los campos se
  llenan a mano o pegando el texto; el resto del flujo (plantilla, revisión, aplicar) queda listo.
- **Régimen tributario** del negocio (NRUS, RER, MYPE Tributario o General): la app trae tasas por defecto editables y
  avisa que la renta es una estimación para conversar con el contador.
- **Supabase, hosting, SUNAT:** como ya estaba en el BACKLOG (bloques 27, 28, 30 y 31).
