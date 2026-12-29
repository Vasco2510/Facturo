import { abcAnalysis, type AbcClass } from './abc';
import { amount, BOM, csvRow } from './csv';
import { productCost } from './margin';
import { productLabel } from './productProfile';
import { projectSales, type Projections } from './projection';
import { salesReport } from './reports';
import { NO_SUPPLIER_ORDER, supplierOfProducts, type OrderLine, type SuggestedOrder, type Supplier } from './suppliers';
import type { Cents, Product, Sale, StockMovement } from './types';
import { addDays } from './velocity';

/**
 * Pedido de la semana equilibrado (bloque 164, Almacén › Pedido de la semana). Une el «pedido por mínimo» y el «pedido
 * por ventas» de antes. Por producto activo (los combos no se piden):
 *   meta = venta proyectada (bloque 163) para los días de entrega del proveedor + los días a cubrir
 *        + stock de seguridad (venta de `safetyDays` días), y nunca menos que el stock mínimo
 *   pedir = meta − stock actual
 * y luego, en este orden:
 *   1. tope por vida útil (perecibles con días de vida): no más de lo que se vende antes de vencer, contando lo que hay;
 *   2. tope por stock máximo: stock + pedido ≤ máximo;
 *   3. cajas del proveedor (`caseUnits`): se sube a cajas completas, salvo que pase un tope: entonces se baja;
 *   4. presupuesto (opcional): primero lo que más vende (clase ABC, luego venta proyectada en soles); lo que no entra
 *      se recorta a las cajas que alcancen o queda «fuera por presupuesto». Lo que no tiene costo no gasta presupuesto.
 * Cada línea dice qué reglas la cambiaron. Agrupado por proveedor; editable (`withEdits`) y copiable para WhatsApp.
 */

export const DEFAULT_ORDER_COVER_DAYS = 7;
export const DEFAULT_SAFETY_DAYS = 2;
/** Ventana para la clase ABC del presupuesto. */
export const ORDER_ABC_DAYS = 28;

export type OrderRule = 'minimo' | 'vida-util' | 'tope' | 'cajas' | 'presupuesto' | 'editado';

export const RULE_LABEL: Record<OrderRule, string> = {
  minimo: 'llega al mínimo',
  'vida-util': 'tope por vida útil',
  tope: 'tope por stock máximo',
  cajas: 'en cajas completas',
  presupuesto: 'recortado por presupuesto',
  editado: 'cambiado a mano',
};

export interface WeeklyLine extends OrderLine {
  /** Venta esperada por día (bloque 163). */
  perDay: number;
  /** Unidades por caja del proveedor, si se pide por cajas. */
  caseUnits?: number;
  /** Cajas a pedir (solo con `caseUnits`). */
  cases?: number;
  /** Lo que se pediría sin reglas (meta − stock), para mostrar de dónde sale. */
  needed: number;
  unitCostCents?: Cents;
  /** Costo de la línea; undefined sin costo. */
  costCents?: Cents;
  cls: AbcClass;
  rules: OrderRule[];
}

export interface WeeklyOrder extends SuggestedOrder {
  lines: WeeklyLine[];
  leadDays: number;
  costCents: Cents;
  /** Líneas sin costo (su monto no se conoce). */
  withoutCost: number;
}

export interface WeeklyOptions {
  coverDays?: number;
  safetyDays?: number;
  /** Presupuesto total del pedido; sin valor = sin tope. */
  budgetCents?: Cents;
}

export interface WeeklyPlan {
  orders: WeeklyOrder[];
  /** Lo que haría falta pero no entró en el presupuesto. */
  outOfBudget: WeeklyLine[];
  costCents: Cents;
  budgetCents?: Cents;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const ceil3 = (n: number) => Math.ceil(round3(n * 1000)) / 1000;
const floor3 = (n: number) => Math.floor(round3(n * 1000)) / 1000;
const CLS_RANK: Record<AbcClass, number> = { A: 0, B: 1, C: 2 };

/** Cantidad de un producto según las reglas 1–3 (sin presupuesto). Exportada para probar cada regla. */
export function orderQuantity(
  p: Pick<Product, 'unit' | 'stock' | 'minStock' | 'perishable' | 'shelfLifeDays' | 'maxStock' | 'caseUnits'>,
  perDay: number,
  days: { lead: number; cover: number; safety: number },
): { quantity: number; needed: number; cases?: number; rules: OrderRule[] } {
  const rules: OrderRule[] = [];
  const stock = Math.max(0, p.stock);
  const demand = perDay * (days.lead + days.cover + days.safety);
  let target = demand;
  if (p.minStock > target) {
    target = p.minStock;
    rules.push('minimo');
  }
  const kg = p.unit === 'kg';
  const up = (n: number) => (kg ? ceil3(n) : Math.ceil(round3(n)));
  const down = (n: number) => (kg ? floor3(n) : Math.floor(round3(n)));
  const needed = Math.max(0, up(target - stock));
  let quantity = needed;
  let cap = Infinity;
  if (p.perishable && p.shelfLifeDays && perDay > 0) {
    // Lo que se vende antes de que venza lo que llega (desde que llega), menos lo que ya hay.
    const sellable = down(perDay * p.shelfLifeDays - Math.max(0, stock - perDay * days.lead));
    cap = Math.min(cap, Math.max(0, sellable));
    if (quantity > cap) rules.push('vida-util');
  }
  if (p.maxStock != null && p.maxStock > 0) {
    const room = Math.max(0, down(p.maxStock - stock));
    if (quantity > room && room < cap) rules.push('tope');
    cap = Math.min(cap, room);
  }
  quantity = Math.min(quantity, cap);
  const caseUnits = !kg && p.caseUnits && p.caseUnits > 1 ? p.caseUnits : undefined;
  if (caseUnits && quantity > 0) {
    let cases = Math.ceil(quantity / caseUnits);
    if (cases * caseUnits > cap) cases = Math.floor(cap / caseUnits);
    if (cases * caseUnits !== quantity) rules.push('cajas');
    return { quantity: cases * caseUnits, needed, cases, rules };
  }
  return { quantity, needed, rules };
}

export function weeklyOrder(
  input: { products: Product[]; suppliers: Supplier[]; movements: StockMovement[]; sales: Sale[]; today: string; dayOf?: (iso: string) => string; projections?: Projections },
  opts: WeeklyOptions = {},
): WeeklyPlan {
  const cover = opts.coverDays ?? DEFAULT_ORDER_COVER_DAYS;
  const safety = opts.safetyDays ?? DEFAULT_SAFETY_DAYS;
  const proj = input.projections ?? projectSales({ sales: input.sales, products: input.products, today: input.today, dayOf: input.dayOf });
  const abc = new Map(
    abcAnalysis(salesReport(input.sales, input.products, addDays(input.today, -ORDER_ABC_DAYS), addDays(input.today, -1), input.dayOf).byProduct).rows.map((r) => [r.productId, r.cls]),
  );
  const of = supplierOfProducts(input.products, input.suppliers, input.movements);
  const suppliers = new Map(input.suppliers.map((s) => [s.id, s]));

  const lines: { line: WeeklyLine; supplierId: string; value: number }[] = [];
  for (const p of input.products) {
    if (!p.active || p.combo?.length) continue;
    const sid = of.get(p.id) ?? '';
    const lead = suppliers.get(sid)?.leadDays ?? 0;
    const perDay = proj.byProduct.get(p.id)?.perDay ?? 0;
    const q = orderQuantity(p, perDay, { lead, cover, safety });
    if (q.quantity <= 0 && q.needed <= 0) continue;
    const unitCost = productCost(p, input.products);
    const line: WeeklyLine = {
      productId: p.id, barcode: p.barcode, name: productLabel(p), unit: p.unit, stock: p.stock, minStock: p.minStock,
      quantity: q.quantity, needed: q.needed, perDay, cls: abc.get(p.id) ?? 'C', rules: q.rules,
      ...(q.cases != null ? { cases: q.cases, caseUnits: p.caseUnits } : {}),
      ...(unitCost != null ? { unitCostCents: unitCost, costCents: Math.round(unitCost * q.quantity) } : {}),
    };
    if (line.quantity <= 0) continue; // todo lo frenó un tope: no hay nada que pedir
    lines.push({ line, supplierId: sid, value: perDay * p.priceCents });
  }

  const outOfBudget: WeeklyLine[] = [];
  if (opts.budgetCents != null) {
    let left = opts.budgetCents;
    lines.sort((a, b) => CLS_RANK[a.line.cls] - CLS_RANK[b.line.cls] || b.value - a.value || a.line.name.localeCompare(b.line.name, 'es'));
    for (const x of lines) {
      const l = x.line;
      if (l.unitCostCents == null || l.unitCostCents <= 0 || (l.costCents ?? 0) <= left) {
        left -= l.costCents ?? 0;
        continue;
      }
      // No entra entera: las cajas (o unidades) que alcancen.
      const step = l.caseUnits ?? (l.unit === 'kg' ? 0.001 : 1);
      const fits = Math.floor(round3(left / (l.unitCostCents * step))) * step;
      const qty = l.unit === 'kg' ? floor3(fits) : Math.floor(fits);
      if (qty <= 0) {
        outOfBudget.push({ ...l, rules: [...l.rules, 'presupuesto'] });
        l.quantity = 0;
        continue;
      }
      l.quantity = qty;
      if (l.caseUnits) l.cases = Math.round(qty / l.caseUnits);
      l.costCents = Math.round(l.unitCostCents * qty);
      l.rules = [...l.rules, 'presupuesto'];
      left -= l.costCents;
    }
  }

  const groups = new Map<string, WeeklyOrder>();
  for (const { line, supplierId } of lines) {
    if (line.quantity <= 0) continue;
    const s = suppliers.get(supplierId) ?? null;
    const g = groups.get(supplierId) ?? { supplier: s, lines: [], leadDays: s?.leadDays ?? 0, costCents: 0, withoutCost: 0 };
    g.lines.push(line);
    groups.set(supplierId, g);
  }
  const orders = [...groups.values()].map(totals).sort((a, b) => {
    if (!a.supplier !== !b.supplier) return a.supplier ? -1 : 1;
    return (a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? '', 'es');
  });
  for (const o of orders) o.lines.sort((a, b) => CLS_RANK[a.cls] - CLS_RANK[b.cls] || b.perDay - a.perDay || a.name.localeCompare(b.name, 'es'));
  return { orders, outOfBudget, costCents: orders.reduce((s, o) => s + o.costCents, 0), ...(opts.budgetCents != null ? { budgetCents: opts.budgetCents } : {}) };
}

function totals(o: WeeklyOrder): WeeklyOrder {
  return {
    ...o,
    costCents: o.lines.reduce((s, l) => s + (l.costCents ?? 0), 0),
    withoutCost: o.lines.filter((l) => l.costCents == null).length,
  };
}

/** Aplica cantidades cambiadas a mano (por id de producto; 0 = quitar la línea) y recalcula costos y totales. */
export function withEdits(plan: WeeklyPlan, edits: ReadonlyMap<string, number>): WeeklyPlan {
  const orders = plan.orders
    .map((o) =>
      totals({
        ...o,
        lines: o.lines
          .map((l) => {
            const q = edits.get(l.productId);
            if (q == null || q === l.quantity) return l;
            const quantity = l.unit === 'kg' ? round3(Math.max(0, q)) : Math.max(0, Math.round(q));
            return {
              ...l, quantity,
              ...(l.caseUnits ? { cases: Math.round((quantity / l.caseUnits) * 100) / 100 } : {}),
              ...(l.unitCostCents != null ? { costCents: Math.round(l.unitCostCents * quantity) } : {}),
              rules: l.rules.includes('editado') ? l.rules : [...l.rules, 'editado' as const],
            };
          })
          .filter((l) => l.quantity > 0),
      }),
    )
    .filter((o) => o.lines.length > 0);
  return { ...plan, orders, costCents: orders.reduce((s, o) => s + o.costCents, 0) };
}

/** «2 cajas (24 und.)», «8 und.» o «1.5 kg» (también lo usa el asistente, bloque 169). */
export const orderQtyText = (l: Pick<WeeklyLine, 'unit' | 'quantity' | 'caseUnits' | 'cases'>) => {
  if (l.unit === 'kg') return `${l.quantity} kg`;
  if (l.caseUnits && l.cases != null && Number.isInteger(l.cases)) return `${l.cases} ${l.cases === 1 ? 'caja' : 'cajas'} (${l.quantity} und.)`;
  return `${l.quantity} und.`;
};

/** El pedido de un proveedor como texto para WhatsApp. No se envía solo. */
export function weeklyOrderText(order: WeeklyOrder, businessName: string): string {
  const who = order.supplier ? ` para ${order.supplier.name}` : '';
  return [`Pedido de ${businessName.trim() || 'la tienda'}${who}:`, ...order.lines.map((l) => `- ${orderQtyText(l)} × ${l.name} (código ${l.barcode})`)].join('\n');
}

export const WEEKLY_HEADER = ['proveedor', 'codigo', 'producto', 'unidad', 'stock', 'venta_dia', 'pedir', 'cajas', 'costo', 'abc', 'reglas'];

export function weeklyOrderCsv(plan: WeeklyPlan): string {
  const rows = [csvRow(WEEKLY_HEADER)];
  for (const o of plan.orders) {
    for (const l of o.lines) {
      rows.push(csvRow([
        o.supplier?.name ?? NO_SUPPLIER_ORDER, l.barcode, l.name, l.unit, l.stock, l.perDay, l.quantity, l.cases ?? '',
        l.costCents == null ? '' : amount(l.costCents), l.cls, l.rules.map((r) => RULE_LABEL[r]).join(' | '),
      ]));
    }
  }
  return BOM + rows.join('\r\n') + '\r\n';
}
