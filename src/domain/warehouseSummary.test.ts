import { describe, expect, it } from 'vitest';
import type { Product, Sale, StockMovement } from './types';
import { addDays } from './velocity';
import { warehouseSummary } from './warehouseSummary';

const TODAY = '2026-12-28';
const prod = (id: string, name: string, extra: Partial<Product>): Product => ({ id, barcode: id, name, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
const products = [
  prod('leche', 'Leche', { priceCents: 400, costCents: 300, stock: 10, supplierId: 'gloria' }), // 2 por día
  prod('arroz', 'Arroz', { priceCents: 500, costCents: 400, stock: 100 }), // 1 por día: stock para 100 días
  prod('yogurt', 'Yogurt', { priceCents: 300, costCents: 200, stock: 6 }), // vencido, no se vende
  prod('fideos', 'Fideos', { priceCents: 200, stock: 0 }), // sin costo, ya no hay
];
let n = 0;
const sales: Sale[] = [];
for (let i = 14; i >= 1; i--) {
  const d = addDays(TODAY, -i);
  const lines = ([['leche', 400, 2], ['arroz', 500, 1], ['fideos', 200, 1]] as const).map(([productId, unit, quantity]) => ({ productId, barcode: productId, name: productId, unitPriceCents: unit, quantity, lineTotalCents: unit * quantity }));
  sales.push({ id: 's' + ++n, number: n, createdAt: `${d}T15:00:00Z`, cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], lines });
}
const movements: StockMovement[] = [
  { id: 'm1', productId: 'yogurt', type: 'purchase', quantity: 6, stockAfter: 6, user: 'A', createdAt: `${addDays(TODAY, -10)}T10:00:00Z`, expiresOn: addDays(TODAY, -2) },
];

describe('resumen del Almacén', () => {
  it('junta stock, lo que se acaba, vencimientos, sobrestock, pedido y lo más vendido', () => {
    const s = warehouseSummary({ products, sales, movements, suppliers: [{ id: 'gloria', name: 'Gloria' }], promotions: [], today: TODAY, dayOf: (iso) => iso.slice(0, 10) });
    expect(s.stock).toEqual({ atCostCents: 3000 + 40000 + 1200, atPriceCents: 4000 + 50000 + 1800, withoutCost: 0, negative: 0 });
    // Fideos ya no hay (0 días); la leche (10 a 2 por día) se acaba en 5.
    expect(s.runningOut).toEqual({ count: 2, names: ['Fideos', 'Leche'] });
    expect(s.expiry).toEqual({ expired: 1, soon: 0, atRiskCents: 1200 });
    // Arroz para 100 días (S/ 400) y el yogurt que no se vende (S/ 12).
    expect(s.overstock).toEqual({ count: 2, valueCents: 41200 });
    // Leche: 2 × (7 + 2) − 10 = 8 × S/ 3 = S/ 24 (Gloria); fideos 9 sin costo (sin proveedor).
    expect(s.order).toEqual({ costCents: 2400, suppliers: 2, lines: 2 });
    expect(s.top.map((t) => [t.name, t.quantity, t.netCents])).toEqual([['Leche', 28, 11200], ['Arroz', 14, 7000], ['Fideos', 14, 2800]]);
    expect(s.confidence).toBe('media');
  });

  it('una tienda nueva: todo en cero, sin errores', () => {
    const s = warehouseSummary({ products: [], sales: [], movements: [], suppliers: [], promotions: [], today: TODAY });
    expect(s).toEqual({
      stock: { atCostCents: 0, atPriceCents: 0, withoutCost: 0, negative: 0 },
      runningOut: { count: 0, names: [] }, expiry: { expired: 0, soon: 0, atRiskCents: 0 }, overstock: { count: 0, valueCents: 0 },
      order: { costCents: 0, suppliers: 0, lines: 0 }, top: [], confidence: 'poco-historial',
    });
  });
});
