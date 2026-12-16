import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { mergeSummary } from './merge';
import { SEED_PRODUCTS } from './seed';

let seq = 0;
const repoAt = (start: string) => {
  let t = Date.parse(start);
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++seq}`, now: () => new Date((t += 60_000)) });
};
const [a, b] = SEED_PRODUCTS;
async function sell(r: LocalRepository, productId: string, quantity: number, doc?: string) {
  const p = (await r.listProducts()).find((x) => x.id === productId)!;
  return r.registerSale({ cashier: 'Caja 1', customer: doc ? { docType: 'DNI', docNumber: doc } : null, lines: [{ productId, quantity }], payments: [{ method: 'yape', amountCents: p.priceCents * quantity }] });
}

describe('unir datos guardados aparte', () => {
  it('trae las ventas que faltan con número nuevo, sin duplicar, y ajusta el stock', async () => {
    const main = repoAt('2026-12-16T10:00:00Z');
    await sell(main, a.id, 2); // venta #1, antes de separarse
    // Desde aquí los datos se separan: una copia sigue vendiendo por su lado.
    const aside = repoAt('2026-12-16T11:00:00Z');
    aside.replaceState(main.exportState());
    await sell(main, a.id, 1); // #2 en la principal
    const s1 = await sell(aside, a.id, 3, '12345678'); // #2 en la otra
    const s2 = await sell(aside, b.id, 1); // #3 en la otra
    await aside.addStockMovement({ productId: b.id, type: 'purchase', quantity: 10, note: 'llegó', user: 'Luis' });

    const before = (await main.listProducts()).find((p) => p.id === a.id)!.stock;
    const report = main.mergeState(aside.exportState(), 'Admin');
    expect(report).toMatchObject({ salesAdded: 2, salesSkipped: 1, movementsAdded: 3, customersAdded: 1, productsAdded: 0 });

    const sales = await main.listSales();
    expect(sales).toHaveLength(4);
    const merged = sales.filter((s) => s.mergedFrom);
    expect(merged.map((s) => [s.id, s.number, s.mergedFrom!.number]).sort()).toEqual([[s1.id, 3, 2], [s2.id, 4, 3]].sort());
    const prods = await main.listProducts();
    expect(prods.find((p) => p.id === a.id)!.stock).toBe(before - 3);
    expect(prods.find((p) => p.id === b.id)!.stock).toBe(b.stock - 1 + 10);
    // El kardex de A queda consistente: el último "stock después" es el stock actual.
    const movsA = await main.listMovements(a.id);
    expect(movsA[0].stockAfter).toBe(before - 3);
    expect(await main.findCustomer('DNI', '12345678')).not.toBeNull();
    expect((await main.listActivity()).some((e) => /^Unió datos guardados aparte: 2 ventas y 3 movimientos/.test(e.detail))).toBe(true);

    // Unir otra vez lo mismo no cambia nada.
    const again = main.mergeState(aside.exportState());
    expect(again).toMatchObject({ salesAdded: 0, movementsAdded: 0, customersAdded: 0 });
    expect(mergeSummary(again)).toMatch(/No había nada nuevo/);
    expect(await main.listSales()).toHaveLength(4);
  });

  it('un producto que solo está aparte entra; si su código ya existe, se usa el de aquí', async () => {
    const main = repoAt('2026-12-16T10:00:00Z');
    const aside = repoAt('2026-12-16T11:00:00Z');
    aside.replaceState(main.exportState());
    const onlyAside = await aside.saveProduct({ barcode: '7750001', name: 'Chicle', priceCents: 50, unit: 'und', active: true, stock: 20 }, 'Luis');
    await main.saveProduct({ barcode: '7750002', name: 'Caramelo', priceCents: 20, unit: 'und', active: true, stock: 5 }, 'Ana');
    const twinAside = await aside.saveProduct({ barcode: '7750002', name: 'Caramelo (otro id)', priceCents: 25, unit: 'und', active: true, stock: 7 }, 'Luis');
    await sell(aside, onlyAside.id, 2);
    await sell(aside, twinAside.id, 1);

    const report = main.mergeState(aside.exportState());
    expect(report).toMatchObject({ productsAdded: 1, productsMatchedByCode: 1, salesAdded: 2 });
    const prods = await main.listProducts();
    expect(prods.find((p) => p.barcode === '7750001')!.stock).toBe(18); // 20 de stock inicial − 2
    const caramelo = prods.filter((p) => p.barcode === '7750002');
    expect(caramelo).toHaveLength(1);
    expect(caramelo[0].name).toBe('Caramelo'); // manda lo de aquí
    expect(caramelo[0].stock).toBe(5 + 7 - 1);
    const sale = (await main.listSales()).find((s) => s.lines[0].name.startsWith('Caramelo'))!;
    expect(sale.lines[0].productId).toBe(caramelo[0].id);
    expect(mergeSummary(report)).toMatch(/1 producto\(s\) se reconocieron por su código/);
  });

  it('no trae un turno abierto si aquí ya hay uno abierto', async () => {
    const main = repoAt('2026-12-16T10:00:00Z');
    const aside = repoAt('2026-12-16T11:00:00Z');
    await main.openShift({ openingFloatCents: 1000, user: 'Caja 1' });
    await aside.openShift({ openingFloatCents: 2000, user: 'Caja 2' });
    const report = main.mergeState(aside.exportState());
    expect(report.openShiftSkipped).toBe(true);
    expect((await main.listShifts()).filter((x) => !x.closed)).toHaveLength(1);
  });
  it('une proveedores por nombre y deja bien el habitual de cada producto', async () => {
    const main = repoAt('2026-12-16T10:00:00Z');
    const aside = repoAt('2026-12-16T11:00:00Z');
    aside.replaceState(main.exportState());
    await main.saveSupplier({ name: 'Gloria' }, 'Admin');
    const g2 = await aside.saveSupplier({ name: 'gloria' }, 'Admin'); // el mismo, creado en la otra
    const al = await aside.saveSupplier({ name: 'Alicorp' }, 'Admin');
    const pa = (await aside.listProducts()).find((p) => p.id === a.id)!;
    await aside.saveProduct({ ...pa, supplierId: g2.id }, 'Admin');
    main.mergeState(aside.exportState(), 'Admin');
    const sups = await main.listSuppliers();
    expect(sups.map((x) => x.name)).toEqual(['Alicorp', 'Gloria']);
    expect(sups.some((x) => x.id === al.id)).toBe(true);
    // Aquí el producto no tenía proveedor; la unión no cambia productos que ya existen.
    expect((await main.listProducts()).find((p) => p.id === a.id)!.supplierId).toBeUndefined();
  });
});
