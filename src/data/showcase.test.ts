import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { applyQuickEdit, planQuickEdit, quickEditDraft } from '../domain/showcase';

async function setup() {
  let n = 0;
  let t = Date.parse('2026-12-16T12:00:00Z');
  const repo = new LocalRepository(new MemoryStore(), { newId: () => 'id' + ++n, now: () => new Date((t += 60_000)) });
  const p = await repo.saveProduct({ barcode: '7750000000011', name: 'Leche', priceCents: 450, stock: 10, unit: 'und', active: true, minStock: 0 }, 'Dueño');
  return { repo, p };
}
const all = { edit: true, prices: true, stock: true };

describe('applyQuickEdit (Vitrina en tarjetas)', () => {
  it('el precio cambia con historial y el stock solo por un movimiento de ajuste', async () => {
    const { repo, p } = await setup();
    const plan = planQuickEdit(p, { ...quickEditDraft(p), name: 'Leche 1 L', price: '4.90', stock: '7', reason: 'conteo' }, all);
    if ('error' in plan) throw new Error(plan.error);
    expect(await applyQuickEdit(repo, p, plan, 'Ana')).toBe('Leche 1 L: se guardó nombre, precio, stock (-3)');

    const saved = (await repo.listProducts()).find((x) => x.id === p.id);
    expect(saved).toMatchObject({ name: 'Leche 1 L', priceCents: 490, stock: 7 });
    expect((await repo.listPriceChanges(p.id)).map((c) => [c.oldPriceCents, c.newPriceCents, c.user])).toEqual([[450, 490, 'Ana']]);
    const moves = await repo.listMovements(p.id);
    const adj = moves.filter((m) => m.type === 'adjustment');
    expect(adj.map((m) => [m.quantity, m.stockAfter, m.note, m.user])).toEqual([[-3, 7, 'conteo', 'Ana']]);
  });

  it('solo el nombre no deja historial de precio ni movimiento', async () => {
    const { repo, p } = await setup();
    const before = (await repo.listMovements(p.id)).length;
    const plan = planQuickEdit(p, { ...quickEditDraft(p), name: 'Leche entera' }, all);
    if ('error' in plan) throw new Error(plan.error);
    await applyQuickEdit(repo, p, plan, 'Ana');
    expect(await repo.listPriceChanges(p.id)).toEqual([]);
    expect(await repo.listMovements(p.id)).toHaveLength(before);
  });

  it('con una tarjeta vieja, guardar el precio no pisa el stock que cambió por movimientos', async () => {
    const { repo, p } = await setup();
    await repo.addStockMovement({ productId: p.id, type: 'purchase', quantity: 5, user: 'Beto', note: 'Ingreso' }); // ahora 15
    const plan = planQuickEdit(p, { ...quickEditDraft(p), price: '5.00' }, all); // p aún dice 10
    if ('error' in plan) throw new Error(plan.error);
    await applyQuickEdit(repo, p, plan, 'Ana');
    const saved = (await repo.listProducts()).find((x) => x.id === p.id);
    expect(saved).toMatchObject({ priceCents: 500, stock: 15 });
  });
});
