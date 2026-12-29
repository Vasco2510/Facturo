import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { parseProductCsv } from '../domain/csvImport';
import { planImport, type ImportAccess } from '../domain/importPlan';

const ALL: ImportAccess = { prices: true, stock: true, receive: true };

async function setup() {
  let n = 0;
  let t = Date.parse('2026-12-16T12:00:00Z');
  const repo = new LocalRepository(new MemoryStore(), { newId: () => 'id' + ++n, now: () => new Date((t += 60_000)) });
  const leche = await repo.saveProduct({ barcode: '7750000000011', name: 'Leche', priceCents: 450, stock: 10, unit: 'und', active: true, minStock: 0 }, 'Dueño');
  const pan = await repo.saveProduct({ barcode: '7750000000028', name: 'Pan', priceCents: 50, stock: 30, unit: 'und', active: true, minStock: 0 }, 'Dueño');
  return { repo, leche, pan };
}

function rowsOf(csv: string) {
  const r = parseProductCsv(csv);
  if ('error' in r) throw new Error(r.error);
  return r.rows;
}

describe('aplicar la importación que crea y actualiza', () => {
  it('crea, cambia el precio con historial y ajusta el stock contado con un movimiento', async () => {
    const { repo, leche, pan } = await setup();
    const rows = rowsOf('codigo;nombre;precio;stock;categoria\n7750000000011;Leche;4.90;7;Lácteos\n7750000000028;;;30;\n999;Fideo;2.50;12;Abarrotes\n');
    const preview = planImport(rows, await repo.listProducts(), 'conteo', ALL);
    expect(preview.counts).toEqual({ nuevo: 1, cambia: 1, igual: 1, error: 0 });

    const done = await repo.applyImport({ rows, mode: 'conteo', access: ALL, user: 'Ana' });
    expect(done.counts).toEqual(preview.counts);
    const products = await repo.listProducts();
    expect(products.find((p) => p.id === leche.id)).toMatchObject({ priceCents: 490, stock: 7, category: 'Lácteos' });
    expect(products.find((p) => p.id === pan.id)).toMatchObject({ priceCents: 50, stock: 30 });
    expect(products.find((p) => p.barcode === '999')).toMatchObject({ name: 'Fideo', priceCents: 250, stock: 12, category: 'Abarrotes', unit: 'und', active: true });
    expect((await repo.listPriceChanges(leche.id)).map((c) => [c.oldPriceCents, c.newPriceCents, c.user])).toEqual([[450, 490, 'Ana']]);
    const adj = (await repo.listMovements(leche.id)).filter((m) => m.type === 'adjustment');
    expect(adj.map((m) => [m.quantity, m.stockAfter, m.note, m.user])).toEqual([[-3, 7, 'Importación: es lo que hay', 'Ana']]);
    const fideo = products.find((p) => p.barcode === '999')!;
    expect((await repo.listMovements(fideo.id)).map((m) => [m.type, m.quantity, m.note])).toEqual([['purchase', 12, 'Stock inicial (importación)']]);
    expect((await repo.listMovements(pan.id)).filter((m) => m.type !== 'purchase')).toEqual([]);
    expect((await repo.listActivity()).map((a) => a.detail)).toContain('Importó productos: 1 nuevo, 1 actualizado, 1 igual · stock: es lo que hay (ajuste)');
  });

  it('«llegó» suma lo que llegó como ingreso', async () => {
    const { repo, leche } = await setup();
    await repo.applyImport({ rows: rowsOf('codigo;stock\n7750000000011;5\n'), mode: 'llegada', access: ALL, user: 'Ana' });
    expect((await repo.listProducts()).find((p) => p.id === leche.id)?.stock).toBe(15);
    const last = (await repo.listMovements(leche.id)).find((m) => m.note === 'Importación: llegó');
    expect(last).toMatchObject({ type: 'purchase', quantity: 5, stockAfter: 15 });
  });

  it('todo o nada: con una fila con error no se guarda ninguna', async () => {
    const { repo, leche } = await setup();
    const before = await repo.listProducts();
    const rows = rowsOf('codigo;nombre;precio\n7750000000011;Leche;5.00\n888;;1.00\n');
    await expect(repo.applyImport({ rows, mode: 'conteo', access: ALL, user: 'Ana' })).rejects.toThrow('1 fila con error');
    expect(await repo.listProducts()).toEqual(before);
    expect(await repo.listPriceChanges(leche.id)).toEqual([]);
    // Sin permiso de precios, el repositorio también lo rechaza.
    await expect(repo.applyImport({ rows: rowsOf('codigo;precio\n7750000000011;5.00\n'), mode: 'conteo', access: { ...ALL, prices: false }, user: 'Ana' })).rejects.toThrow('con error');
    // Nada distinto: no hay nada que guardar.
    await expect(repo.applyImport({ rows: rowsOf('codigo;precio\n7750000000011;4.50\n'), mode: 'conteo', access: ALL, user: 'Ana' })).rejects.toThrow('todo está igual');
  });

  it('recalcula con el stock de ese momento: el conteo no pisa lo vendido o ajustado después de la vista previa', async () => {
    const { repo, leche } = await setup();
    const rows = rowsOf('codigo;stock\n7750000000011;8\n');
    planImport(rows, await repo.listProducts(), 'conteo', ALL); // vista previa: -2
    await repo.addStockMovement({ productId: leche.id, type: 'adjustment', quantity: -1, note: 'rotura', user: 'Ana' });
    const done = await repo.applyImport({ rows, mode: 'conteo', access: ALL, user: 'Ana' });
    expect(done.lines[0].update?.movement).toEqual({ type: 'adjustment', quantity: -1 });
    expect((await repo.listProducts()).find((p) => p.id === leche.id)?.stock).toBe(8);
  });
});
