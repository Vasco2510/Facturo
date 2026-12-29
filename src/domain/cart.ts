import { productLabel } from './productProfile';
import { splitIGV } from './money';
import { roundQty } from './scale';
import type { DiscountInput } from './discount';
import { sellFromRef, weightText, type BulkSale } from './bulk';
import type { BulkLine, CartLine, Cents, Product } from './types';

export type CartAction =
  | { type: 'scan'; product: Product; quantity?: number }
  | { type: 'addBulk'; product: Product; sale: BulkSale }
  | { type: 'setQty'; productId: string; quantity: number }
  | { type: 'remove'; productId: string }
  /** Bloque 240: el código repetido no suma; su línea sube arriba (a la vista, con su +1). */
  | { type: 'bringUp'; productId: string }
  | { type: 'clear' }
  | { type: 'replace'; lines: CartLine[] }
  | { type: 'setDiscount'; productId: string; discount?: DiscountInput };

export function cartReducer(lines: CartLine[], action: CartAction): CartLine[] {
  switch (action.type) {
    case 'scan': {
      const qty = action.quantity ?? 1;
      const i = lines.findIndex((l) => l.productId === action.product.id);
      if (i >= 0) {
        const cur = lines[i];
        // Una línea a granel por monto o porción no se mezcla con un peso suelto (bloque 151).
        if (cur.bulk && cur.bulk.form !== 'weight') return lines;
        if (cur.bulk) {
          const q = roundQty(cur.quantity + qty);
          const bulk = weightBulk(cur.name, cur.unitPriceCents, q);
          return [{ ...cur, quantity: q, stock: action.product.stock, bulk }, ...lines.slice(0, i), ...lines.slice(i + 1)];
        }
        // Si ya está en el carrito, sube la cantidad y lo lleva arriba (último escaneado primero).
        const updated = { ...lines[i], quantity: roundQty(lines[i].quantity + qty), stock: action.product.stock };
        return [updated, ...lines.slice(0, i), ...lines.slice(i + 1)];
      }
      const p = action.product;
      return [
        { productId: p.id, barcode: p.barcode, name: productLabel(p), unitPriceCents: p.priceCents, quantity: qty, stock: p.stock, ...(p.unit === 'kg' ? { unit: 'kg' as const } : {}), ...(p.wholesale?.length ? { wholesale: p.wholesale } : {}) },
        ...lines,
      ];
    }
    case 'addBulk': {
      if (bulkConflict(lines, action.product, action.sale)) return lines;
      const i = lines.findIndex((l) => l.productId === action.product.id);
      const prev = i >= 0 ? lines[i] : null;
      let sale = action.sale;
      if (prev) {
        // Se suma a lo que ya hay de este producto y se recalcula con el catálogo (mismo redondeo que al cobrar).
        const merged =
          sale.form === 'weight' ? sellFromRef(action.product, { form: 'weight', quantity: roundQty(prev.quantity + sale.quantity) })
          : sale.form === 'amount' ? sellFromRef(action.product, { form: 'amount', amountCents: (prev.bulk?.amountCents ?? 0) + sale.totalCents })
          : sellFromRef(action.product, { form: 'portion', portionId: sale.portionId, count: (prev.bulk?.count ?? 0) + (sale.count ?? 1) });
        if ('error' in merged) return lines;
        sale = merged;
      }
      const p = action.product;
      const bulk: BulkLine = { form: sale.form, amountCents: sale.totalCents, text: sale.text, ...(sale.portionId ? { portionId: sale.portionId, count: sale.count } : {}) };
      const line: CartLine = { productId: p.id, barcode: p.barcode, name: productLabel(p), unitPriceCents: p.priceCents, quantity: sale.quantity, stock: p.stock, unit: 'kg', ...(prev?.discount ? { discount: prev.discount } : {}), bulk };
      return [line, ...(i >= 0 ? [...lines.slice(0, i), ...lines.slice(i + 1)] : lines)];
    }
    case 'setQty':
      if (action.quantity <= 0) return lines.filter((l) => l.productId !== action.productId);
      return lines.map((l) => {
        if (l.productId !== action.productId) return l;
        // Escribir otro peso en una línea a granel la deja como venta por peso (la forma anterior ya no vale).
        if (l.bulk) return { ...l, quantity: action.quantity, bulk: weightBulk(l.name, l.unitPriceCents, action.quantity) };
        return { ...l, quantity: action.quantity };
      });
    case 'remove':
      return lines.filter((l) => l.productId !== action.productId);
    case 'bringUp': {
      const i = lines.findIndex((l) => l.productId === action.productId);
      return i <= 0 ? lines : [lines[i], ...lines.slice(0, i), ...lines.slice(i + 1)];
    }
    case 'clear':
      return [];
    case 'replace':
      return action.lines;
    case 'setDiscount':
      return lines.map((l) => {
        if (l.productId !== action.productId) return l;
        const { discount: _old, ...rest } = l;
        return action.discount ? { ...rest, discount: action.discount } : rest;
      });
  }
}

/** Línea a granel por peso: el total es el precio por kg × el peso, como siempre. */
function weightBulk(name: string, unitPriceCents: Cents, kg: number): BulkLine {
  const amountCents = Math.round(unitPriceCents * kg);
  return { form: 'weight', amountCents, text: weightText(name, kg, amountCents) };
}

/** Por qué una venta a granel no se puede sumar a lo que ya hay de ese producto en el carrito (null = se puede). */
export function bulkConflict(lines: CartLine[], product: Pick<Product, 'id' | 'name'>, sale: Pick<BulkSale, 'form' | 'portionId'>): string | null {
  const cur = lines.find((l) => l.productId === product.id);
  if (!cur || sale.form === 'weight') return cur?.bulk && cur.bulk.form !== 'weight' ? `${product.name} ya está en el carrito por ${cur.bulk.form === 'amount' ? 'monto' : 'porción'}: quítalo o cóbralo primero` : null;
  if (cur.bulk?.form === sale.form && cur.bulk.portionId === sale.portionId) return null;
  return `${product.name} ya está en el carrito de otra forma: quítalo o cóbralo primero`;
}

export function lineTotal(line: { unitPriceCents: Cents; quantity: number; bulk?: { form: string; amountCents: Cents } }): Cents {
  if (line.bulk && line.bulk.form !== 'weight') return line.bulk.amountCents;
  return Math.round(line.unitPriceCents * line.quantity);
}

export interface CartTotals {
  items: number;
  subtotalCents: Cents;
  taxCents: Cents;
  totalCents: Cents;
}

export function cartTotals(lines: { unitPriceCents: Cents; quantity: number }[]): CartTotals {
  const totalCents = lines.reduce((acc, l) => acc + lineTotal(l), 0);
  const items = lines.reduce((acc, l) => acc + l.quantity, 0);
  return { items, totalCents, ...splitIGV(totalCents) };
}

export function linesOverStock(lines: CartLine[]): CartLine[] {
  return lines.filter((l) => l.quantity > l.stock);
}
