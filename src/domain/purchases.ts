import { labelOrId } from './productProfile';
import { localDayKey } from './closing';
import { amount, BOM, csvRow } from './csv';
import type { Cents, Product, StockMovement } from './types';

export const NO_SUPPLIER = 'Sin proveedor';

export interface PurchaseLine {
  productId: string;
  name: string;
  quantity: number;
  costCents: Cents | null; // costo actual × cantidad (no guardamos el costo de cada compra)
}

export interface Purchase {
  key: string;
  at: string; // ISO del primer movimiento
  supplier: string;
  document: string;
  user: string;
  lines: PurchaseLine[];
  costCents: Cents; // suma de las líneas con costo
  withoutCost: number; // líneas sin costo
  /** Devolución a este proveedor (bloque 66): cantidades y costo en positivo, con el costo de ese momento. */
  returned?: true;
}

export interface SupplierRow {
  supplier: string;
  purchases: number;
  lastAt: string;
  costCents: Cents;
  withoutCost: number;
  returns: number; // devoluciones a este proveedor (bloque 66)
  returnedCents: Cents;
}

/** Proveedor y documento de un ingreso: de los campos de la recepción o, en datos viejos, de la nota. */
export function receiptInfo(m: StockMovement): { supplier: string; document: string; group: string } {
  if (m.receipt) return { supplier: m.receipt.supplier ?? '', document: m.receipt.document ?? '', group: m.receipt.id };
  const parts = (m.note ?? '').split(' · ');
  if (parts[0] === 'Recepción') {
    const doc = parts.find((x) => x.startsWith('doc. '));
    const supplier = parts.slice(1).filter((x) => x !== doc).join(' · ');
    // Una recepción vieja se reconoce por la misma nota, usuario y minuto.
    return { supplier, document: doc ? doc.slice(5) : '', group: `${m.note}|${m.user}|${m.createdAt.slice(0, 16)}` };
  }
  return { supplier: '', document: '', group: m.id }; // ingreso suelto
}

/** Compras (movimientos `purchase`) en días locales [from, to], agrupadas por recepción y por proveedor. */
export function purchasesReport(movements: StockMovement[], products: Product[], from: string, to: string, dayOf: (iso: string) => string = localDayKey) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const groups = new Map<string, Purchase>();
  for (const m of movements) {
    const day = dayOf(m.createdAt);
    if (day < from || day > to) continue;
    if (m.supplierReturn) {
      const r = m.supplierReturn;
      const key = `dev|${r.id}`;
      const g = groups.get(key) ?? { key, at: m.createdAt, supplier: r.supplier, document: r.document ?? '', user: m.user, lines: [], costCents: 0, withoutCost: 0, returned: true as const };
      const quantity = -m.quantity;
      const costCents = r.unitCostCents == null ? null : Math.round(r.unitCostCents * quantity);
      g.lines.push({ productId: m.productId, name: labelOrId(byId.get(m.productId), m.productId), quantity, costCents });
      if (costCents == null) g.withoutCost++;
      else g.costCents += costCents;
      groups.set(key, g);
      continue;
    }
    if (m.type !== 'purchase') continue;
    const info = receiptInfo(m);
    const p = byId.get(m.productId);
    const g = groups.get(info.group) ?? { key: info.group, at: m.createdAt, supplier: info.supplier || NO_SUPPLIER, document: info.document, user: m.user, lines: [], costCents: 0, withoutCost: 0 };
    if (m.createdAt < g.at) g.at = m.createdAt;
    const costCents = p?.costCents == null ? null : Math.round(p.costCents * m.quantity);
    g.lines.push({ productId: m.productId, name: labelOrId(p, m.productId), quantity: m.quantity, costCents });
    if (costCents == null) g.withoutCost++;
    else g.costCents += costCents;
    groups.set(info.group, g);
  }
  const purchases = [...groups.values()].sort((a, b) => b.at.localeCompare(a.at));
  const sup = new Map<string, SupplierRow>();
  for (const g of purchases) {
    const k = g.supplier.toLocaleLowerCase('es');
    const r = sup.get(k) ?? { supplier: g.supplier, purchases: 0, lastAt: g.at, costCents: 0, withoutCost: 0, returns: 0, returnedCents: 0 };
    if (g.returned) {
      r.returns++;
      r.returnedCents += g.costCents;
    } else {
      r.purchases++;
      if (g.at > r.lastAt) r.lastAt = g.at;
      r.costCents += g.costCents;
      r.withoutCost += g.withoutCost;
    }
    sup.set(k, r);
  }
  const suppliers = [...sup.values()].sort((a, b) => b.costCents - a.costCents || a.supplier.localeCompare(b.supplier, 'es'));
  return { purchases, suppliers };
}

export const PURCHASES_HEADER = ['fecha', 'proveedor', 'documento', 'usuario', 'producto', 'cantidad', 'costo', 'tipo'];

export function purchasesToCsv(purchases: Purchase[], dayOf: (iso: string) => string = localDayKey): string {
  const out = [csvRow(PURCHASES_HEADER)];
  for (const g of purchases) for (const l of g.lines) out.push(csvRow([dayOf(g.at), g.supplier, g.document, g.user, l.name, l.quantity, l.costCents == null ? '' : amount(l.costCents), g.returned ? 'devolucion' : 'compra']));
  return BOM + out.join('\r\n') + '\r\n';
}
