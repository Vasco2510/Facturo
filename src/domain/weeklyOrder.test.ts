import { describe, expect, it } from 'vitest';
import type { Supplier } from './suppliers';
import type { Product, Sale } from './types';
import { addDays } from './velocity';
import { orderQuantity, weeklyOrder, weeklyOrderCsv, weeklyOrderText, withEdits } from './weeklyOrder';

const base = { unit: 'und' as const, stock: 0, minStock: 0 };
const days = { lead: 0, cover: 7, safety: 2 };

describe('cantidad a pedir: cada regla', () => {
  it('meta = venta de entrega + semana + seguridad, menos el stock; nunca bajo el mínimo', () => {
    expect(orderQuantity({ ...base, stock: 5 }, 2, days)).toEqual({ quantity: 13, needed: 13, rules: [] }); // 2 × 9 − 5
    expect(orderQuantity({ ...base, stock: 5 }, 2, { ...days, lead: 3 })).toMatchObject({ quantity: 19 }); // 2 × 12 − 5
    expect(orderQuantity({ ...base, stock: 1, minStock: 10 }, 0.5, days)).toMatchObject({ quantity: 9, rules: ['minimo'] });
    expect(orderQuantity({ ...base, stock: 30 }, 2, days)).toMatchObject({ quantity: 0, needed: 0 });
    expect(orderQuantity({ ...base, unit: 'kg', stock: 0.5 }, 0.35, days)).toMatchObject({ quantity: 2.65 });
  });

  it('cajas: sube a cajas completas', () => {
    expect(orderQuantity({ ...base, caseUnits: 12 }, 2, days)).toEqual({ quantity: 24, needed: 18, cases: 2, rules: ['cajas'] });
    expect(orderQuantity({ ...base, caseUnits: 6 }, 2, days)).toEqual({ quantity: 18, needed: 18, cases: 3, rules: [] });
  });

  it('vida útil: no pide más de lo que se vende antes de vencer (contando lo que hay)', () => {
    // Pan: se venden 4 al día, dura 3 días, hay 2 → caben 4 × 3 − 2 = 10, aunque la semana pida 34.
    expect(orderQuantity({ ...base, stock: 2, perishable: true, shelfLifeDays: 3 }, 4, days)).toEqual({ quantity: 10, needed: 34, rules: ['vida-util'] });
    // Con cajas de 6, subir a 12 pasaría el tope: baja a 6.
    expect(orderQuantity({ ...base, stock: 2, perishable: true, shelfLifeDays: 3, caseUnits: 6 }, 4, days)).toEqual({ quantity: 6, needed: 34, cases: 1, rules: ['vida-util', 'cajas'] });
    // Lo que no es perecible no tiene ese tope.
    expect(orderQuantity({ ...base, stock: 2, shelfLifeDays: 3 }, 4, days)).toMatchObject({ quantity: 34 });
  });

  it('tope por stock máximo', () => {
    expect(orderQuantity({ ...base, stock: 10, maxStock: 20 }, 3, days)).toEqual({ quantity: 10, needed: 17, rules: ['tope'] });
    expect(orderQuantity({ ...base, stock: 25, maxStock: 20, minStock: 30 }, 0, days)).toMatchObject({ quantity: 0 });
  });
});

const prod = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: 'b' + id, name: id, priceCents: 300, costCents: 200, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
let n = 0;
const TODAY = '2026-12-28';
const day = (iso: string) => iso.slice(0, 10);
function daily(units: Record<string, number>): Sale[] {
  const out: Sale[] = [];
  for (let i = 28; i >= 1; i--) {
    const d = addDays(TODAY, -i);
    out.push({
      id: 's' + ++n, number: n, createdAt: `${d}T15:00:00Z`, cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [],
      lines: Object.entries(units).map(([productId, quantity]) => ({ productId, barcode: productId, name: productId, unitPriceCents: 300, quantity, lineTotalCents: 300 * quantity })),
    });
  }
  return out;
}
const suppliers: Supplier[] = [{ id: 'gloria', name: 'Gloria', leadDays: 2 }, { id: 'alicorp', name: 'Alicorp' }];

describe('pedido de la semana', () => {
  const products = [
    prod('leche', { supplierId: 'gloria', caseUnits: 24 }), // 4/día → 4 × 11 = 44 → 2 cajas = 48
    prod('fideos', { supplierId: 'alicorp', costCents: 100 }), // 2/día → 18
    prod('atun', { costCents: 500 }), // sin proveedor, 1/día → 9
    prod('pack', { combo: [{ productId: 'leche', quantity: 2 }] }),
  ];
  const sales = daily({ leche: 4, fideos: 2, atun: 1 });

  it('agrupa por proveedor con los días de entrega, cajas y costos', () => {
    const plan = weeklyOrder({ products, suppliers, movements: [], sales, today: TODAY, dayOf: day });
    expect(plan.orders.map((o) => [o.supplier?.name ?? '-', o.leadDays, o.lines.map((l) => [l.name, l.quantity, l.cases ?? null]), o.costCents])).toEqual([
      ['Alicorp', 0, [['fideos', 18, null]], 1800],
      ['Gloria', 2, [['leche', 48, 2]], 9600],
      ['-', 0, [['atun', 9, null]], 4500],
    ]);
    expect(plan.costCents).toBe(15900);
    expect(weeklyOrderText(plan.orders[1], 'Bodega Rosa')).toBe('Pedido de Bodega Rosa para Gloria:\n- 2 cajas (48 und.) × leche (código bleche)');
    expect(weeklyOrderCsv(plan)).toContain('Gloria;bleche;leche;und;0;4;48;2;96.00;A;en cajas completas');
  });

  it('presupuesto: primero lo que más vende; recorta a las cajas que alcancen y deja fuera el resto', () => {
    // S/ 60. Leche (clase A, la que más vende) pide S/ 96: entra recortada a 1 caja (S/ 48), quedan S/ 12.
    // Fideos piden S/ 18: se recortan a 12 unidades (S/ 12). El atún (S/ 5 c/u) ya no entra.
    const plan = weeklyOrder({ products, suppliers, movements: [], sales, today: TODAY, dayOf: day }, { budgetCents: 6000 });
    const lines = plan.orders.flatMap((o) => o.lines.map((l) => [l.name, l.quantity, l.rules.includes('presupuesto')]));
    expect(lines).toEqual([['fideos', 12, true], ['leche', 24, true]]);
    expect(plan.costCents).toBeLessThanOrEqual(6000);
    expect(plan.outOfBudget.map((l) => l.name)).toEqual(['atun']);
  });

  it('se edita a mano: cambia la cantidad, recalcula y 0 quita la línea', () => {
    const plan = weeklyOrder({ products, suppliers, movements: [], sales, today: TODAY, dayOf: day });
    const edited = withEdits(plan, new Map([['fideos', 30], ['atun', 0]]));
    expect(edited.orders.map((o) => [o.supplier?.name ?? '-', o.lines.map((l) => [l.name, l.quantity, l.rules])])).toEqual([
      ['Alicorp', [['fideos', 30, ['editado']]]],
      ['Gloria', [['leche', 48, ['cajas']]]],
    ]);
    expect(edited.costCents).toBe(3000 + 9600);
  });
});
