import { productLabel } from './productProfile';
import { BOM, csvRow } from './csv';
import { receiptInfo } from './purchases';
import { restockList } from './restock';
import type { Product, StockMovement } from './types';

/** Un proveedor (bloque 51). El nombre es el que se escribe en las recepciones. */
export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  note?: string;
  /** Días que tarda en entregar un pedido (bloque 154); sin valor = no se sabe. */
  leadDays?: number;
}

export type SupplierInput = Omit<Supplier, 'id'> & { id?: string };

export const SUPPLIER_NAME_MAX = 60;
export const SUPPLIER_NOTE_MAX = 120;
export const SUPPLIER_LEAD_DAYS_MAX = 365;
export const NO_SUPPLIER_ORDER = 'Sin proveedor';

const key = (name: string) => name.trim().toLocaleLowerCase('es').replace(/\s+/g, ' ');

/** Limpia y valida un proveedor; devuelve el error para mostrar o el proveedor limpio (sin id). */
export function cleanSupplier(input: SupplierInput, existing: Supplier[]): { error: string } | { supplier: Omit<Supplier, 'id'> } {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Escribe el nombre del proveedor' };
  if (name.length > SUPPLIER_NAME_MAX) return { error: `El nombre puede tener hasta ${SUPPLIER_NAME_MAX} caracteres` };
  const twin = existing.find((s) => s.id !== input.id && key(s.name) === key(name));
  if (twin) return { error: `Ya existe el proveedor "${twin.name}"` };
  const phone = input.phone?.trim() || undefined;
  if (phone && !/^\+?[\d ]{6,20}$/.test(phone)) return { error: 'El teléfono solo lleva números, espacios y un + al inicio' };
  const note = input.note?.trim() || undefined;
  if (note && note.length > SUPPLIER_NOTE_MAX) return { error: `La nota puede tener hasta ${SUPPLIER_NOTE_MAX} caracteres` };
  const lead = input.leadDays;
  if (lead != null && (!Number.isInteger(lead) || lead < 0 || lead > SUPPLIER_LEAD_DAYS_MAX)) return { error: `Los días de entrega son un entero de 0 a ${SUPPLIER_LEAD_DAYS_MAX}` };
  return { supplier: { name, ...(phone ? { phone } : {}), ...(note ? { note } : {}), ...(lead != null ? { leadDays: lead } : {}) } };
}

/** Busca un proveedor por nombre, sin importar mayúsculas ni espacios de más. */
export function supplierByName(suppliers: Supplier[], name: string): Supplier | undefined {
  const k = key(name);
  return k ? suppliers.find((s) => key(s.name) === k) : undefined;
}

/** Nombres que aparecen en las recepciones y todavía no están en la lista, del más usado al menos usado. */
export function suggestedSuppliers(suppliers: Supplier[], movements: StockMovement[]): { name: string; receipts: number }[] {
  const seen = new Map<string, { name: string; groups: Set<string> }>();
  for (const m of movements) {
    if (m.type !== 'purchase') continue;
    const info = receiptInfo(m);
    const name = info.supplier.trim().replace(/\s+/g, ' ');
    if (!name || supplierByName(suppliers, name)) continue;
    const e = seen.get(key(name)) ?? { name, groups: new Set<string>() };
    e.groups.add(info.group);
    seen.set(key(name), e);
  }
  return [...seen.values()]
    .map((e) => ({ name: e.name, receipts: e.groups.size }))
    .sort((a, b) => b.receipts - a.receipts || a.name.localeCompare(b.name, 'es'));
}

/**
 * Proveedor de cada producto: el habitual si lo tiene; si no, el de su última recepción, si ese nombre
 * está en la lista. Devuelve id de proveedor por id de producto.
 */
export function supplierOfProducts(products: Product[], suppliers: Supplier[], movements: StockMovement[]): Map<string, string> {
  const ids = new Set(suppliers.map((s) => s.id));
  const out = new Map<string, string>();
  const last = new Map<string, { at: string; supplierId: string }>();
  for (const m of movements) {
    if (m.type !== 'purchase') continue;
    const s = supplierByName(suppliers, receiptInfo(m).supplier);
    if (!s) continue;
    const prev = last.get(m.productId);
    if (!prev || m.createdAt >= prev.at) last.set(m.productId, { at: m.createdAt, supplierId: s.id });
  }
  for (const p of products) {
    if (p.supplierId && ids.has(p.supplierId)) out.set(p.id, p.supplierId);
    else if (last.has(p.id)) out.set(p.id, last.get(p.id)!.supplierId);
  }
  return out;
}

export interface OrderLine {
  productId: string;
  barcode: string;
  name: string;
  unit: Product['unit'];
  stock: number;
  minStock: number;
  quantity: number; // sugerido: llegar al doble del mínimo
}

export interface SuggestedOrder {
  supplier: Supplier | null; // null = productos sin proveedor
  lines: OrderLine[];
}

/** Pedido sugerido por proveedor con lo que está en su mínimo o debajo. Los que no tienen proveedor van al final. */
export function suggestedOrders(products: Product[], suppliers: Supplier[], movements: StockMovement[]): SuggestedOrder[] {
  const of = supplierOfProducts(products, suppliers, movements);
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const groups = new Map<string, SuggestedOrder>();
  for (const { product: p, suggested } of restockList(products)) {
    const sid = of.get(p.id) ?? '';
    const g = groups.get(sid) ?? { supplier: byId.get(sid) ?? null, lines: [] };
    g.lines.push({ productId: p.id, barcode: p.barcode, name: productLabel(p), unit: p.unit, stock: p.stock, minStock: p.minStock, quantity: suggested });
    groups.set(sid, g);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.supplier !== !b.supplier) return a.supplier ? -1 : 1;
    return (a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? '', 'es');
  });
}

const qtyText = (q: number, unit: Product['unit']) => (unit === 'kg' ? `${q} kg` : `${q}`);

/** El pedido como texto para copiar y pegar (WhatsApp, correo). No se envía solo. */
export function orderText(order: SuggestedOrder, businessName: string): string {
  const who = order.supplier ? order.supplier.name : NO_SUPPLIER_ORDER;
  const head = `Pedido de ${businessName.trim() || 'la tienda'}${order.supplier ? ` para ${who}` : ''}:`;
  return [head, ...order.lines.map((l) => `- ${qtyText(l.quantity, l.unit)} × ${l.name} (código ${l.barcode})`)].join('\n');
}

export const ORDER_HEADER = ['proveedor', 'codigo', 'producto', 'unidad', 'stock', 'minimo', 'pedir'];

export function ordersToCsv(orders: SuggestedOrder[]): string {
  const rows = [csvRow(ORDER_HEADER)];
  for (const o of orders) {
    for (const l of o.lines) rows.push(csvRow([o.supplier?.name ?? NO_SUPPLIER_ORDER, l.barcode, l.name, l.unit, l.stock, l.minStock, l.quantity]));
  }
  return BOM + rows.join('\r\n') + '\r\n';
}
