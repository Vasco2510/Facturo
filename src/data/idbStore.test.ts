import { describe, expect, it } from 'vitest';
import { IdbStore, MIGRATED_KEYS, STORAGE_MARK_KEY, SwitchableStore, openDb, openStorage } from './idbStore';
import { LocalRepository, MemoryStore } from './localRepository';
import { SEED_PRODUCTS } from './seed';
import { FakeIndexedDb } from './testing/fakeIndexedDb';

const STATE = MIGRATED_KEYS[0];
const UNDO = MIGRATED_KEYS[1];

function local(init: Record<string, string> = {}) {
  const m = new MemoryStore({ parts: false }); // como localStorage: todo en una clave
  Object.entries(init).forEach(([k, v]) => m.setItem(k, v));
  return m;
}

/** Ventas que quedaron confirmadas en la base (se lee con un repositorio nuevo, como al reabrir la app). */
async function savedSales(f: FakeIndexedDb) {
  return (await new LocalRepository(await IdbStore.open(await openDb(f))).listSales()).length;
}

async function sell(r: LocalRepository, qty = 1) {
  const a = SEED_PRODUCTS[0];
  return r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: qty }], payments: [{ method: 'yape', amountCents: a.priceCents * qty }] });
}

describe('IdbStore', () => {
  it('guarda, lee al instante desde memoria y al reabrir trae lo confirmado', async () => {
    const f = new FakeIndexedDb();
    const s = await IdbStore.open(await openDb(f));
    s.setItem('a', '1');
    s.setItem('b', '2');
    s.removeItem('a');
    expect(s.getItem('b')).toBe('2'); // sin esperar
    expect(s.busy).toBe(true);
    await s.flush();
    expect(s.busy).toBe(false);
    expect(f.stored()).toEqual({ b: '2' });
    const again = await IdbStore.open(await openDb(f));
    expect(again.getItem('b')).toBe('2');
    expect(again.getItem('a')).toBeNull();
  });

  it('una operación del repositorio es una sola transacción', async () => {
    const f = new FakeIndexedDb();
    const s = await IdbStore.open(await openDb(f));
    const r = new LocalRepository(s);
    await r.listProducts(); // crea el estado inicial (una escritura)
    await s.flush();
    const before = f.commits;
    await sell(r, 2);
    await s.flush();
    expect(f.commits - before).toBe(1);
    const reopened = new LocalRepository(await IdbStore.open(await openDb(f)));
    expect(await reopened.listSales()).toHaveLength(1);
  });

  it('si una escritura falla no queda nada a medias y avisa', async () => {
    const f = new FakeIndexedDb();
    const s = await IdbStore.open(await openDb(f));
    const r = new LocalRepository(s);
    await sell(r);
    await s.flush();
    const errors: unknown[] = [];
    s.onError((e) => errors.push(e));
    f.failWrites = 1;
    await sell(r);
    await expect(s.flush()).rejects.toThrow('Fallo simulado');
    expect(errors).toHaveLength(1);
    // En la base quedó la venta 1 completa, nada de la 2.
    expect(await savedSales(f)).toBe(1);
    // La siguiente escritura que sale bien vuelve a guardar lo que faltaba.
    await sell(r);
    await s.flush();
    expect(await savedSales(f)).toBe(3);
    expect(s.lastError).toBeNull();
  });
});

describe('openStorage', () => {
  it('migra desde localStorage en una transacción y recién después borra la copia vieja', async () => {
    const f = new FakeIndexedDb();
    const l = local();
    const oldRepoOnL = new LocalRepository(l);
    await sell(oldRepoOnL, 3);
    l.setItem(UNDO, '{"x":1}');
    l.setItem('pos-app/cart', '[]');
    const o = await openStorage(f, l);
    expect(o.kind).toBe('indexeddb');
    expect(o.migrated).toBe(true);
    expect(f.commits).toBe(1);
    expect(Object.keys(f.stored()).sort()).toEqual([UNDO, STATE].sort());
    expect(l.getItem(STATE)).toBeNull();
    expect(l.getItem(UNDO)).toBeNull();
    expect(l.getItem('pos-app/cart')).toBe('[]'); // lo chico se queda en localStorage
    expect(l.getItem(STORAGE_MARK_KEY)).toBe('indexeddb');
    const r = new LocalRepository(o.store);
    const sales = await r.listSales();
    expect(sales).toHaveLength(1);
    expect(sales[0].lines[0].quantity).toBe(3);
  });

  it('si la copia falla, sigue con localStorage y no borra nada', async () => {
    const f = new FakeIndexedDb();
    const l = local();
    await sell(new LocalRepository(l));
    const before = l.getItem(STATE);
    f.failWrites = 1;
    const o = await openStorage(f, l);
    expect(o.kind).toBe('localStorage');
    expect(o.store).toBe(l);
    expect(o.fallbackReason).toMatch(/copiar/);
    expect(l.getItem(STATE)).toBe(before);
    expect(l.getItem(STORAGE_MARK_KEY)).toBeNull();
    // Y la próxima vez lo vuelve a intentar.
    const o2 = await openStorage(f, l);
    expect(o2.kind).toBe('indexeddb');
    expect(o2.migrated).toBe(true);
  });

  it('si IndexedDB no abre, no responde o no existe, usa localStorage', async () => {
    const l = local();
    const f = new FakeIndexedDb();
    f.failOpen = true;
    expect((await openStorage(f, l)).kind).toBe('localStorage');
    f.hangOpen = true;
    const o = await openStorage(f, l, 20);
    expect(o.kind).toBe('localStorage');
    expect(o.fallbackReason).toMatch(/no respondió/);
    expect((await openStorage(undefined, l)).fallbackReason).toMatch(/no tiene IndexedDB/);
  });

  it('avisa si los datos ya estaban en IndexedDB y esta vez no abrió', async () => {
    const f = new FakeIndexedDb();
    const l = local();
    await sell(new LocalRepository(l));
    await openStorage(f, l); // migra
    f.failOpen = true;
    const o = await openStorage(f, l);
    expect(o.kind).toBe('localStorage');
    expect(o.dataElsewhere).toBe(true);
  });

  it('con datos en los dos lados manda IndexedDB y deja intacto lo de localStorage', async () => {
    const f = new FakeIndexedDb();
    const l = local();
    await sell(new LocalRepository(l));
    const first = await openStorage(f, l);
    await sell(new LocalRepository(first.store));
    await first.idb!.flush();
    // Un día IndexedDB no abrió y se vendió en localStorage.
    await sell(new LocalRepository(l), 5);
    const leftover = l.getItem(STATE);
    const o = await openStorage(f, l);
    expect(o.kind).toBe('indexeddb');
    expect(o.leftover).toBe(true);
    expect(l.getItem(STATE)).toBe(leftover);
    expect(await new LocalRepository(o.store).listSales()).toHaveLength(2);
  });

  it('sin nada guardado arranca vacío en IndexedDB', async () => {
    const f = new FakeIndexedDb();
    const l = local();
    const o = await openStorage(f, l);
    expect(o).toMatchObject({ kind: 'indexeddb', migrated: false });
    expect((await new LocalRepository(o.store).listProducts()).length).toBeGreaterThan(0);
  });
});

describe('SwitchableStore', () => {
  it('cambia el almacenamiento detrás del repositorio ya creado', async () => {
    const a = local();
    const sw = new SwitchableStore(a);
    const r = new LocalRepository(sw);
    await sell(r);
    const b = local();
    sw.use(b);
    expect(await r.listSales()).toHaveLength(0);
    sw.use(a);
    expect(await r.listSales()).toHaveLength(1);
  });
});

describe('IdbStore.retry', () => {
  it('tras un fallo vuelve a guardar lo que está en memoria', async () => {
    const f = new FakeIndexedDb();
    const s = await IdbStore.open(await openDb(f));
    const r = new LocalRepository(s);
    await sell(r);
    await s.flush();
    f.failWrites = 1;
    await sell(r);
    await expect(s.flush()).rejects.toThrow();
    await s.retry();
    expect(await savedSales(f)).toBe(2);
    expect(s.lastError).toBeNull();
  });
});
