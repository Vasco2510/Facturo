# Guía rápida — ver el avance y trabajar por tu cuenta

## 1. Ver el avance sin abrir nada
- **En GitHub:** https://github.com/Vasco2510/Facturo
  - Rama **`desarrollo`** → «Commits»: un commit por bloque terminado («Bloque 106: …»).
  - Pestaña **Pull requests** → «Facturo: trabajo automático de sprints»: todo lo nuevo frente a `main`, archivo
    por archivo. Cuando te guste, «Merge» lo pasa a `main` (eso lo decides tú; los agentes nunca lo unen).
- **En los archivos del proyecto:**
  - [`BACKLOG.md`](../BACKLOG.md): cada bloque con su estado: `[hecho …]`, `[en curso desde …]`, `[todo]` o
    `[necesita a V45C0: …]` (espera una decisión tuya).
  - [`PROGRESS.md`](../PROGRESS.md): la bitácora; la entrada de arriba es la más nueva y dice qué se hizo y qué falta.
  - [`docs/ROADMAP.md`](ROADMAP.md): las etapas y a dónde vamos.

## 2. Probar la app en tu PC
En una terminal (PowerShell o Git Bash) dentro de `z:\27-0\Facturo\code`:
```bash
git switch desarrollo        # la versión con lo último (main = lo ya revisado)
git pull                     # trae lo que subieron los agentes
npm install                  # solo si cambió package.json o es la primera vez
npm run dev                  # abre http://localhost:5173
```
- **En el celular** (misma red wifi que la PC): `npm run dev:phone`, abre la dirección «Network» (`https://192.168.x.x:5173`)
  y acepta el aviso del certificado. Así funciona la cámara para escanear.
- **Versión como en la tienda** (sin internet, instalable): `npm run build` y luego `npm run preview`.
- **Entrar:** al abrir, elige tu usuario y escribe tu PIN. Si el usuario aún no tiene PIN (por ejemplo «Dueño» en una
  instalación nueva o si nunca cambiaste el 0000), lo creas ahí mismo: hazlo tú primero. «Cambiar de usuario» está
  arriba, junto a «Mi PIN» (para cambiar el tuyo).
- **Menú por módulos:** arriba están **Caja · Vitrina · Cuentas · Finanzas · Equipo**; cada uno ve solo los módulos y
  pantallas que sus permisos le dan (un vendedor ve Caja y, en Cuentas, su historial y su turno).
  - **Caja:** vender. Con «🏷 Consultar» escaneas un producto y ves su foto, precio, por mayor, promoción y stock sin
    agregarlo al carrito; «Agregar al carrito» lo suma con un toque. En el celular, «Cobrar» queda fijo abajo con la
    cantidad de productos y el total, 🔍 al lado busca por nombre, los + y − son grandes y el cobro ocupa toda la pantalla.
    «📷 Cámara» abre la cámara a pantalla completa: apunta a los códigos uno tras otro y cada uno se suma con pitido y
    vibración, con el total arriba. Si lees el mismo código otra vez en menos de 1.5 s pregunta «¿Lleva otro igual?»;
    «↶ Deshacer el último» quita lo último que sumó; «Cobrar» o «Listo» la cierran.
    El carrito, la búsqueda por nombre y las teclas rápidas muestran la foto de cada producto (la que subes en Vitrina ›
    Productos); sin foto se ve 📦.
  - **Vitrina:** Productos, Promociones, Etiquetas, Importar (Excel .xlsx o CSV) y Apariencia.
    **Cargar mi tienda** muestra cuánto falta para tener el catálogo listo (en %): elegir de la Plantilla, escanear el estante en Registrar, poner precios y costos (Importar, facturas o precio sugerido) y «Activar N listos». Debajo, la lista de lo que falta: sin código, sin precio o sin costo.
  - **Cuentas:** Movimiento del día (lo primero que se ve: ventas, cobros, fiado, efectivo, compras y gastos de hoy contra ayer y la semana pasada), Historial, Cierre, Turnos, Inventario (con compras y proveedores), Comprobantes (la foto de la factura o boleta con su plantilla al lado; «Pegar texto» la llena desde el texto del PDF o del correo, con la confianza de cada dato; se guarda como borrador, se revisa con chequeos en verde o rojo y al aplicarlo sube el stock y, si quieres, el costo; un aplicado se anula con motivo; la lista se busca por proveedor, número, fecha o estado, con los totales del período y un CSV para el contador con base e IGV), Por pagar (los comprobantes a crédito: saldo por proveedor, avisos de vencidos y por vencer, y pagos en partes; en efectivo sale de la caja del turno) y Clientes y fiado.
  - **Finanzas:** Reportes y Para el contador; Flujo de caja dice «Pronto» (llega en la Etapa E).
  - **Equipo:** Usuarios, Actividad, Configuración (datos del negocio, ticket, teclas rápidas y balanza) y Respaldo.
- **Subir mis datos a la nube (solo con la nube encendida y solo el dueño):** en Equipo › Respaldo, sección «Subir mis datos a la nube». Lleva a la nube lo que hay en este equipo (o en un respaldo .json que elijas): productos, ventas con los precios de ese día, kardex, turnos, compras, fiado y fotos. Antes de subir te dice cuántos hay de cada cosa; sube por partes con una barra de avance y al final te da el resumen (subidos, ya estaban, con error). Se puede repetir sin miedo: lo que ya está en la nube no se duplica. No cambia el stock ni recalcula precios. Los usuarios no suben: se invitan desde Equipo. Conviene descargar un respaldo antes. Si la nube ya tenía un producto con el mismo código o un proveedor con el mismo nombre, se usa el de la nube.
- **Tu equipo:** en Equipo › Usuarios creas usuarios (nombre, rol y PIN inicial opcional) y marcas qué puede hacer cada uno;
  cada casilla explica lo que permite. «Volver a los permisos del rol» deshace tus cambios de casillas.
- **Permisos:** cada uno ve solo lo que puede usar. Si un vendedor necesita un descuento, anular, devolver o registrar un
  producto nuevo en la caja, elige a quien lo autoriza (tú o un administrador) y esa persona escribe su PIN; queda
  anotado quién autorizó.
- **Importar y actualizar productos:** en Vitrina › Importar elige qué significa la columna stock («Es lo que hay» si contaste, «Llegó» si es mercadería que entró) y carga el Excel (.xlsx; se lee la primera hoja) o el CSV. Revisa la vista previa: nuevo, cambia (antes → después), igual o error. Si hay errores corrige el archivo y vuelve a cargarlo: se guarda todo o nada. Una celda vacía deja el dato como está. Si empiezas de cero, usa «Descargar plantilla (Excel)» o «(CSV)»: trae las columnas y una fila de ejemplo (bórrala), y en el Excel la hoja Ayuda explica qué va en cada columna.
- **Vitrina en tarjetas:** en Vitrina › Productos cada producto es una tarjeta. Toca «Edición rápida» para cambiar nombre, precio o stock sin abrir la ficha; si cambias el stock escribe lo que hay y el motivo (queda como ajuste). Usa el filtro de estado para ver los que hay que reponer o están sin stock.
- **Registrar productos desde el celular:** en Vitrina › Registrar (con el permiso «Ver y editar productos»):
  1) apunta la cámara al código de barras o QR (o usa el lector, o «Sin código» para pan o granel: se le da un código
  interno 200…); si el código ya existe, se abre ese producto para completarlo; 2) toca «🎤 Dictar» y di cómo es («gaseosa
  inca kola de 500 ml, me cuesta 2.80 y la vendo a 3.50, tengo 24, proveedor Lindley»; el texto aparece mientras hablas
  y se puede corregir). Si tu navegador no reconoce voz, toca el cuadro y usa el micrófono del teclado. 3) «Llenar la
  ficha»: cada campo sale con color (verde seguro, ámbar revisa, rojo dudoso, azul corregido); corrige lo que haga falta,
  agrega la foto si quieres y mira el aviso de posible duplicado. 4) «Guardar y siguiente» vuelve a la cámara; arriba
  ves cuántos registraste. Un proveedor nuevo se crea al guardar. **Asistente con IA (opcional):** en Equipo › Configuración › Asistente eliges «Sin IA» (por defecto: las reglas del dictado, gratis y sin internet) o «Anthropic» (solo con la nube encendida y la función del servidor desplegada). Con IA, el botón dice «✨ Llenar con IA» y la ficha sale más completa, siempre como propuesta que tú revisas; al servidor solo le llega lo que dictaste, el código y los nombres de tus categorías y proveedores (nunca clientes ni ventas). Si no hay internet, se pasó el tope mensual o la IA falla, se llena con «Sin IA» y la pantalla te avisa. Con la nube encendida (`VITE_BACKEND=supabase`) esta
  pantalla guarda directo en Supabase . Para
  probarla en el celular: `npm run dev:phone` y abre la dirección HTTPS que muestra (cámara y micrófono piden HTTPS).
  **Código que no tienes:** con la nube encendida, la app busca primero en el **catálogo base** (unos 6 000 productos de
  Perú tomados de Open Food Facts y la plantilla, guardados en el celular: funciona sin internet) y propone su ficha; si
  es de tu plantilla te ofrece asociarlo; y solo si encendiste «Base pública de productos» en Configuración consulta
  Open Food Facts en vivo. Siempre revisas la ficha antes de guardar. En **Vitrina › Catálogo base** el dueño busca una
  ficha y la corrige (queda «corregido»: una carga nueva no la pisa), la oculta para que no se proponga, agrega una a
  mano o une duplicados («Quedarme con esta»); el resto del personal solo mira.
- **Foto del producto:** en Vitrina › Productos, al crear o editar, «Subir foto» o «📷 Tomar foto» con el celular; luego «Guardar». «Quitar foto» la borra. El respaldo lleva las fotos.
- **Cambiar la cara del sistema:** en Vitrina › Apariencia elige una sección (Marca, Colores, Letras, Estilo, Textos,
  Ícono) y mira a la derecha cómo quedan la Caja, el ticket y una tarjeta de producto. Toca «Guardar» para aplicarlo a
  toda la app, «Descartar cambios» para volver a lo guardado o «Restaurar todo» para la apariencia de fábrica.
- **Ícono de la app:** en Apariencia › Ícono ves cómo queda la app instalada en el celular (192 y 512 px). Sale del
  logo de Marca o, sin logo, de la inicial del negocio sobre el color principal; el nombre bajo el ícono es el de
  Textos › Nombre en la cabecera. Si ya la instalaste, quítala y vuelve a instalarla para ver el ícono nuevo.
- **Versiones de la apariencia:** en Apariencia › Versiones y archivo está la lista de las últimas 15 veces que se
  guardó (quién y cuándo, y qué cambió). «Volver a esta» pone esa versión; el nombre y los datos del negocio no cambian.
  Para copiar la apariencia a otra tienda: «Exportar apariencia (.json)» aquí e «Importar apariencia (.json)» allá; se
  ve en la vista previa y se usa al tocar «Guardar».
- **Temas y modo oscuro:** en Apariencia › Colores toca uno de los 6 temas listos (cada uno trae colores claros y
  oscuros que se leen bien) y ajústalo si quieres. Elige el modo Claro, Oscuro o Automático (sigue al celular); con
  «Colores claros» / «Colores oscuros» editas cada juego y la vista previa lo muestra.
- **Letras:** en Apariencia › Letras elige la letra del texto y otra para los títulos (todas funcionan sin internet),
  el tamaño del texto, el grosor de los títulos y el tamaño del total en la Caja (Normal, Grande o Enorme, para que el
  cliente lo vea desde el mostrador). «Letras de fábrica» vuelve a como venía.
- **Más colores y estilo:** en Apariencia › Colores también eliges el color de la cabecera, de los botones principales,
  de las alertas y de los errores (en los dos juegos); el texto encima se pone blanco u oscuro solo, para que se lea.
  En Apariencia › Estilo elige las esquinas (rectas, suaves, redondas), la densidad (compacta, normal, amplia) y el
  tamaño de los botones de la Caja (normales, grandes, enormes).
- **Textos:** en Apariencia › Textos pon un nombre corto para la cabecera, el saludo que se lee con el carrito vacío,
  una línea bajo los datos del ticket (lema u horario), el agradecimiento, tus redes o WhatsApp y un pie (cambios,
  condiciones). También puedes renombrar los módulos (por ejemplo Caja → «Vender»). Lo que dejes vacío vuelve a su
  valor de fábrica; «Textos por defecto» los vuelve todos. El nombre del negocio (el del ticket) se edita en Marca o
  en Equipo › Configuración: es el mismo dato.
- **Productos de prueba:** la app trae 10; sus códigos están en Vitrina › Productos (por ejemplo `2000000000015`).
- Los datos viven en el navegador. Para empezar de cero: borra los datos del sitio en el navegador.

## 3. Revisar que todo esté bien
```bash
npm test                     # todas las pruebas
npm run build                # que compile
bash scripts/sql-test.sh     # pruebas de la base de datos (Postgres temporal, no toca el tuyo)
```
Si `npm test` falla en Git Bash con «reading 'config'», córrelo en PowerShell.

### Usar la nube (Supabase): cambiar de backend, cuenta del dueño, invitar, subir datos
Todo esto lo haces tú, V45C0; el código nunca guarda claves (el repo es público).
1. **Cambiar de backend.** En `.env.local` (copia de `.env.example`, ignorado por git): `VITE_BACKEND=local` (por defecto: los datos viven en el navegador) o `VITE_BACKEND=supabase` (nube), más `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (la clave **publishable**, nunca una `sb_secret_…`). Reinicia `npm run dev` (o vuelve a hacer `npm run build`) después de cambiarlo. Con la nube la app pide correo y contraseña antes del PIN. Volver a `local` no borra nada de la nube.
2. **Antes de entrar por primera vez:** que las migraciones estén aplicadas (`bash scripts/db-apply.sh --estado`; `bash scripts/db-apply.sh` y luego `--revisar` debe decir «SIN FALTANTES»; hoy hasta la 0028).
3. **Crear la cuenta del dueño.** Abre la app con `VITE_BACKEND=supabase`, elige «Crear mi cuenta» y usa tu correo y una contraseña larga. **Tú debes ser la primera cuenta**: el primer usuario de un negocio vacío queda como dueño con todos los permisos; quien se registre después queda como vendedor desactivado hasta que lo actives. Si en Supabase › Authentication tienes activada la confirmación por correo, confirma el correo primero. Crea tu PIN (4 a 6 dígitos) al entrar. No compartas el enlace de la app antes de esto.
4. **Invitar al equipo.** Equipo › Usuarios › «+ Invitar usuario»: correo, nombre, rol (administrador o vendedor) y casillas de permiso. La persona abre la app y toca «Crear mi cuenta» con **ese mismo correo**; al entrar toma los datos de la invitación pero queda **desactivada**: tú la activas en Equipo (Ver / reactivar) y ella crea su PIN. En el equipo de la nube solo entra con PIN la persona de la cuenta; para otra persona, «Salir de la nube» y entrar con su correo.
5. **Subir los datos de este equipo.** Equipo › Respaldo › «Subir mis datos a la nube» (solo el dueño): descarga antes un respaldo `.json`, elige subir lo de este equipo o un `.json`, mira el conteo, confirma y espera el resumen; si algo queda con error, repítelo sin miedo (no duplica). Los usuarios no suben (se invitan).
6. **Permisos en la nube.** Lo que puede cada persona lo deciden sus casillas, igual que en la app: «Registrar compras» (recepción y devolución a proveedor, comprobantes), «Ajustar stock» (merma, conteo), «Cambiar precios» (lote y precios programados), «Ver y editar productos» (productos y combos). Las pruebas con productos `zz-prueba-` solo las borra el dueño.

## 4. Seguir trabajando con Claude por tu cuenta
Abre Claude Code en la carpeta `z:\27-0\Facturo\code` (en la terminal: `claude`, o el panel de Claude en VS Code).
**Desde otra cuenta de Claude o con Codex:** sigue [RETOMAR.md](RETOMAR.md) (qué leer, dónde vamos y qué escribir).

- **Un bloque a la vez:** escribe
  `Lee CLAUDE.md, BACKLOG.md y PROGRESS.md y haz el siguiente bloque pendiente.`
- **En automático (scheduler):** pega esto (cambia la hora de término y los números de hora si hace falta):
  ```
  /loop 10m Tick del scheduler de Facturo: si ya son las 19:00 de Lima, detén el loop. Si el bloque en curso de
  BACKLOG.md tiene su agente corriendo, déjalo. Si no hay bloque en curso, marca el primer [todo] como
  [en curso desde AAAA-MM-DD HH:MM UTC] y lanza un agente en segundo plano que haga SOLO ese bloque según las reglas de
  BACKLOG.md (pruebas, build, commit 'Bloque N: título' y push a desarrollo). Si no quedan [todo], detén el loop.
  ```
  El loop vive mientras la sesión de Claude esté abierta: no cierres la ventana.
- **Retomar una conversación:** `claude --continue` (la última de esta carpeta) o `claude --resume` (elegir de una lista).
  Al retomar, el loop no vuelve solo: pídeselo de nuevo con el texto de arriba.
- **Parar el loop:** dile a Claude «detén el scheduler».
- **Cambiar el plan:** edita `BACKLOG.md` (el orden de los bloques es el orden en que se hacen) o pídeselo a Claude
  («agrega un bloque para…», «pasa el sprint de Finanzas antes que Cuentas»).
- **Destrabar un bloque `[necesita a V45C0: …]`:** contesta la decisión en el chat; Claude lo cambia a `[todo]`.
