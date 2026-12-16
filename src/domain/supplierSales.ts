// Ventas por proveedor (bloque 98): agrupa las filas por producto del reporte de ventas
// según el proveedor habitual de cada producto. Un combo cuenta como combo (con su propio
// proveedor, si lo tiene), no por sus partes. "Sin proveedor" va al final.
import { amount, BOM, csvRow } from './csv';
import type { ProductRow } from './reports';
import type { Supplier } from './suppliers';
import type { Cents, Product } from './types';

export const NO_SUPPLIER = 'Sin proveedor';

export interface SupplierSalesRow {
  supplierId: string | null;
  supplier: string;
  products: number; // productos distintos vendidos
  quantity: number;
  netCents: Cents;
  marginCents: Cents | null; // solo con los productos que tienen costo
  withoutCost: number;
  sharePct: number; // parte del neto total, con un decimal
}

export function supplierSales(byProduct: ProductRow[], products: Product[], suppliers: Supplier[]): SupplierSalesRow[] {
  const supplierOf = new Map(products.map((p) => [p.id, p.supplierId]));
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  const groups = new Map<string, SupplierSalesRow>();
  let total = 0;
  for (const r of byProduct) {
    const sid = supplierOf.get(r.productId);
    const known = sid != null && names.has(sid) ? sid : null;
    const key = known ?? '';
    let g = groups.get(key);
    if (!g) {
      g = { supplierId: known, supplier: known ? names.get(known)! : NO_SUPPLIER, products: 0, quantity: 0, netCents: 0, marginCents: null, withoutCost: 0, sharePct: 0 };
      groups.set(key, g);
    }
    g.products += 1;
    g.quantity += r.quantity;
    g.netCents += r.netCents;
    total += r.netCents;
    if (r.marginCents == null) g.withoutCost += 1;
    else g.marginCents = (g.marginCents ?? 0) + r.marginCents;
  }
  const rows = [...groups.values()];
  for (const g of rows) g.sharePct = total > 0 ? Math.round((g.netCents / total) * 1000) / 10 : 0;
  return rows.sort((a, b) => {
    if ((a.supplierId == null) !== (b.supplierId == null)) return a.supplierId == null ? 1 : -1;
    return b.netCents - a.netCents || a.supplier.localeCompare(b.supplier, 'es');
  });
}

export const SUPPLIER_SALES_HEADER = ['proveedor', 'productos', 'cantidad', 'neto', 'ganancia', 'sin_costo', 'parte_pct'];

export function supplierSalesToCsv(rows: SupplierSalesRow[]): string {
  const out = [csvRow(SUPPLIER_SALES_HEADER)];
  for (const r of rows) {
    out.push(csvRow([r.supplier, r.products, r.quantity, amount(r.netCents), r.marginCents == null ? '' : amount(r.marginCents), r.withoutCost, r.sharePct.toFixed(1)]));
  }
  return BOM + out.join('\r\n') + '\r\n';
}
