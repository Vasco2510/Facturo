import { splitIGV } from './money';
import { roundQty } from './scale';
import type { DiscountInput } from './discount';
import type { CartLine, Cents, Product } from './types';

export type CartAction =
  | { type: 'scan'; product: Product; quantity?: number }
  | { type: 'setQty'; productId: string; quantity: number }
  | { type: 'remove'; productId: string }
  | { type: 'clear' }
  | { type: 'replace'; lines: CartLine[] }
  | { type: 'setDiscount'; productId: string; discount?: DiscountInput };

export function cartReducer(lines: CartLine[], action: CartAction): CartLine[] {
  switch (action.type) {
    case 'scan': {
      const qty = action.quantity ?? 1;
      const i = lines.findIndex((l) => l.productId === action.product.id);
      if (i >= 0) {
        // Si ya está en el carrito, sube la cantidad y lo lleva arriba (último escaneado primero).
        const updated = { ...lines[i], quantity: roundQty(lines[i].quantity + qty), stock: action.product.stock };
        return [updated, ...lines.slice(0, i), ...lines.slice(i + 1)];
      }
      const p = action.product;
      return [
        { productId: p.id, barcode: p.barcode, name: p.name, unitPriceCents: p.priceCents, quantity: qty, stock: p.stock, ...(p.unit === 'kg' ? { unit: 'kg' as const } : {}), ...(p.wholesale?.length ? { wholesale: p.wholesale } : {}) },
        ...lines,
      ];
    }
    case 'setQty':
      if (action.quantity <= 0) return lines.filter((l) => l.productId !== action.productId);
      return lines.map((l) => (l.productId === action.productId ? { ...l, quantity: action.quantity } : l));
    case 'remove':
      return lines.filter((l) => l.productId !== action.productId);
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

export function lineTotal(line: { unitPriceCents: Cents; quantity: number }): Cents {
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
