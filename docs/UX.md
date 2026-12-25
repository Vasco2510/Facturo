# Norma de experiencia de uso de Facturo

Para quien diseña o programa una pantalla de Facturo, sea persona o agente. Se aplica **antes de dar por terminado**
cualquier bloque que toque la interfaz. Las reglas visuales (tokens de color, sombras, vidrio, movimiento) están en
`domain/surface.ts` y en el bloque final de `src/styles.css`. Este documento trata del **uso**: que la persona
entienda qué hacer, lo haga sin errores y sepa qué pasó.

Fuentes, las tres más citadas en la disciplina:
- **Don Norman**, *The Design of Everyday Things* (ed. revisada, Basic Books, 2013).
- **Jakob Nielsen**, *10 Usability Heuristics for User Interface Design* (Nielsen Norman Group, 1994, revisadas en 2020)
  y *Usability Engineering* (Academic Press, 1993).
- **Ben Shneiderman** y otros, *Designing the User Interface* (Pearson, 6.ª ed., 2016): las «8 reglas de oro».

Para ir más allá de estas tres: `docs/LIBROS.md` (Refactoring UI, Krug, Laws of UX, Designing Interfaces, Inclusive
Components, Atomic Design, Form Design Patterns, The Pragmatic Programmer, Accelerate → regla → dónde se aplica) y
`docs/REFERENCIAS.md` (galerías de pantallas, Square, Shopify POS, Loyverse, Toast, shadcn blocks, GOV.UK: qué se
toma de cada uno).

Quién usa Facturo: dueña o dueño de una bodega y su personal, con el celular en una mano, apuro, poca paciencia con la
tecnología, a veces sin internet. Si una regla choca con eso, gana la persona apurada con una mano.

## 1. Don Norman: que se entienda solo
| Principio | Qué significa | Cómo se cumple en Facturo |
|---|---|---|
| **Visibilidad / descubribilidad** | Lo que se puede hacer está a la vista | Las acciones principales son botones visibles, no gestos ocultos ni menús de tres puntos. Lo avanzado va en `<details>` con un título que dice qué hay dentro. |
| **Significantes** | Señales de dónde y cómo actuar | Un botón parece botón (fondo, borde, `cursor: pointer`). Los campos llevan etiqueta visible, no solo placeholder: el placeholder desaparece al escribir y la persona olvida qué era. |
| **Affordances** | Lo que el objeto permite hacer | Botones grandes (mín. 44 × 44 px) para el pulgar. El micrófono es un botón 🎤 «Dictar», no un ícono suelto. |
| **Mapeo** | La relación control → efecto es obvia | El botón está junto a lo que cambia. «Guardar» al final del formulario que guarda. Los pasos se numeran en el orden en que se hacen (1 Escanear → 2 Dictar → 3 Revisar). |
| **Retroalimentación** | Cada acción responde, y rápido | Pitido y vibración al leer un código. «Guardando…» mientras espera. Mensaje de éxito que dice **qué** pasó («Se guardó Inca Kola 500 ml»), no un simple «OK». Nada tarda más de 1 s sin señal. |
| **Restricciones** | Impedir lo que no tiene sentido | Teclado numérico (`inputMode="decimal"`) en precios. Desactivar «Guardar» mientras falta lo obligatorio, diciendo qué falta. La base rechaza lo inválido aunque la pantalla falle. |
| **Modelo conceptual** | La persona entiende cómo funciona | Palabras de la tienda: «fiado», «merma», «boleta», no «registro», «entidad», «sync». Un producto es la misma ficha en todas las pantallas. |
| **Errores: deslices y equivocaciones** | La gente se equivoca; el diseño lo absorbe | Deshacer o confirmar lo que no tiene vuelta (anular, borrar). Detectar el error al momento (código con dígito mal, precio menor al costo) y decir cómo arreglarlo. |

## 2. Jakob Nielsen: las 10 heurísticas
1. **Visibilidad del estado del sistema.** Siempre se ve dónde estoy (módulo y pestaña marcados), si hay conexión, si el
   turno de caja está abierto y si algo se está guardando.
2. **Coincidencia con el mundo real.** Palabras, montos (S/ 3.50) y fechas de Lima como en la tienda. Orden natural:
   nombre → precio → stock.
3. **Control y libertad.** Siempre hay «Cancelar» o «Volver», sin perder lo escrito. Una salida de emergencia en cada paso.
4. **Consistencia y estándares.** El mismo nombre para lo mismo en toda la app. El botón principal siempre `primary` y a
   la derecha. Los mismos componentes: `card`, `field`, `big`, `primary`, `warn-text`, `error`.
5. **Prevención de errores.** Mejor que un buen mensaje de error es no permitir el error: valores por defecto sensatos,
   avisos antes de guardar («el precio es menor que el costo»), confirmación de lo destructivo.
6. **Reconocer antes que recordar.** Mostrar opciones (listas, sugerencias, últimos usados) en vez de pedir que la
   persona se acuerde. Ejemplos a la vista: qué decir al dictar, cómo se escribe el precio por mayor.
7. **Flexibilidad y eficiencia.** Atajos para la persona experta sin estorbar a la nueva: lector USB, teclas rápidas en la
   Caja, dictado, importar CSV.
8. **Diseño estético y minimalista.** Cada elemento compite por atención. Lo que se usa una vez al mes va plegado. Un solo
   botón destacado por pantalla.
9. **Reconocer, diagnosticar y recuperarse de errores.** Mensajes en lenguaje llano, que digan qué pasó y qué hacer:
   «Ese código ya es de Leche Gloria. Búscalo en Productos para editarlo», no «Error 23505».
10. **Ayuda y documentación.** Ayuda en contexto, corta y en el lugar: una línea `muted` bajo el título, ejemplos, la
    tarjeta «Cómo registrar productos». La guía larga está en `docs/GUIA.md`.

## 3. Ben Shneiderman: las 8 reglas de oro
1. **Buscar la consistencia** (= Nielsen 4).
2. **Servir a todos (usabilidad universal).** Novatos y expertos, vista cansada (texto ≥ 16 px, contraste ≥ 4.5:1, que
   ya garantiza `readableOn`), modo oscuro, `prefers-reduced-motion`, lector de pantalla (`aria-label` en todo control
   sin texto y `aria-live` en mensajes que aparecen solos).
3. **Retroalimentación informativa** (= Norman). Proporcional: un pitido para lo frecuente y un mensaje claro para lo raro
   o importante.
4. **Diálogos que cierran.** Las tareas tienen principio, medio y fin claros, y al terminar se dice que terminó y qué sigue
   («Guardado. ¿Registrar otro?»).
5. **Prevenir errores** (= Nielsen 5).
6. **Permitir deshacer fácilmente.** La gente explora más si sabe que puede volver atrás.
7. **Que la persona sienta el control.** Nada pasa sin que lo pida: sin cambios automáticos sorpresa, sin saltos de
   pantalla. La IA **propone** y la persona confirma; nunca guarda sola.
8. **Reducir la carga de memoria a corto plazo.** No pedir que se recuerde algo de una pantalla a otra. Mostrar el
   código escaneado, el producto elegido y lo que falta en el mismo lugar donde se usa.

## 4. Reglas concretas de Facturo (derivadas de lo anterior)
- **Etiquetas:** todo campo tiene etiqueta visible (`<label className="field">Texto <input/></label>`); el placeholder
  solo da un ejemplo («ej. 3.50»).
- **Un botón principal** por pantalla o paso (`className="primary"` o `"big primary"`), con un verbo que dice qué hace:
  «Guardar producto», no «Aceptar».
- **Estados de cada control:** normal, pasar el mouse, foco visible (`:focus-visible`, anillo `--focus-ring`),
  presionado, desactivado (con el motivo en texto cerca) y cargando («Guardando…»).
- **Mensajes:** éxito en `notice` (qué se hizo), aviso en `warn-text` (se puede seguir), error en `error` (no se pudo,
  y por qué y cómo arreglarlo). Siempre con `aria-live="polite"` si aparecen solos.
- **Vacíos:** una lista vacía dice por qué y ofrece la acción («Todavía no hay productos. Registra el primero»).
- **Destructivo:** confirmar nombrando el objeto («¿Anular la venta B001-123 de S/ 45.00?»); si se puede, deshacer.
- **Sonido y vibración** solo como retroalimentación de eventos físicos (leer un código, error de lectura); apagables.
- **Voz:** siempre se ve lo entendido y se puede corregir antes de guardar. Con la guía de qué decir a la vista.
- **Trazabilidad visible:** quien tiene el permiso ve quién registró o cambió algo y cuándo.

## 5. Lista de revisión por pantalla (copiar en el PR o en PROGRESS)
- [ ] ¿Se entiende en 5 segundos para qué es la pantalla? (título + una línea de ayuda)
- [ ] ¿Hay un solo botón principal y dice qué hace?
- [ ] ¿Todos los campos tienen etiqueta visible y el teclado correcto en el celular?
- [ ] ¿Cada acción da retroalimentación (cargando, éxito con detalle, error con solución)?
- [ ] ¿Se puede cancelar o volver sin perder lo escrito?
- [ ] ¿Lo destructivo pide confirmación nombrando el objeto?
- [ ] ¿Los errores frecuentes se previenen (validación en vivo, valores por defecto)?
- [ ] ¿Los vacíos explican y ofrecen la acción?
- [ ] ¿Funciona con una mano en un celular de 360 px y sin internet (o dice qué no se puede)?
- [ ] ¿Contraste, foco visible, `aria-label` y `aria-live` en orden? ¿Modo oscuro bien?
- [ ] ¿Las palabras son las de la tienda?

## Mapa de secciones (bloque 233, pedido de V45C0 el 2026-12-24)
Regla: lo de todos los días se ve; lo de la cuenta y lo poco usado va detrás de un menú. Igual que en las apps que la
gente ya usa (Facebook, WhatsApp, Yape): el perfil, la seguridad y las preferencias no están en la pantalla de trabajo.

| Lugar | Qué va | Qué NO va |
|---|---|---|
| Franja superior (una línea) | Inicio (logo o casita) · «Nombre – Rol» · módulos (solo en pantallas de 900 px o más) · ☰ | correo, ícono de persona, «dónde se guarda», botones de cuenta |
| Menú ☰ › Ir a | Inicio y los módulos que el usuario puede ver | — |
| Menú ☰ › Mi cuenta | correo de la nube (si hay), Mi PIN, Configuración (si tiene el permiso), Bloquear / Cambiar de usuario, Salir de la nube | — |
| Inicio | saludo, ventas de hoy, accesos rápidos, Escanear + segundo botón | — |
| Cada pantalla | la acción principal grande; 3–4 secundarias a la vista | lo complejo o poco usado: va en «Más opciones» (bloque 234) |

El menú es un panel modal a la derecha: el foco entra al abrir, Escape o tocar fuera lo cierra, y el fondo queda
`inert` (no se puede tocar ni leer con lector de pantalla mientras está abierto).
