import { describe, expect, it } from 'vitest';
import { purchasesReport } from '../domain/purchases';
import { wasteReport } from '../domain/waste';
import { LocalRepository, MemoryStore } from './localRepository';

const make = () => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)) });
};
const day = (iso: string) => iso.slice(0, 10);

describe('devolución a proveedor (bloque 66)', () => {
  it('baja el stock con el costo de ese momento y sale en compras y aparte en mermas', async () => {
    const r = make();
    const base = { unit: 'und' as const, active: true, minStock: 0 };
    const x = await r.saveProduct({ ...base, stock: 10, barcode: '7750000000001', name: 'Yogur', priceCents: 500, costCents: 320 }, 'Admin');
    const y = await r.saveProduct({ ...base, stock: 4, barcode: '7750000000002', name: 'Queso', priceCents: 900 }, 'Admin');
    await expect(r.returnToSupplier({ lines: [{ productId: x.id, quantity: 11 }], supplier: 'Lácteos SAC', reason: 'vencido', user: 'Admin' })).rejects.toThrow(/Solo hay 10/);
    await expect(r.returnToSupplier({ lines: [{ productId: x.id, quantity: 1 }], supplier: ' ', reason: 'vencido', user: 'Admin' })).rejects.toThrow(/proveedor/);
    await expect(r.returnToSupplier({ lines: [{ productId: x.id, quantity: 1.5 }], supplier: 'Lácteos SAC', reason: 'vencido', user: 'Admin' })).rejects.toThrow(/enteras/);
    await expect(r.returnToSupplier({ lines: [{ productId: x.id, quantity: 1 }], supplier: 'Lácteos SAC', reason: 'otro', user: 'Admin' })).rejects.toThrow(/qué pasó/);
    const ms = await r.returnToSupplier({ lines: [{ productId: x.id, quantity: 3 }, { productId: y.id, quantity: 1 }], supplier: ' Lácteos SAC ', document: 'NC-7', reason: 'vencido', user: 'Admin' });
    expect(ms.map((m) => m.quantity)).toEqual([-3, -1]);
    expect(ms[0].note).toBe('Devolución a proveedor · Lácteos SAC · doc. NC-7 · vencido');
    const list = await r.listProducts();
    expect(list.find((p) => p.id === x.id)?.stock).toBe(7);
    // Si el costo cambia después, la devolución guarda el de ese momento.
    await r.saveProduct({ ...x, costCents: 999 }, 'Admin');
    const movements = await r.listMovements(undefined, 1000);
    const today = day(ms[0].createdAt);
    const p = purchasesReport(movements, await r.listProducts(), today, today, day);
    const dev = p.purchases.find((g) => g.returned)!;
    expect(dev).toMatchObject({ supplier: 'Lácteos SAC', document: 'NC-7', costCents: 960, withoutCost: 1 });
    expect(p.suppliers.find((s) => s.supplier === 'Lácteos SAC')).toMatchObject({ purchases: 0, returns: 1, returnedCents: 960 });
    const w = wasteReport(movements, await r.listProducts(), today, today, day);
    expect(w.rows).toHaveLength(0);
    expect(w.supplierReturns).toEqual({ count: 2, costCents: 960, withoutCost: 1 });
  });
});
