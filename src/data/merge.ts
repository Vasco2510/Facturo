import { supplierByName } from '../domain/suppliers';
/**
 * Unir datos guardados aparte (bloque 48). Caso: un día la base del navegador no abrió y se siguió
 * vendiendo en localStorage (bloque 44), o se trae el respaldo de otro equipo. Se agregan a la base
 * principal las ventas, movimientos, clientes y demás registros que no estén (por id), sin duplicar.
 *
 * Reglas:
 * - Lo que ya está en la principal manda (precios, nombres, configuración no se tocan).
 * - Cada venta nueva recibe el siguiente número de la principal y guarda su número original.
 * - Los movimientos nuevos se aplican al stock actual en orden de fecha (su "stock después" se recalcula).
 * - Un producto que solo está en los datos aparte se agrega; si su código ya es de otro producto,
 *   se usa ese otro producto (mismo artículo con distinto id).
 */
import { MAX_ACTIVITY_RECORDS } from '../domain/activity';
import { codeOwner, productCodes } from '../domain/productCodes';
import type { Product, Sale, StockMovement } from '../domain/types';
import type { State } from './localRepository';

export interface MergeReport {
  salesAdded: number;
  salesSkipped: number; // ya estaban
  movementsAdded: number;
  productsAdded: number;
  productsMatchedByCode: number;
  customersAdded: number;
  otherAdded: number; // historial de precios, promociones, turnos cerrados, anotaciones
  openShiftSkipped: boolean;
  /** Productos cuyo stock cambió: id → [antes, después]. */
  stock: { productId: string; name: string; before: number; after: number }[];
}

export function mergeStates(main: State, other: State, opts: { now: Date; newId: () => string; user: string }): { state: State; report: MergeReport } {
  const s: State = structuredClone(main);
  const at = opts.now.toISOString();
  const report: MergeReport = { salesAdded: 0, salesSkipped: 0, movementsAdded: 0, productsAdded: 0, productsMatchedByCode: 0, customersAdded: 0, otherAdded: 0, openShiftSkipped: false, stock: [] };

  // Productos: mapa de id de los datos aparte → id en la principal.
  const productId = new Map<string, string>();
  const byId = new Map(s.products.map((p) => [p.id, p]));
  for (const p of other.products) {
    if (byId.has(p.id)) {
      productId.set(p.id, p.id);
      continue;
    }
    const owner = productCodes(p).map((c) => codeOwner(s.products, c)).find(Boolean);
    if (owner) {
      productId.set(p.id, owner.id);
      report.productsMatchedByCode++;
      continue;
    }
    // Producto nuevo: entra con stock 0; sus movimientos le darán el stock.
    const added: Product = { ...structuredClone(p), stock: 0 };
    s.products.push(added);
    byId.set(added.id, added);
    productId.set(p.id, p.id);
    report.productsAdded++;
  }
  const mapProduct = (id: string) => productId.get(id) ?? id;
  const stockBefore = new Map(s.products.map((p) => [p.id, p.stock]));

  // Ventas nuevas, en orden de fecha, con número nuevo.
  const saleIds = new Set(s.sales.map((x) => x.id));
  const newSales = other.sales.filter((x) => !saleIds.has(x.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  report.salesSkipped = other.sales.length - newSales.length;
  for (const x of newSales) {
    const sale: Sale = structuredClone(x);
    sale.mergedFrom = { number: x.number, at };
    sale.number = s.nextSaleNumber++;
    sale.lines = sale.lines.map((l) => ({ ...l, productId: mapProduct(l.productId) }));
    for (const r of sale.returns ?? []) r.lines = r.lines.map((l) => ({ ...l, productId: mapProduct(l.productId) }));
    s.sales.push(sale);
    report.salesAdded++;
  }

  // Movimientos nuevos aplicados al stock actual, en orden de fecha.
  const movIds = new Set(s.movements.map((m) => m.id));
  const newMovs = other.movements.filter((m) => !movIds.has(m.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const m0 of newMovs) {
    const m: StockMovement = { ...structuredClone(m0), productId: mapProduct(m0.productId) };
    const p = byId.get(m.productId);
    if (!p) continue; // producto que no existe en ningún lado: no se puede aplicar
    p.stock = round3(p.stock + m.quantity);
    m.stockAfter = p.stock;
    m.note = m.note ? `${m.note} (unido)` : 'Unido desde datos guardados aparte';
    s.movements.push(m);
    report.movementsAdded++;
  }

  // Clientes por documento.
  const docs = new Set(s.customers.map((c) => `${c.docType}:${c.docNumber}`));
  for (const c of other.customers) {
    const k = `${c.docType}:${c.docNumber}`;
    if (docs.has(k)) continue;
    docs.add(k);
    s.customers.push({ ...c });
    report.customersAdded++;
  }

  // Lo demás, por id.
  const addById = <T extends { id: string }>(into: T[], from: T[], map: (x: T) => T = (x) => x, keep: (x: T) => boolean = () => true) => {
    const ids = new Set(into.map((x) => x.id));
    for (const x of from) {
      if (ids.has(x.id) || !keep(x)) continue;
      into.push(map(structuredClone(x)));
      report.otherAdded++;
    }
  };
  addById(s.priceChanges, other.priceChanges, (c) => ({ ...c, productId: mapProduct(c.productId) }));
  addById(s.promotions, other.promotions ?? [], (p) => ({ ...p, productId: mapProduct(p.productId) }), (p) => byId.has(mapProduct(p.productId)));
  // Abonos de fiado: por id (bloque 58).
  addById(s.creditPayments, other.creditPayments ?? []);
  addById(s.cashMoves, other.cashMoves ?? []);
  addById(s.scheduledPrices, other.scheduledPrices ?? []);
  // Comprobantes de compra (bloque 123): por id; sus fotos no viajan en el estado.
  addById(s.purchaseDocs, other.purchaseDocs ?? [], (d) => ({ ...d, lines: d.lines.map((l) => ({ ...l, productId: mapProduct(l.productId) })) }));
  // Pagos a proveedores (bloque 127): por id.
  addById(s.supplierPayments, other.supplierPayments ?? []);
  // Registros financieros (bloque 130): por id.
  addById(s.financeEntries, other.financeEntries ?? []);
  const mainHasOpen = s.shifts.some((x) => !x.closed);
  addById(s.shifts, other.shifts ?? [], undefined, (x) => {
    if (!x.closed && mainHasOpen) {
      report.openShiftSkipped = true;
      return false;
    }
    return true;
  });
  // Proveedores: por id, o por nombre si ya existe uno igual.
  const supplierMap = new Map<string, string>();
  for (const x of other.suppliers ?? []) {
    const same = s.suppliers.find((y) => y.id === x.id) ?? supplierByName(s.suppliers, x.name);
    if (same) supplierMap.set(x.id, same.id);
    else {
      s.suppliers.push(structuredClone(x));
      supplierMap.set(x.id, x.id);
      report.otherAdded++;
    }
  }
  for (const p of s.products) {
    if (p.supplierId && !s.suppliers.some((y) => y.id === p.supplierId)) p.supplierId = supplierMap.get(p.supplierId) ?? p.supplierId;
    if (p.supplierId && !s.suppliers.some((y) => y.id === p.supplierId)) delete p.supplierId;
  }
  addById(s.activity, other.activity ?? []);
  s.activity.sort((a, b) => a.at.localeCompare(b.at));

  for (const p of s.products) {
    const before = stockBefore.get(p.id) ?? 0;
    if (before !== p.stock) report.stock.push({ productId: p.id, name: p.name, before, after: p.stock });
  }

  s.activity.push({
    id: opts.newId(),
    at,
    user: opts.user,
    kind: 'respaldo',
    detail: `Unió datos guardados aparte: ${report.salesAdded} ventas y ${report.movementsAdded} movimientos de stock${report.productsAdded ? `, ${report.productsAdded} productos nuevos` : ''}`,
  });
  if (s.activity.length > MAX_ACTIVITY_RECORDS) s.activity.splice(0, s.activity.length - MAX_ACTIVITY_RECORDS);
  return { state: s, report };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** "Se unieron 3 ventas…" para mostrar al terminar. */
export function mergeSummary(r: MergeReport): string {
  if (r.salesAdded === 0 && r.movementsAdded === 0 && r.customersAdded === 0 && r.otherAdded === 0 && r.productsAdded === 0) return 'No había nada nuevo: todo eso ya estaba en los datos de ahora.';
  const parts = [`${r.salesAdded} ${r.salesAdded === 1 ? 'venta' : 'ventas'}`, `${r.movementsAdded} ${r.movementsAdded === 1 ? 'movimiento' : 'movimientos'} de stock`];
  if (r.productsAdded) parts.push(`${r.productsAdded} productos nuevos`);
  if (r.customersAdded) parts.push(`${r.customersAdded} clientes`);
  let text = `Se unieron ${parts.join(', ')}.`;
  if (r.salesAdded) text += ' Las ventas unidas tienen número nuevo y guardan el original.';
  if (r.productsMatchedByCode) text += ` ${r.productsMatchedByCode} producto(s) se reconocieron por su código.`;
  if (r.openShiftSkipped) text += ' Había un turno abierto en esos datos: no se trajo porque aquí ya hay uno abierto.';
  return text;
}
