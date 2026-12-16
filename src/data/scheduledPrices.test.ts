import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';

const make = () => {
  let n = 0;
  const clock = { t: Date.parse('2026-12-16T15:00:00Z') };
  const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((clock.t += 60_000)) });
  return { r, clock };
};
const base = { unit: 'und' as const, active: true, minStock: 0, stock: 0 };
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('precio programado en el repositorio (bloque 72)', () => {
  it('se aplica solo desde su fecha y queda en el historial y la bitácora', async () => {
    const { r, clock } = make();
    const p = await r.saveProduct({ ...base, barcode: '7770000000001', name: 'Gaseosa', priceCents: 450 }, 'Admin');
    const tomorrow = dayKey(new Date(clock.t + 86_400_000));
    const sp = await r.schedulePrice({ productId: p.id, priceCents: 500, startsOn: tomorrow, user: 'Admin' });
    expect(sp.status).toBe('pendiente');
    expect((await r.listProducts()).find((x) => x.id === p.id)?.priceCents).toBe(450);
    await expect(r.schedulePrice({ productId: p.id, priceCents: 480, startsOn: tomorrow, user: 'Admin' })).rejects.toThrow(/Ya hay un precio programado/);
    clock.t += 86_400_000;
    expect((await r.listProducts()).find((x) => x.id === p.id)?.priceCents).toBe(500);
    const [done] = await r.listScheduledPrices();
    expect(done).toMatchObject({ status: 'aplicado', previousPriceCents: 450 });
    expect((await r.listPriceChanges(p.id)).at(0)).toMatchObject({ oldPriceCents: 450, newPriceCents: 500, user: 'Admin (programado)' });
    const log = await r.listActivity();
    expect(log.some((e) => e.detail.startsWith('Precio programado aplicado: Gaseosa'))).toBe(true);
  });

  it('se puede cancelar antes, y se omite si choca con el precio por mayor', async () => {
    const { r, clock } = make();
    const p = await r.saveProduct({ ...base, barcode: '7770000000002', name: 'Agua', priceCents: 150 }, 'Admin');
    const tomorrow = dayKey(new Date(clock.t + 86_400_000));
    const a = await r.schedulePrice({ productId: p.id, priceCents: 170, startsOn: tomorrow, user: 'Admin' });
    await r.cancelScheduledPrice(a.id, 'Admin');
    await expect(r.cancelScheduledPrice(a.id, 'Admin')).rejects.toThrow('ya no está pendiente');
    await r.schedulePrice({ productId: p.id, priceCents: 130, startsOn: tomorrow, user: 'Admin' });
    // Después de programar, se agrega un precio por mayor que choca con el precio nuevo.
    await r.saveProduct({ ...p, wholesale: [{ minQty: 12, priceCents: 140 }] }, 'Admin');
    clock.t += 86_400_000;
    expect((await r.listProducts()).find((x) => x.id === p.id)?.priceCents).toBe(150);
    const list = await r.listScheduledPrices();
    expect(list.map((x) => x.status)).toEqual(['omitido', 'cancelado']);
    expect(list[0].reason).toMatch(/por mayor desde 12/);
  });
});
