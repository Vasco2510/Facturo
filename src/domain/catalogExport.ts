import { BOM, amount, csvRow } from './csv';
import { marginPct, productCost } from './margin';
import type { Supplier } from './suppliers';
import type { Product } from './types';

/**
 * Catálogo completo a CSV (bloque 86). Las 7 primeras columnas son las de la importación, para que el archivo
 * sirva de plantilla en otra tienda o de respaldo legible; las demás son informativas.
 */
export const CATALOG_HEADER = ['codigo', 'nombre', 'precio', 'stock', 'categoria', 'costo', 'minimo', 'unidad', 'activo', 'proveedor', 'codigos_extra', 'plu', 'combo', 'margen_pct'];

/** Ordenado por categoría (sin categoría al final) y nombre. Inactivos incluidos, marcados con activo=no. */
export function catalogToCsv(products: Product[], suppliers: Supplier[]): string {
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  const cat = (p: Product) => p.category?.trim() ?? '';
  const sorted = [...products].sort((a, b) => {
    const ca = cat(a);
    const cb = cat(b);
    if (!ca !== !cb) return ca ? -1 : 1;
    return ca.localeCompare(cb, 'es') || a.name.localeCompare(b.name, 'es');
  });
  const out = [csvRow(CATALOG_HEADER)];
  for (const p of sorted) {
    const cost = productCost(p, products);
    out.push(
      csvRow([
        p.barcode,
        p.name,
        amount(p.priceCents),
        p.stock,
        cat(p),
        cost == null ? '' : amount(cost),
        p.minStock,
        p.unit,
        p.active ? 'si' : 'no',
        p.supplierId ? (supplierName.get(p.supplierId) ?? '') : '',
        (p.altBarcodes ?? []).join(' '),
        p.plu ?? '',
        p.combo?.length ? 'si' : 'no',
        cost == null ? '' : marginPct(p.priceCents, cost),
      ]),
    );
  }
  return BOM + out.join('\r\n') + '\r\n';
}

/** Nombre del archivo con la fecha del día. */
export const catalogFileName = (day: string) => `catalogo_${day}.csv`;
