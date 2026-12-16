import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { SEED_PRODUCTS } from './seed';
import { isQuotaError, storageUsage, TYPICAL_SALE_CHARS, usageText, usedChars } from './storageUsage';

const storage = (entries: Record<string, string>) => {
  const keys = Object.keys(entries);
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => entries[k] ?? null };
};

describe('espacio del navegador', () => {
  it('cuenta solo las claves de la app', () => {
    const u = usedChars(storage({ 'pos-app/a': 'x'.repeat(10), otra: 'y'.repeat(100) }));
    expect(u.total).toBe('pos-app/a'.length + 10);
    expect(Object.keys(u.byKey)).toEqual(['pos-app/a']);
  });

  it('niveles y ventas que quedan', () => {
    expect(storageUsage(1_000_000, 900_000, 5).level).toBe('ok');
    expect(storageUsage(1_000_000, 900_000, 5).salesLeft).toBe(Math.floor(4_000_000 / TYPICAL_SALE_CHARS));
    expect(storageUsage(4_000_000, 4_000_000, 2000)).toMatchObject({ level: 'warn', salesLeft: 500 });
    expect(storageUsage(4_900_000, 4_900_000, 2000).level).toBe('full');
    expect(usageText(storageUsage(4_000_000, 4_000_000, 2000))).toContain('80 %');
    expect(usageText(storageUsage(4_900_000, 4_900_000, 2000))).toMatch(/casi lleno/);
    expect(usageText(storageUsage(10, 10, 0))).toBeNull();
  });

  it('reconoce el error de espacio lleno', () => {
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaError({ code: 22 })).toBe(true);
    expect(isQuotaError(new Error('otro'))).toBe(false);
  });

  it('con el espacio lleno la venta falla con un mensaje claro y no deja nada a medias', async () => {
    class Full extends MemoryStore {
      full = false;
      setItem(k: string, v: string) {
        if (this.full) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        super.setItem(k, v);
      }
    }
    const store = new Full();
    const r = new LocalRepository(store);
    const a = SEED_PRODUCTS[0];
    await r.listProducts();
    store.full = true;
    await expect(r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: a.priceCents }] })).rejects.toThrow(/No queda espacio/);
    store.full = false;
    expect(await r.listSales(10)).toHaveLength(0);
    expect((await r.listProducts()).find((p) => p.id === a.id)!.stock).toBe(a.stock);
  });

  it('una venta de 5 líneas ocupa cerca de lo medido (2 200 caracteres)', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    await r.listProducts();
    // El estado ocupa varias claves (ventas y movimientos por mes): se suman todas.
    const stateChars = () => store.keys!().filter((k) => k.startsWith('pos-app/state/v1')).reduce((n, k) => n + store.getItem(k)!.length, 0);
    const before = stateChars();
    const ps = SEED_PRODUCTS.slice(0, 5);
    await r.registerSale({ cashier: 'Caja 1', customer: { docType: 'DNI', docNumber: '12345678', name: 'Ana' }, lines: ps.map((p) => ({ productId: p.id, quantity: 1 })), payments: [{ method: 'yape', amountCents: ps.reduce((s, p) => s + p.priceCents, 0) }] });
    const per = stateChars() - before;
    expect(per).toBeGreaterThan(TYPICAL_SALE_CHARS * 0.7);
    expect(per).toBeLessThan(TYPICAL_SALE_CHARS * 1.3);
  });
});
