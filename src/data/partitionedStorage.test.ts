import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore, PART_PREFIX } from './localRepository';
import { SEED_PRODUCTS } from './seed';

const KEY = 'pos-app/state/v1';

/** Anota qué claves se escriben en cada guardado. */
class SpyStore extends MemoryStore {
  writes: string[][] = [];
  constructor() {
    super();
    const inner = this.writeMany!;
    this.writeMany = (puts, removes) => {
      this.writes.push([...puts.map(([k]) => k), ...removes.map((k) => `-${k}`)]);
      inner(puts, removes);
    };
  }
}

function clock(iso: string) {
  let t = new Date(iso).getTime();
  return { now: () => new Date((t += 1000)), set: (s: string) => (t = new Date(s).getTime()) };
}

async function sell(r: LocalRepository, qty = 1) {
  const a = SEED_PRODUCTS[0];
  return r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: qty }], payments: [{ method: 'yape', amountCents: a.priceCents * qty }] });
}

const parts = (s: MemoryStore) => s.keys!().filter((k) => k.startsWith(PART_PREFIX)).sort();

describe('guardado por partes (bloque 53)', () => {
  it('guarda ventas y movimientos por mes y al reabrir se lee lo mismo', async () => {
    const store = new MemoryStore();
    const c = clock('2026-11-20T15:00:00Z');
    const r = new LocalRepository(store, { now: c.now });
    await sell(r, 2);
    c.set('2026-12-02T15:00:00Z');
    await sell(r, 1);
    expect(parts(store)).toEqual([
      `${PART_PREFIX}movements/2026-11`,
      `${PART_PREFIX}movements/2026-12`,
      `${PART_PREFIX}sales/2026-11`,
      `${PART_PREFIX}sales/2026-12`,
    ]);
    expect(JSON.parse(store.getItem(KEY)!).sales).toBeNull();
    const again = new LocalRepository(store);
    expect(JSON.stringify(again.exportState())).toBe(JSON.stringify(r.exportState()));
    expect((await again.listSales()).map((s) => s.number)).toEqual((await r.listSales()).map((s) => s.number));
  });

  it('un cobro solo escribe el mes en curso y la base', async () => {
    const store = new SpyStore();
    const c = clock('2026-11-20T15:00:00Z');
    const r = new LocalRepository(store, { now: c.now });
    await sell(r);
    c.set('2026-12-02T15:00:00Z');
    await sell(r);
    store.writes = [];
    await sell(r);
    expect(store.writes).toEqual([[`${PART_PREFIX}sales/2026-12`, `${PART_PREFIX}movements/2026-12`, KEY]]);
  });

  it('anular una venta de un mes anterior reescribe solo ese mes', async () => {
    const store = new SpyStore();
    const c = clock('2026-11-20T15:00:00Z');
    const r = new LocalRepository(store, { now: c.now });
    const old = await sell(r);
    c.set('2026-12-02T15:00:00Z');
    await sell(r);
    store.writes = [];
    await r.voidSale(old.id, 'error de cobro', 'Admin');
    const keys = store.writes.flat();
    expect(keys).toContain(`${PART_PREFIX}sales/2026-11`);
    expect(keys).not.toContain(`${PART_PREFIX}sales/2026-12`);
    const again = new LocalRepository(store);
    expect((await again.listSales()).find((s) => s.id === old.id)!.status).toBe('voided');
  });

  it('pasa los datos de antes (todo en una clave) a partes sin perder nada', async () => {
    const single = new MemoryStore({ parts: false });
    const r = new LocalRepository(single);
    await sell(r, 3);
    expect(single.keys).toBeUndefined();
    const store = new MemoryStore();
    store.setItem(KEY, single.getItem(KEY)!);
    const moved = new LocalRepository(store);
    expect(JSON.stringify(moved.exportState())).toBe(JSON.stringify(r.exportState()));
    expect(parts(store).length).toBe(2);
    expect(JSON.parse(store.getItem(KEY)!).sales).toBeNull();
  });

  it('sin escritura de varias claves (localStorage) sigue todo en una clave', async () => {
    const store = new MemoryStore({ parts: false });
    const r = new LocalRepository(store);
    await sell(r);
    expect(JSON.parse(store.getItem(KEY)!).sales).toHaveLength(1);
    expect(store.getItem(`${PART_PREFIX}sales/2026-12`)).toBeNull();
  });

  it('restaurar un respaldo borra los meses que ya no están y deshacer los devuelve', async () => {
    const store = new MemoryStore();
    const c = clock('2026-11-20T15:00:00Z');
    const r = new LocalRepository(store, { now: c.now });
    await sell(r);
    const before = r.exportState();
    expect(r.replaceState({ ...before, sales: [], movements: [] })).toBe(true);
    expect(parts(store)).toEqual([]);
    expect(await r.listSales()).toHaveLength(0);
    expect(r.undoRestore()).toBe(true);
    expect(await new LocalRepository(store).listSales()).toHaveLength(1);
    expect(parts(store).length).toBe(2);
  });

  it('si falta una parte avisa en vez de mostrar ventas incompletas', async () => {
    const store = new MemoryStore();
    await sell(new LocalRepository(store));
    store.removeItem(parts(store).find((k) => k.includes('/sales/'))!);
    await expect(new LocalRepository(store).listSales()).rejects.toThrow(/Faltan datos guardados/);
  });
});
