import { describe, expect, it } from 'vitest';
import { comboAvailable, parseComboText } from '../domain/combos';
import { LocalRepository, MemoryStore } from './localRepository';

const make = (allowNegativeStock = false) => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)), allowNegativeStock });
};
const base = { unit: 'und' as const, active: true, minStock: 0 };

async function setup(r: LocalRepository) {
  const soda = await r.saveProduct({ ...base, stock: 5, barcode: '7750000000001', name: 'Gaseosa', priceCents: 300, costCents: 180 }, 'Admin');
  const cookie = await r.saveProduct({ ...base, stock: 3, barcode: '7750000000002', name: 'Galleta', priceCents: 150, costCents: 90 }, 'Admin');
  const combo = await r.saveProduct({ ...base, barcode: '7750000000099', name: 'Combo lonchera', priceCents: 400, combo: [{ productId: soda.id, quantity: 1 }, { productId: cookie.id, quantity: 2 }] }, 'Admin');
  return { soda, cookie, combo };
}
const stockOf = async (r: LocalRepository, id: string) => (await r.listProducts()).find((p) => p.id === id)!.stock;

describe('combos (bloque 68)', () => {
  it('se arma con productos simples y su stock es lo que alcanza con las partes', async () => {
    const r = make();
    const { soda, cookie, combo } = await setup(r);
    expect(await stockOf(r, combo.id)).toBe(1); // 3 galletas / 2 = 1
    await expect(r.saveProduct({ ...base, barcode: '7750000000098', name: 'Doble', priceCents: 900, combo: [{ productId: combo.id, quantity: 1 }] }, 'Admin')).rejects.toThrow(/ya es un combo/);
    await expect(r.saveProduct({ ...base, barcode: '7750000000097', name: 'Con stock', priceCents: 900, stock: 2, combo: [{ productId: soda.id, quantity: 1 }] }, 'Admin')).rejects.toThrow(/stock propio/);
    await expect(r.saveProduct({ ...soda, combo: [{ productId: cookie.id, quantity: 1 }] }, 'Admin')).rejects.toThrow(/parte del combo/);
    await expect(r.addStockMovement({ productId: combo.id, type: 'purchase', quantity: 1, user: 'Admin' })).rejects.toThrow(/es un combo/);
    const parsed = parseComboText('7750000000001 x 1, 7750000000002x2', await r.listProducts());
    expect(parsed).toEqual({ items: [{ productId: soda.id, quantity: 1 }, { productId: cookie.id, quantity: 2 }] });
    expect(parseComboText('999 x 1', await r.listProducts())).toHaveProperty('error');
    expect(comboAvailable([{ productId: soda.id, quantity: 1 }], [])).toBe(0);
  });

  it('al vender descuenta las partes, guarda su costo y avisa si no alcanzan', async () => {
    const r = make();
    const { soda, cookie, combo } = await setup(r);
    const sale = await r.registerSale({ cashier: 'Caja', customer: null, lines: [{ productId: combo.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: 400 }] });
    expect(sale.lines[0]).toMatchObject({ unitCostCents: 360, combo: [{ productId: soda.id, quantity: 1 }, { productId: cookie.id, quantity: 2 }] });
    expect(await stockOf(r, soda.id)).toBe(4);
    expect(await stockOf(r, cookie.id)).toBe(1);
    // Combo + una galleta suelta: necesitarían 3 galletas y queda 1.
    await expect(
      r.registerSale({ cashier: 'Caja', customer: null, lines: [{ productId: cookie.id, quantity: 1 }, { productId: soda.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: 450 }] }),
    ).resolves.toBeTruthy();
    await expect(r.registerSale({ cashier: 'Caja', customer: null, lines: [{ productId: combo.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: 400 }] })).rejects.toThrow(/Galleta.*combo "Combo lonchera"/);
    const moves = (await r.listMovements(undefined, 100)).filter((m) => m.saleId === sale.id);
    expect(moves.map((m) => [m.productId, m.quantity, m.note])).toEqual(expect.arrayContaining([[soda.id, -1, 'Venta #1 · combo Combo lonchera'], [cookie.id, -2, 'Venta #1 · combo Combo lonchera']]));
  });

  it('la devolución y la anulación devuelven las partes con lo que se vendió, aunque el combo cambie', async () => {
    const r = make();
    const { soda, cookie, combo } = await setup(r);
    await r.addStockMovement({ productId: cookie.id, type: 'purchase', quantity: 7, user: 'Admin' }); // 10 galletas
    const sale = await r.registerSale({ cashier: 'Caja', customer: null, lines: [{ productId: combo.id, quantity: 3 }], payments: [{ method: 'efectivo', amountCents: 1200 }] });
    expect([await stockOf(r, soda.id), await stockOf(r, cookie.id)]).toEqual([2, 4]);
    await r.saveProduct({ ...combo, combo: [{ productId: soda.id, quantity: 2 }] }, 'Admin');
    await r.returnItems({ saleId: sale.id, lines: [{ productId: combo.id, quantity: 1 }], reason: 'no lo quiso', refundMethod: 'efectivo', user: 'Admin' });
    expect([await stockOf(r, soda.id), await stockOf(r, cookie.id)]).toEqual([3, 6]);
    await r.voidSale(sale.id, 'error de cobro', 'Admin');
    expect([await stockOf(r, soda.id), await stockOf(r, cookie.id)]).toEqual([5, 10]);
  });
});
