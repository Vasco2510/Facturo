# 6. Facturo en un negocio nuevo

Lista para poner Facturo a trabajar en otra tienda. Pensada para una visita de medio día más una semana de
acompañamiento. Marca cada casilla en orden.

## Antes de la visita
- [ ] **Qué vende y cómo cobra:**
  - productos con código y sin código (granel, por porciones);
  - fiado;
  - Yape/Plin;
  - si emite boleta o factura.
- [ ] **Equipos:** PC o celular para la caja, lector de códigos (pistola USB o de mesa), impresora de 80 mm si quiere
  ticket, celular con buena cámara para escanear y fotografiar facturas.
- [ ] **Internet:** Facturo vende sin conexión, pero la primera apertura, la nube y la lectura de facturas con IA lo necesitan.
- [ ] **Cuenta en la nube**, si se va a usar: proyecto Supabase del negocio (plan gratis al inicio), migraciones
  aplicadas con `bash scripts/db-apply.sh` y la app publicada (Cloudflare Workers, plan gratis).
  - Antes de que el negocio dependa de la app, evaluar respaldos diarios fuera de la PC. Supabase Pro es pago: lo decide el dueño.

## Datos del negocio (Equipo › Configuración)
- [ ] Nombre, RUC, dirección y teléfono.
- [ ] Meta de venta diaria (opcional) y margen mínimo para avisar.
- [ ] Teclas rápidas de la caja con lo que más se vende sin código (pan, bolsas…).
- [ ] Balanza si vende por peso. Yape: foto del QR y celular; avisos de yapeos si quiere conciliar ([YAPE-AVISOS.md](../YAPE-AVISOS.md)).
- [ ] Lector de códigos: «Probar lector» y «Usar lo recomendado» ([LECTOR.md](../LECTOR.md)).

## Marca (Vitrina › Apariencia)
- [ ] Logo y nombre corto para la cabecera.
- [ ] Tema de colores (claro y oscuro) y letras. El texto siempre se lee; si un color no alcanza el contraste, se avisa.
- [ ] Textos: saludo de la caja, encabezado y pie del ticket, redes o WhatsApp.
- [ ] Ícono de la app instalada en el celular (sale del logo).
- [ ] Exportar la apariencia (.json) como respaldo; también sirve para una segunda tienda.

## Equipo (Equipo › Usuarios)
- [ ] El dueño entra primero y crea su PIN de 6 dígitos.
- [ ] Un usuario por persona, nunca compartido: rol (Administrador o Vendedor) y casillas de permisos. Lo sensible
  (descuentos, anular, devolver, cambiar precios) se deja a quien corresponde: los demás piden autorización con el PIN de otro.
- [ ] En la nube: cada persona se invita con su correo. Apagar el «acceso abierto» de Equipo › Configuración cuando todos estén dados de alta.

## Catálogo (Vitrina › Cargar mi tienda)
El asistente muestra el % listo y el paso siguiente. En orden:
- [ ] **Plantilla:** crear inactivos los productos típicos del rubro, sin códigos ni precios.
- [ ] **Registrar:** escanear cada producto en el estante. El código lo busca en el catálogo base y lo asocia; dictar
  nombre, precio y stock.
- [ ] **Importar:** si el negocio ya tiene una lista en Excel o CSV, Vitrina › Importar (crea y actualiza, con vista previa).
- [ ] **Comprobantes / Pedidos:** fotografiar las facturas de compra; dejan costos y stock.
- [ ] **Precios:** Vitrina › Precios y ofertas sugiere precios desde el costo y el mercado. Revisar antes de aplicar.
- [ ] Imprimir etiquetas de góndola (Vitrina › Etiquetas) y la guía de porciones si vende a granel.

## Capacitación (una sesión por rol, con datos reales)
- [ ] **Vendedor:**
  - abrir el turno con el fondo;
  - vender con lector y con cámara, sin código y a granel;
  - cobrar con varios medios, fiado y boleta;
  - tener varias ventas abiertas;
  - pedir autorización;
  - cerrar el turno contando por billetes.
- [ ] **Administrador:** recibir mercadería y facturas, ajustar stock y mermas, «Por reponer» y pedido por proveedor,
  pagos a proveedores, clientes y fiado.
- [ ] **Dueño:** movimiento del día, reportes y análisis, «Para el contador», usuarios y permisos, respaldo.
- [ ] Dejar escrito dónde pedir ayuda y cómo hacer un respaldo (Equipo › Respaldo › Descargar).

## Primera semana
- [ ] Día 1: acompañar la apertura y el cierre del turno.
- [ ] Días 2–3: revisar el cierre (¿cuadra el efectivo?), los productos «sin código» y los precios en 0.
- [ ] Día 7: respaldo descargado, catálogo al 100 % en «Cargar mi tienda», y los pedidos del negocio anotados como
  bloques nuevos en el BACKLOG.
