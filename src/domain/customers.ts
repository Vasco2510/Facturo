import type { Cents, Customer, Sale } from './types';

export interface CustomerSummary {
  customer: Customer;
  salesCount: number; // ventas vigentes
  voidedCount: number;
  spentCents: Cents; // cobrado en ventas vigentes menos lo reembolsado
  lastAt: string | null; // última compra (ISO)
}

const key = (c: Pick<Customer, 'docType' | 'docNumber'>) => `${c.docType}:${c.docNumber}`;

/** Normaliza para buscar: minúsculas y sin tildes. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Resumen de compras por cliente, ordenado por la compra más reciente. */
export function customerSummaries(customers: Customer[], sales: Sale[]): CustomerSummary[] {
  const map = new Map<string, CustomerSummary>();
  for (const c of customers) map.set(key(c), { customer: c, salesCount: 0, voidedCount: 0, spentCents: 0, lastAt: null });
  for (const s of sales) {
    if (!s.customer) continue;
    let row = map.get(key(s.customer));
    if (!row) {
      // Venta de un cliente que ya no está en la lista (por ejemplo, de un respaldo viejo): igual se muestra.
      row = { customer: s.customer, salesCount: 0, voidedCount: 0, spentCents: 0, lastAt: null };
      map.set(key(s.customer), row);
    }
    if (s.status === 'voided') {
      row.voidedCount++;
      continue;
    }
    row.salesCount++;
    row.spentCents += s.totalCents - (s.returns ?? []).reduce((a, r) => a + r.refundCents, 0);
    if (!row.lastAt || s.createdAt > row.lastAt) row.lastAt = s.createdAt;
  }
  return [...map.values()].sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.customer.docNumber.localeCompare(b.customer.docNumber));
}

/** Busca por número de documento (desde el inicio) o por cualquier parte del nombre. */
export function searchCustomers(rows: CustomerSummary[], query: string): CustomerSummary[] {
  const q = fold(query.trim());
  if (!q) return rows;
  return rows.filter((r) => r.customer.docNumber.toLowerCase().startsWith(q) || fold(r.customer.name ?? '').includes(q));
}

/** Compras de un cliente, de la más nueva a la más vieja. */
export function customerSales(sales: Sale[], c: Pick<Customer, 'docType' | 'docNumber'>): Sale[] {
  return sales.filter((s) => s.customer && key(s.customer) === key(c)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (n.length < 2) return 'Escribe el nombre (al menos 2 letras)';
  if (n.length > 100) return 'El nombre es muy largo (máx. 100 caracteres)';
  return null;
}

export interface CustomerVisit {
  salesCount: number; // ventas vigentes
  spentCents: Cents; // cobrado menos reembolsado
  avgCents: Cents; // ticket promedio (redondeado)
  lastAt: string | null;
  favorites: { name: string; quantity: number }[]; // lo que más lleva (hasta 3)
}

/**
 * Resumen corto de un cliente para la caja (bloque 85): compras vigentes, gasto, última visita y lo que más lleva.
 * Devuelve null si nunca compró (o solo tiene ventas anuladas), para no mostrar nada.
 */
export function customerVisit(sales: Sale[], c: Pick<Customer, 'docType' | 'docNumber'>, favorites = 3): CustomerVisit | null {
  const own = customerSales(sales, c).filter((s) => s.status !== 'voided');
  if (!own.length) return null;
  const spentCents = own.reduce((a, s) => a + s.totalCents - (s.returns ?? []).reduce((b, r) => b + r.refundCents, 0), 0);
  const qty = new Map<string, { name: string; quantity: number }>();
  for (const s of own)
    for (const l of s.lines) {
      const row = qty.get(l.productId) ?? { name: l.name, quantity: 0 };
      row.quantity = Math.round((row.quantity + l.quantity) * 1000) / 1000;
      qty.set(l.productId, row);
    }
  const fav = [...qty.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)).slice(0, favorites);
  return { salesCount: own.length, spentCents, avgCents: Math.round(spentCents / own.length), lastAt: own[0].createdAt, favorites: fav };
}
