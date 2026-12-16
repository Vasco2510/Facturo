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
| **Cuentas** | Dueño / Admin | El movimiento del día y las **compras**: registrar la boleta o factura del proveedor con una foto, revisar que los datos estén bien y, al aplicarla, subir stock y costos. |
| **Finanzas** | Dueño / Admin | Flujo de caja: ingresos, compras, sueldos, alquiler del local, servicios, IGV, renta y pagos extraordinarios. Ver, añadir y corregir registros, pagos que se repiten y lo que toca pagar. |
| **Equipo** | Dueño | Usuarios, roles y permisos. |

Los reportes, clientes, promociones y configuración que ya existen se reparten entre Vitrina, Cuentas y Finanzas.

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
| **E. Finanzas** | Registros de ingresos y egresos, flujo de caja mensual, pagos recurrentes y calendario, IGV del mes, renta estimada, resumen del dueño | 130–137 |
| **F. Calidad** | Repaso de textos, accesibilidad y rendimiento con datos grandes | 138 |
| **G. Con el dueño** | Supabase y login real, OCR/IA para leer la foto, prueba en tienda, publicar, SUNAT, fuentes | 26–32 y nuevos |

## Decisiones que esperan al dueño (no frenan el trabajo)
- **Leer la foto de la boleta automáticamente:** OCR en el celular (Tesseract.js, gratis, menos preciso) o IA con
  visión (Claude u otro, más preciso, con costo por foto y una clave). Hasta decidir, la foto se guarda y los campos se
  llenan a mano o pegando el texto; el resto del flujo (plantilla, revisión, aplicar) queda listo.
- **Régimen tributario** del negocio (NRUS, RER, MYPE Tributario o General): la app trae tasas por defecto editables y
  avisa que la renta es una estimación para conversar con el contador.
- **Supabase, hosting, SUNAT:** como ya estaba en el BACKLOG (bloques 27, 28, 30 y 31).
