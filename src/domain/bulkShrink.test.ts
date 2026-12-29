import { describe, expect, it } from 'vitest';
import { bulkShrinkReport } from './bulkShrink';
import type { Product, Sale, StockMovement } from './types';

const day = (iso: string) => iso.slice(0, 10);
const apio: Product = {
  id: 'a', barcode: 'A', name: 'Apio', priceCents: 600, costCents: 400, unit: 'kg', stock: 10, minStock: 0, active: true,
  bulk: { byWeight: true, byAmount: true, stockControl: 'approx', portions: [{ id: 'p1', name: 'Atado chico', priceCents: 50, grams: 150, pieces: 3 }] },
};
const sal: Product = { id: 's', barcode: 'S', name: 'Sal', priceCents: 300, costCents: 100, unit: 'und', stock: 5, minStock: 0, active: true };

function sale(id: string, lines: Sale['lines'], extra: Partial<Sale> = {}): Sale {
  const total = lines.reduce((t, l) => t + l.lineTotalCents, 0);
  return { id, number: 1, createdAt: '2026-12-10T15:00:00.000Z', cashier: 'x', customer: null, lines, subtotalCents: total, taxCents: 0, totalCents: total, payments: [], status: 'completed', ...extra };
}
const line = (qty: number, total: number, cost = 400): Sale['lines'][number] => ({ productId: 'a', barcode: 'A', name: 'Apio', unitPriceCents: 600, quantity: qty, lineTotalCents: total, unitCostCents: cost });
let n = 0;
const mov = (over: Partial<StockMovement>): StockMovement => ({ id: `m${++n}`, productId: 'a', type: 'adjustment', quantity: 0, stockAfter: 0, user: 'x', createdAt: '2026-12-11T15:00:00.000Z', ...over });

describe('bulkShrinkReport', () => {
  it('suma lo vendido, lo comprado y la merma real (conteo + mermas con motivo)', () => {
    const r = bulkShrinkReport(
      [apio, sal],
      [sale('1', [line(4, 2400)]), sale('2', [line(1, 500)])],
      [
        mov({ type: 'purchase', quantity: 10, receipt: { id: 'r1' } }),
        mov({ quantity: -0.5, note: 'Conteo de Verduras: cierre' }),
        mov({ quantity: -0.5, waste: { reason: 'vencido', unitCostCents: 400 }, note: 'Merma: vencido' }),
      ],
      '2026-12-01', '2026-12-31', day,
    );
    expect(r.rows).toHaveLength(1);
    const x = r.rows[0];
    expect(x.boughtKg).toBe(10);
    expect(x.soldKg).toBe(5);
    expect(x.revenueCents).toBe(2900);
    expect(x.wasteKg).toBe(0.5);
    expect(x.countDiffKg).toBe(-0.5);
    expect(x.shrinkKg).toBe(1);
    expect(x.shrinkPct).toBe(16.7);
    expect(x.costOutCents).toBe(2400); // 6 kg que salieron × S/ 4.00
    expect(x.grossCents).toBe(500);
    expect(x.marginPerKgCents).toBe(100); // 580 cobrado por kg − 480 de costo por kg vendido
    expect(x.marginPctList).toBe(33.3);
    expect(x.alerts).toContain('merma-alta');
    expect(x.alerts).not.toContain('no-alcanza');
  });

  it('avisa cuando lo cobrado no alcanza al costo de lo que salió (porciones que dan de más)', () => {
    const r = bulkShrinkReport([apio], [sale('1', [line(3, 900)])], [mov({ quantity: -1, note: 'Conteo' })], '2026-12-01', '2026-12-31', day);
    const x = r.rows[0];
    expect(x.costOutCents).toBe(1600);
    expect(x.grossCents).toBe(-700);
    expect(x.alerts).toContain('no-alcanza');
    expect(r.alerts).toBe(1);
  });

  it('avisa de la porción que sale bajo el costo por kg', () => {
    const r = bulkShrinkReport([apio], [sale('1', [line(1, 600)])], [], '2026-12-01', '2026-12-31', day);
    // 50 c por 150 g = 333 c/kg < 400 c/kg
    expect(r.rows[0].badPortions).toEqual(['Atado chico']);
    expect(r.rows[0].alerts).toContain('porcion-bajo-costo');
    expect(r.rows[0].shrinkKg).toBe(0);
    expect(r.rows[0].alerts).not.toContain('no-alcanza');
  });

  it('un conteo que encuentra más stock resta de la merma; ignora anuladas, devoluciones, otros días y productos en unidades', () => {
    const volved = sale('3', [line(2, 1200)], { returns: [{ id: 'r', at: '2026-12-10T16:00:00.000Z', user: 'x', reason: 'x', refundCents: 600, refundMethod: 'efectivo', lines: [{ productId: 'a', name: 'Apio', quantity: 1, amountCents: 600 }] }] });
    const r = bulkShrinkReport(
      [apio, sal],
      [sale('1', [line(9, 5400)], { status: 'voided' }), sale('2', [line(1, 600)], { createdAt: '2026-11-01T15:00:00.000Z' }), volved],
      [mov({ quantity: 0.4, note: 'Conteo' }), mov({ productId: 's', quantity: -1, note: 'Conteo' }), mov({ type: 'adjustment', quantity: -3, note: 'Anulación de Factura F001-7 · error' })],
      '2026-12-01', '2026-12-31', day,
    );
    const x = r.rows[0];
    expect(r.rows).toHaveLength(1);
    expect(x.soldKg).toBe(1);
    expect(x.revenueCents).toBe(600);
    expect(x.countDiffKg).toBe(0.4);
    expect(x.shrinkKg).toBe(-0.4);
    expect(x.shrinkPct).toBe(0);
    expect(x.boughtKg).toBe(-3);
  });

  it('sin costo conocido no calcula margen ni avisos de costo', () => {
    const sinCosto = { ...apio, costCents: undefined, bulk: undefined };
    const l = { ...line(2, 1200), unitCostCents: undefined };
    const r = bulkShrinkReport([sinCosto], [sale('1', [l])], [], '2026-12-01', '2026-12-31', day);
    expect(r.rows[0].costOutCents).toBeNull();
    expect(r.rows[0].marginPerKgCents).toBeNull();
    expect(r.rows[0].alerts).toEqual([]);
    expect(r.withoutCost).toBe(1);
  });
});
