import { productLabel } from './productProfile';
import { toEAN13 } from './ean13';
import { formatPEN } from './money';
import type { PriceChange, Product } from './types';

export interface ShelfLabel {
  productId: string;
  name: string;
  price: string; // "S/ 4.50"
  unit: string; // "c/u" o "el kg"
  ean13: string | null; // null: el código no es EAN-13/UPC-A, se imprime solo el texto
  code: string;
}

export function shelfLabel(p: Product): ShelfLabel {
  return {
    productId: p.id,
    name: productLabel(p),
    price: formatPEN(p.priceCents),
    unit: p.unit === 'kg' ? 'el kg' : 'c/u',
    ean13: toEAN13(p.barcode),
    code: p.barcode,
  };
}

/**
 * Productos activos cuyo precio cambió desde una fecha (YYYY-MM-DD, hora local),
 * en el orden del catálogo. Sirve para reimprimir solo las etiquetas que quedaron viejas.
 */
export function changedSince(products: Product[], changes: PriceChange[], sinceDay: string, dayOf: (iso: string) => string): Product[] {
  const ids = new Set(changes.filter((c) => dayOf(c.createdAt) >= sinceDay && c.oldPriceCents !== c.newPriceCents).map((c) => c.productId));
  return products.filter((p) => p.active && ids.has(p.id));
}

/** Etiquetas por hoja A4 con la grilla del CSS (3 columnas × 8 filas). */
export const LABELS_PER_PAGE = 24;
