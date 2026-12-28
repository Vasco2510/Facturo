import { describe, expect, it } from 'vitest';
import { productStats, rankProducts, statsToCsv, unsoldFor } from './productStats';
import type { Product, Sale } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name, priceCents: 100, stock: 10, unit: 'und', active: true, minStock: 0, ...extra });
const products = [
  prod('a', 'Arroz', { category: 'Abarrotes', costCents: 400 }),
  prod('b', 'Leche', { category: 'Lácteos', costCents: 250 }),
  prod('c', 'Pan', { stock: 0 }),
  prod('d', 'Fideos', { category: 'Abarrotes', costCents: 200 }), // nunca se vendió
  prod('e', 'Atún', { category: 'Abarrotes', costCents: 500 }), // vendido hace mucho
  prod('x', 'Viejo', { active: false }),
];
const sale = (n: number, at: string, lines: [string, number, number][], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + n, number: n, createdAt: at, cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [],
  lines: lines.map(([productId, unit, qty]) => ({ productId, barcode: productId, name: productId, unitPriceCents: unit, quantity: qty, lineTotalCents: unit * qty })),
  ...extra,
});
const sales: Sale[] = [
  sale(1, '2026-10-01T12:00:00Z', [['e', 700, 1]]),
  sale(2, '2026-12-10T12:00:00Z', [['a', 500, 6], ['b', 350, 2]]),
  sale(3, '2026-12-12T12:00:00Z', [['b', 350, 8], ['c', 50, 20]]),
  sale(4, '2026-12-12T13:00:00Z', [['a', 500, 50]], { status: 'voided' }),
];
const day = (iso: string) => iso.slice(0, 10);
const stats = productStats({ sales, products, from: '2026-12-01', to: '2026-12-15', today: '2026-12-15', dayOf: day });

describe('estadísticas de productos', () => {
  it('incluye los activos sin venta del período, con su clase ABC y su última venta', () => {
    expect(stats.rows.map((r) => [r.name, r.quantity, r.netCents, r.marginCents, r.cls, r.lastSoldOn, r.daysSinceSale])).toEqual([
      ['Leche', 10, 3500, 1000, 'A', '2026-12-12', 3],
      ['Arroz', 6, 3000, 600, 'A', '2026-12-10', 5],
      ['Pan', 20, 1000, null, 'B', '2026-12-12', 3],
      ['Atún', 0, 0, 0, 'C', '2026-10-01', 75],
      ['Fideos', 0, 0, 0, 'C', null, null],
    ]);
    expect(stats.totals).toEqual({ quantity: 36, netCents: 7500, marginCents: 1600, withoutCost: 1, sold: 3, notSold: 2 });
    expect(stats.categories).toEqual(['Abarrotes', 'Lácteos', 'Sin categoría']);
  });

  it('filtra por categoría', () => {
    const abarrotes = productStats({ sales, products, from: '2026-12-01', to: '2026-12-15', today: '2026-12-15', dayOf: day, category: 'Abarrotes' });
    expect(abarrotes.rows.map((r) => r.name)).toEqual(['Arroz', 'Atún', 'Fideos']);
    expect(abarrotes.totals.netCents).toBe(3000);
  });

  it('rankea más y menos vendidos por unidades, monto y ganancia', () => {
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    expect(names(rankProducts(stats.rows, 'unidades', 'mas'))).toEqual(['Pan', 'Leche', 'Arroz']);
    expect(names(rankProducts(stats.rows, 'monto', 'mas', 2))).toEqual(['Leche', 'Arroz']);
    // Por ganancia, el pan (sin costo) no entra.
    expect(names(rankProducts(stats.rows, 'ganancia', 'mas'))).toEqual(['Leche', 'Arroz']);
    // «Menos vendidos» empieza por lo que no vendió nada.
    expect(names(rankProducts(stats.rows, 'unidades', 'menos'))).toEqual(['Atún', 'Fideos', 'Arroz', 'Leche', 'Pan']);
    expect(names(rankProducts(stats.rows, 'ganancia', 'menos', 3))).toEqual(['Atún', 'Fideos', 'Arroz']);
  });

  it('sin venta en N días: solo lo que tiene stock, nunca vendido primero', () => {
    expect(unsoldFor(stats.rows, 30).map((r) => [r.name, r.daysSinceSale])).toEqual([['Fideos', null], ['Atún', 75]]);
    expect(unsoldFor(stats.rows, 5).map((r) => r.name)).toEqual(['Fideos', 'Atún', 'Arroz']); // el pan no tiene stock
  });

  it('exporta CSV con ; y BOM', () => {
    const csv = statsToCsv(stats.rows);
    expect(csv.startsWith('\uFEFFproducto;categoria;clase_abc;unidades;monto_neto;ganancia')).toBe(true);
    expect(csv).toContain('Leche;Lácteos;A;10;35.00;10.00;28.6;10;2026-12-12;3');
    expect(csv).toContain('Fideos;Abarrotes;C;0;0.00;0.00;;10;;');
  });
});
