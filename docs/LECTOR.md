# Lector de código de barras (pistola o de mesa)

Guía para usar un lector de código de barras con Facturo en una PC, con la app abierta en el navegador
(bloques 268–270). No hay que instalar nada en la PC.

## 1. ¿Qué lector sirve?

Casi cualquiera. Hay dos formas en que un lector manda el código a la PC:

| Modo | Cómo se conecta | En Facturo |
|---|---|---|
| **Teclado (USB HID)**, el más común | Se enchufa por USB (o un receptor inalámbrico) y «escribe» el código como un teclado, con Enter al final | Funciona en cualquier navegador. No hay que configurar nada |
| **Puerto serie (COM / USB serie virtual)** | Algunos lectores de mesa y de balanza. Windows lo ve como «COM3», «COM4»… | Solo en **Chrome o Edge**, en Equipo › Configuración › «Conectar lector serie» |

Si dudas, prueba primero el modo teclado (paso 3). Casi todas las pistolas vienen así de fábrica.

**Para comprar:** un lector «1D/2D USB» lee los códigos de barras de los productos y también los QR. Uno «1D»
solo lee los códigos de barras, y alcanza para una bodega.

## 2. Cómo configurarlo (la hoja de códigos del manual)

Los lectores se programan leyendo los códigos de su manual. Revisa estas tres cosas:

1. **Terminar con Enter** (en el manual: «Suffix: CR» o «Enter»). Casi siempre ya viene así. Si termina con Tab o
   sin nada, Facturo también funciona: lo detecta al probarlo (paso 3).
2. **Idioma del teclado igual al de la PC.** En el manual: «Keyboard language», «Latin America» o «Spanish». Si no
   coincide, los números llegan bien pero los signos (guiones, letras de algunos QR) llegan cambiados.
3. **Bloq Mayús apagado** en la PC. Con él prendido, los códigos que traen letras llegan cambiados.

## 3. Probarlo en Facturo

1. Entra con el usuario del dueño, Menú › **Configuración**, tarjeta **Lector de código de barras**.
2. Toca el campo «Lee un código aquí» y lee el código de cualquier producto.
3. Facturo muestra lo que llegó, con qué terminó y qué tan rápido. Si algo no está bien, lo explica.
   «Usar lo recomendado» deja la configuración lista.
4. La configuración queda en **ese equipo**: cada caja puede tener su lector.

## 4. Cómo se usa día a día

- **Caja:** se lee el producto y entra a la venta. No hace falta tocar el campo antes: el código llega igual
  aunque el cursor esté en otro lado. El Enter del lector nunca aprieta un botón (por ejemplo «Confirmar venta»).
- **Durante el cobro:** si se lee un producto, Facturo avisa «Termina o cancela el cobro…» y no lo agrega.
- **Inventario, Registrar, Comprobantes y Productos:** el código va al campo de código de esa pantalla.
- **Cualquier otra pantalla** (Inicio, Finanzas, Equipo…): sale la **consulta de precio** con el producto, el
  precio y el stock. «Vender» lo lleva a la Caja.
- **Con la boleta abierta:** leer el siguiente producto cierra la boleta y empieza la venta nueva.

Facturo reconoce al lector por la velocidad. El lector manda una tecla cada pocos milisegundos, mientras que
una persona tarda de 80 a 300 ms entre tecla y tecla. Por eso escribir a mano en cualquier campo funciona como
siempre.

## 5. Lector por puerto serie (COM)

1. Abre Facturo en **Chrome o Edge** con la dirección publicada (https).
2. Configuración › Lector de código de barras › **Conectar lector serie**. Elige la velocidad (casi siempre
   9600) y el puerto en la ventana del navegador.
3. Listo. Desde ahí, al abrir Facturo en ese equipo **se reconecta solo**, también si el lector se desenchufa
   y se vuelve a enchufar.
4. Si dice «El puerto ya estaba abierto», cierra otras pestañas de Facturo o el programa del fabricante.

## 6. Si algo falla

| Pasa esto | Haz esto |
|---|---|
| El lector pita pero no aparece nada | En Configuración › Probar lector. Si tampoco aparece ahí, el lector está en modo serie: usa el paso 5 o prográmalo en modo teclado (USB HID) |
| Aparece en el campo pero no entra a la venta | Probar lector: seguramente no termina con Enter. «Usar lo recomendado» |
| Sale «escrito a mano» o «no lo reconoce» | El equipo está lento o el lector viene en modo lento: «Usar lo recomendado» sube el margen |
| Llegan signos raros (ñ, ¿, comillas) | El lector tiene otro idioma de teclado: prográmalo con el manual (paso 2) |
| «El dígito de control no cuadra» | Vuelve a leerlo. Si se repite, la etiqueta del producto está dañada |
| No quiero que escuche en toda la app | Configuración › desmarca «Escuchar el lector en toda la app». Solo lo reciben los campos de código, como antes |

## Para el equipo técnico

- Detector puro: `src/domain/wedgeScanner.ts`. Promedio ≤ 50 ms entre teclas y ninguna pausa de más del doble;
  final Enter, Tab o ninguno; largo mínimo 6; se recorta lo que una persona escribió justo antes. Diagnóstico:
  `diagnoseScan`.
- Escucha global: `src/scanner/wedgeListener.ts`, en fase de captura en `window`. Frena el final, quita del campo
  solo lo escrito por el lector y lo entrega. Los campos `data-scan-field` reciben el lector ellos mismos.
- Destinos: `src/scanner/ScannerContext.tsx`, con `useScanTarget`. Si ninguna pantalla lo recibe, va a
  `components/ScanPeek.tsx`.
- Puerto serie: `src/domain/serialScanner.ts` corta las líneas y `src/scanner/serialPort.ts` maneja Web Serial,
  con una sola conexión por página.
- Pruebas: `wedgeScanner.test.ts`, `serialScanner.test.ts` y `e2e/lector.e2e.ts`. Esta última simula teclas a
  5 ms y un puerto serie falso.
