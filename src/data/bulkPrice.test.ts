import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';

const make = () => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)) });
};

describe('cambio de precios en lote en el repositorio (bloque 63)', () => {
  it('cambia todos juntos, deja historial y bitácora, y salta los que tienen aviso', async () => {
    const r = make();
    const base = { unit: 'und' as const, active: true, minStock: 0, stock: 0 };
    const x = await r.saveProduct({ ...base, barcode: '7750000000001', name: 'Gaseosa', category: 'Bebidas', priceCents: 450 }, 'Admin');
    const y = await r.saveProduct({ ...base, barcode: '7750000000002', name: 'Agua', category: 'Bebidas', priceCents: 1000, wholesale: [{ minQty: 6, priceCents: 950 }] }, 'Admin');
    const z = await r.saveProduct({ ...base, barcode: '7750000000003', name: 'Arroz', category: 'Abarrotes', priceCents: 400 }, 'Admin');
    const plan = await r.applyBulkPrices({ scope: { kind: 'category', category: 'Bebidas' }, mode: 'percent', value: -10 }, 'Admin');
    expect(plan.apply.map((p) => p.productId)).toEqual([x.id]);
    expect(plan.blocked.map((p) => p.productId)).toEqual([y.id]);
    const list = await r.listProducts();
    expect(list.find((p) => p.id === x.id)?.priceCents).toBe(410); // 405 → 410
    expect(list.find((p) => p.id === y.id)?.priceCents).toBe(1000);
    expect(list.find((p) => p.id === z.id)?.priceCents).toBe(400);
    const hist = await r.listPriceChanges(x.id);
    expect(hist.at(-1)).toMatchObject({ oldPriceCents: 450, newPriceCents: 410, user: 'Admin' });
    const log = await r.listActivity();
    expect(log.some((e) => /lote \(categoría Bebidas, -10 %/.test(e.detail))).toBe(true);
  });

  it('rechaza un ajuste inválido o que no cambia nada, sin tocar precios', async () => {
    const r = make();
    const g = await r.saveProduct({ unit: 'und', active: true, minStock: 0, stock: 0, barcode: '7750000000001', name: 'Gaseosa', category: 'Solo esta', priceCents: 450 }, 'Admin');
    const only = { kind: 'category' as const, category: 'Solo esta' };
    await expect(r.applyBulkPrices({ scope: only, mode: 'percent', value: 0 }, 'Admin')).rejects.toThrow();
    await expect(r.applyBulkPrices({ scope: only, mode: 'amount', value: 2 }, 'Admin')).rejects.toThrow(/Ningún precio/);
    expect((await r.listProducts()).find((p) => p.id === g.id)?.priceCents).toBe(450);
    expect(await r.listPriceChanges(g.id)).toHaveLength(0);
  });
});
