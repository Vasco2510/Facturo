/**
 * Reglas de la lista de la venta (bloque 240, pedido de V45C0):
 *
 * - **Un código se escanea una sola vez por venta.** Si el producto ya está en la lista, leerlo otra vez no suma: se
 *   avisa y se ofrece «+1» (así una doble lectura por accidente nunca cobra de más). Los productos a granel por peso
 *   sí se pueden volver a pesar (cada pesada es otra cantidad), salvo la misma etiqueta de balanza dos veces.
 * - **−1 solo con 2 o más unidades.** Con 1 unidad, para sacarlo de la lista está la papelera (con confirmación).
 * - **+1 siempre.**
 * - En la lista se ve el nombre; el código de barras solo si el producto no tiene nombre.
 */
import type { CartLine } from './types';

/** Por qué no se suma esta lectura (null = se suma). `code` es el leído; `seenCodes`, los ya leídos en esta venta. */
export function repeatedScan(
  lines: readonly CartLine[],
  product: { id: string; unit?: string },
  code: string,
  seenCodes: ReadonlySet<string> = new Set(),
): string | null {
  const line = lines.find((l) => l.productId === product.id);
  if (!line) return null;
  if (product.unit === 'kg' && !seenCodes.has(code.trim())) return null;
  const name = shortName(line.name);
  return product.unit === 'kg' ? `Esa etiqueta de ${name} ya se leyó.` : `${name} ya está en la lista. Para llevar otro, toca +1.`;
}

/** ¿Se puede restar una unidad? Solo por unidades y con 2 o más. */
export function canDecrease(line: Pick<CartLine, 'quantity' | 'unit'>): boolean {
  return line.unit !== 'kg' && line.quantity >= 2;
}

/** Nombre abreviado para avisos y confirmaciones: corta en una palabra y pone «…». */
export function shortName(name: string, max = 28): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  // Junta palabras enteras mientras quepan (con el «…»); si la primera ya no cabe, la corta.
  let out = '';
  for (const word of clean.split(' ')) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > max - 1) break;
    out = next;
  }
  return `${out || clean.slice(0, max - 1)}…`;
}

/** Lo que se muestra como título de la línea: el nombre, o el código si no hay nombre. */
export function lineTitle(line: Pick<CartLine, 'name' | 'barcode'>): string {
  return line.name.trim() || `Código ${line.barcode}`;
}

/** Texto de la confirmación de la papelera. */
export function removeQuestion(line: Pick<CartLine, 'name' | 'quantity' | 'unit' | 'barcode'>): string {
  const what = shortName(lineTitle(line));
  const qty = line.unit === 'kg' ? '' : line.quantity > 1 ? ` (${line.quantity} unidades)` : '';
  return `¿Quitar ${what}${qty} de la venta?`;
}
