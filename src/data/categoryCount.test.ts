import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';

const make = () => {
  let n = 0;
  let t = Date.parse('2026-12-16T13:00:00Z');
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 60_000)) });
};

describe('conteo por categoría en el repositorio (bloque 70)', () => {
  it('ajusta solo las diferencias, deja kardex y bitácora, y no toca lo no contado', async () => {
    const r = make();
    const base = { unit: 'und' as const, active: true, minStock: 0, category: 'Conteo prueba' };
    const a = await r.saveProduct({ ...base, barcode: '7760000000001', name: 'Uno', priceCents: 100, stock: 10 }, 'Admin');
    const b = await r.saveProduct({ ...base, barcode: '7760000000002', name: 'Dos', priceCents: 100, stock: 5 }, 'Admin');
    const c = await r.saveProduct({ ...base, barcode: '7760000000003', name: 'Tres', priceCents: 100, stock: 7 }, 'Admin');
    const plan = await r.applyCategoryCount({
      category: 'conteo prueba',
      entries: [
        { productId: a.id, counted: 9, systemSeen: 10 },
        { productId: b.id, counted: 5, systemSeen: 5 },
      ],
      reason: 'Conteo cíclico',
      user: 'Admin',
    });
    expect(plan.withDiff).toBe(1);
    const list = await r.listProducts();
    expect(list.find((p) => p.id === a.id)?.stock).toBe(9);
    expect(list.find((p) => p.id === b.id)?.stock).toBe(5);
    expect(list.find((p) => p.id === c.id)?.stock).toBe(7);
    const moves = await r.listMovements(a.id);
    expect(moves[0]).toMatchObject({ type: 'adjustment', quantity: -1, note: 'Conteo de conteo prueba: Conteo cíclico' });
    expect((await r.listMovements(b.id)).filter((m) => m.type === 'adjustment')).toHaveLength(0);
    const log = await r.listActivity();
    expect(log.some((e) => e.detail === 'Conteo de conteo prueba: Conteo cíclico · 1 ajuste de 2 contados')).toBe(true);
  });

  it('no ajusta nada si el stock cambió o algo está mal', async () => {
    const r = make();
    const base = { unit: 'und' as const, active: true, minStock: 0, category: 'Conteo prueba' };
    const a = await r.saveProduct({ ...base, barcode: '7760000000011', name: 'Uno', priceCents: 100, stock: 10 }, 'Admin');
    const b = await r.saveProduct({ ...base, barcode: '7760000000012', name: 'Dos', priceCents: 100, stock: 5 }, 'Admin');
    await expect(
      r.applyCategoryCount({ category: 'Conteo prueba', entries: [{ productId: a.id, counted: 8, systemSeen: 10 }, { productId: b.id, counted: 2, systemSeen: 6 }], reason: 'Conteo', user: 'Admin' }),
    ).rejects.toThrow('Revisa las cantidades marcadas');
    expect((await r.listProducts()).find((p) => p.id === a.id)?.stock).toBe(10);
  });
});
