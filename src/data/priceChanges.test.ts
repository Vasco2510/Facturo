import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';

describe('listAllPriceChanges', () => {
  it('trae los cambios de todos los productos, el más nuevo primero', async () => {
    let n = 0;
    let t = Date.parse('2026-12-16T12:00:00Z');
    const repo = new LocalRepository(new MemoryStore(), { newId: () => 'id' + ++n, now: () => new Date((t += 60_000)) });
    const a = await repo.saveProduct({ barcode: '7750000000011', name: 'A', priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0 }, 'Admin');
    const b = await repo.saveProduct({ barcode: '7750000000028', name: 'B', priceCents: 200, stock: 0, unit: 'und', active: true, minStock: 0 }, 'Admin');
    await repo.saveProduct({ ...a, priceCents: 150 }, 'Admin');
    await repo.saveProduct({ ...b, priceCents: 180 }, 'Ana');
    const all = await repo.listAllPriceChanges();
    expect(all.map((c) => [c.productId, c.oldPriceCents, c.newPriceCents, c.user])).toEqual([
      [b.id, 200, 180, 'Ana'],
      [a.id, 100, 150, 'Admin'],
    ]);
  });
});
