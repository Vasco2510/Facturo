---
name: leer-facturas
description: Lee fotos de facturas, boletas o notas de proveedores de la bodega (carpeta .cache/facturas/ o la que diga V45C0) y deja por cada una un archivo <foto>.claude.json con el esquema de ai-proxy, para abrirlo en Vitrina › Precios y ofertas › Costos de factura. Úsala cuando V45C0 pida «lee las facturas», «pasa las facturas» o deje fotos nuevas de proveedores.
---

# Leer facturas de proveedores con Claude (bloque 253)

El lector gratis (Groq) no alcanza para facturas largas: esta cuenta de Claude lee las fotos en la PC. La app no llama a
Claude: abre el `.json` que dejas aquí («O abre la lectura que hizo Claude en la PC»).

## Privacidad (no negociable)
- Las fotos traen nombre, DNI y dirección del dueño: **nunca** van al repositorio, a otra web ni a otro servicio.
- Solo se lee la carpeta indicada; los `.json` se guardan **en la misma carpeta** (`.cache/` está en `.gitignore`).
- En el `.json` no va nada del cliente (el dueño): solo proveedor, RUC del proveedor, número, fecha, montos y líneas.

## Cómo
1. Lista las imágenes (`.jpg`, `.jpeg`, `.png`, `.webp`) de la carpeta que no tengan ya su `<nombre>.claude.json`
   (si V45C0 pide releer, rehazlas).
2. Mira cada foto con la herramienta de lectura de imágenes. Si una zona no se lee, ese dato va en `null`: **nunca
   inventes ni calcules un número que no esté escrito**.
3. Escribe `<nombre>.claude.json` (UTF-8) con exactamente este esquema (el mismo de `INVOICE_PROMPT` en
   `supabase/functions/ai-proxy/logic.ts`):

```json
{
  "proveedor": "EMPRESA S.A.C.",
  "ruc": "20xxxxxxxxx",
  "numero": "B001-0064120",
  "fecha": "01/10/2026",
  "precios_incluyen_igv": null,
  "subtotal": 17.75,
  "igv": 3.19,
  "total": 20.94,
  "lineas": [
    ["codigo", "DESCRIPCION TAL CUAL", "cantidad como texto", "unidad", null, 4.36, 13.08, null, null]
  ]
}
```

   Cada línea: `[codigo, descripcion, cantidad, unidad, unidades_por_paquete, valor_unitario, importe, descuento, bonificacion]`.

## Reglas sacadas de 13 facturas reales
- **cantidad como texto, tal cual**: «1-» (1 caja), «-6» (6 sueltas), «2-3», «0.15» (Cynkat: cajas.unidades), «1.000»,
  «0.25» (docenas). La app la interpreta; no la conviertas tú.
- **unidad** como está: NIU, UND, UNI, CJ, CAX30, PCK, DOC, PAQ, KG. Si la línea trae unidades y kilos y el precio es
  por kilo (pollo «X KG»), cantidad = kilos y unidad = KG.
- **descripcion completa**, con la presentación pegada como esté («500MLX12», «CAJX32UN», «30X108G»).
- **importe = el último valor de la línea** (V. Venta Final, con ISC si lo hay). Una línea gratis (BONIF., «B.»,
  100 %, promoción) va con importe 0.
- **valor_unitario** es el de la columna P.Unit / P.U / Precio de esa línea, sea con o sin IGV: no lo conviertas.
- Si la nota solo tiene una columna de montos («Total S/.»), ese monto es el **importe** y valor_unitario va en null.
- **igv** = el I.G.V. (nunca la percepción). **total** = importe total **sin** la percepción. **subtotal** = op. gravada
  / valor venta. **precios_incluyen_igv**: true si la columna de precios dice «C.IGV» o «inc. IGV», false si dice valor
  sin IGV; si no lo dice, null (la app lo deduce de las sumas).
- El **ruc** es el del proveedor (emisor), 11 dígitos; nunca el DNI del cliente.

## Después
- Si existe `.cache/facturas/costos-esperados.json`, corre `npx vitest run src/tooling/invoiceCalibration.test.ts
  --silent=false` y di cuántas líneas cuadran con lo transcrito a mano.
- Responde con una tabla corta: foto → proveedor, número, líneas leídas, total, y lo que no se pudo leer.
