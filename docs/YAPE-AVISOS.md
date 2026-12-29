# Avisos de yapeos: que Facturo se entere cuando te yapean

Yape no tiene una conexión oficial para cuentas de personas. Lo que sí hay es la **notificación** que Yape muestra
en tu celular cuando te yapean. Una app de Android puede reenviar esa notificación a Facturo; Facturo lee el monto,
el nombre y el código de seguridad, y:

- en el **cobro con Yape** avisa «Llegó S/ 12.50 de Juan P. · código 427» y lo pone como referencia de la venta;
- en **Cuentas › Cierre** suma los yapeos del día y los compara con lo cobrado con Yape en las ventas.

Es un **aviso para cuadrar la caja**, no un pago confirmado: lo que vale siempre es lo que dice la app de Yape
(los estafadores muestran capturas falsas; Facturo solo cuenta notificaciones que llegaron al celular del negocio).

## 1. Activar el buzón en Facturo

1. En la PC o tablet de la caja: **Equipo › Configuración › Avisos de yapeos › Activar avisos de yapeos**.
2. Aparecen una **dirección** (`https://…/api/yapeos/<id>`) y una **clave**. La clave queda guardada solo en ese
   equipo: los avisos se ven en el cobro y en el cierre **de ese equipo**.
3. No compartas la clave: quien la tenga puede mandar avisos falsos o leer los yapeos.

## 2. Reenviar las notificaciones desde el celular de Yape (MacroDroid, gratis)

Funciona en el celular Android donde llegan los Yape (iPhone no deja leer notificaciones de otras apps).

1. Instala **MacroDroid** desde Play Store. La versión gratis permite 5 macros: basta con una.
2. **Agregar macro**:
   - **Disparador**: *Notificación › Notificación recibida* → *Seleccionar aplicaciones* → **Yape**. En *Texto*,
     elige «Cualquiera». Dale a MacroDroid el permiso de **acceso a notificaciones** cuando lo pida.
   - **Acción**: *Conectividad › Solicitud HTTP*:
     - Método **POST**, URL = la **dirección** de Facturo.
     - Cabecera: `Authorization` = `Bearer <la clave>` (con un espacio después de «Bearer»).
     - Cuerpo: tipo **texto/JSON**, y con el botón de «texto mágico» (…) inserta el **título** y el **texto de la
       notificación**, por ejemplo: `{"title": "<título>", "text": "<texto de la notificación>"}`. Si prefieres,
       basta con mandar solo el texto de la notificación como texto plano.
3. Guarda la macro y en los ajustes de Android quita a MacroDroid de la **optimización de batería** (si no, Android
   la duerme y deja de reenviar).

Si tu app de reenvío no deja poner cabeceras, usa la dirección con la clave al final:
`https://…/api/yapeos/<id>?clave=<la clave>`.

Otras apps que hacen lo mismo (cualquiera que haga un POST al recibir una notificación): Tasker (de pago),
«Notification Forwarder», «SMS & Notification Forwarder», Automate.

## 3. Probar

Pídele a alguien que te yapee S/ 0.10 (o yapéate desde otra cuenta). En **Equipo › Configuración › Avisos de
yapeos** debe aparecer «Hoy: 1 yapeo · S/ 0.10». Si dice «N avisos que no eran yapeos recibidos», el aviso llega
pero no trae el monto: revisa que el cuerpo incluya el **texto** de la notificación, no solo el título.

## Qué entiende Facturo

- El monto `S/ 12.50`, `S/.8`, `S/ 1,250.50` o `S/ 3,50`.
- El nombre en formas como «Juan P. te envió un pago…», «Recibiste un yape de S/ 5 de Ana», «Yape de Rosa Q. por …».
- El código de seguridad de 3 dígitos («código de seguridad: 427»).
- **No** cuenta: solicitudes de pago («ha solicitado un pago»), yapeos que tú hiciste («Yapeaste…»), publicidad o
  sorteos, ni el mismo aviso repetido en menos de 3 minutos.

## Datos

En el buzón (Cloudflare, plan gratis) se guardan monto, nombre, código, hora y el texto del aviso (hasta 300
caracteres), de los **últimos 40 días**; lo más viejo se borra solo. La clave se guarda solo como resumen SHA-256.
Código: `src/domain/yapeInbox.ts` (lector y servidor, con pruebas), `worker/yapeStore.ts`, `src/live/yapeInbox.ts`.
