import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup } from './backup';
import { LocalRepository, MemoryStore } from './localRepository';
import { SEED_PRODUCTS } from './seed';
import { IdbStore, openDb } from './idbStore';
import { FakeIndexedDb } from './testing/fakeIndexedDb';

const KEY = 'pos-app/state/v1';
const JPG = 'data:image/jpeg;base64,' + 'A'.repeat(40_000);
const JPG2 = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const [A, B] = SEED_PRODUCTS;

/** Anota qué claves se escriben en cada guardado. */
class SpyStore extends MemoryStore {
  writes: string[][] = [];
  constructor(opts: { parts?: boolean } = {}) {
    super(opts);
    const set = this.setItem.bind(this);
    this.setItem = (k, v) => {
      this.writes.push([k]);
      set(k, v);
    };
    const inner = this.writeMany;
    if (inner) {
      this.writeMany = (puts, removes) => {
        this.writes.push(puts.map(([k]) => k));
        for (const [k, v] of puts) set(k, v);
        for (const k of removes) this.removeItem(k);
      };
    }
  }
}

async function sell(r: LocalRepository) {
  return r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: A.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: A.priceCents }] });
}

describe('fotos de productos: guardado aparte', () => {
  it('la foto va en su propia clave y no agranda el estado', async () => {
    const store = new SpyStore();
    const r = new LocalRepository(store);
    await r.listProducts();
    const sizeBefore = store.getItem(KEY)!.length;
    await r.setProductPhoto(A.id, JPG, 'Dueño');
    expect(store.getItem(`pos-app/photos/${A.id}`)).toBe(JPG);
    expect(await r.getProductPhoto(A.id)).toBe(JPG);
    expect(await r.getProductPhoto(B.id)).toBeNull();
    // El estado solo crece por la nota de la bitácora, no por la foto.
    expect(store.getItem(KEY)!.length - sizeBefore).toBeLessThan(1000);
    expect(store.getItem(KEY)).not.toContain('base64');
  });

  it('vender o editar después no vuelve a escribir la foto', async () => {
    const store = new SpyStore();
    const r = new LocalRepository(store);
    await r.setProductPhoto(A.id, JPG, 'Dueño');
    store.writes = [];
    await sell(r);
    await r.saveProduct({ ...A, name: 'Otro nombre' }, 'Dueño');
    expect(store.writes.flat().some((k) => k.startsWith('pos-app/photos/'))).toBe(false);
  });

  it('también funciona con todo en una clave (localStorage)', async () => {
    const store = new SpyStore({ parts: false });
    const r = new LocalRepository(store);
    await r.setProductPhoto(A.id, JPG, 'Dueño');
    expect(store.getItem(KEY)).not.toContain('base64');
    store.writes = [];
    await sell(r);
    expect(store.writes.flat()).toEqual([KEY]);
    expect(await r.getProductPhoto(A.id)).toBe(JPG);
  });

  it('cambiar y quitar la foto quedan en la bitácora; quitar sin foto no hace nada', async () => {
    const r = new LocalRepository(new MemoryStore());
    await r.setProductPhoto(A.id, JPG, 'Ana');
    await r.setProductPhoto(A.id, JPG2, 'Ana');
    await r.setProductPhoto(A.id, null, 'Beto');
    await r.setProductPhoto(B.id, null, 'Beto');
    expect(await r.getProductPhoto(A.id)).toBeNull();
    const notes = r.exportState().activity.map((a) => `${a.user}: ${a.detail}`);
    expect(notes).toEqual([`Ana: Puso la foto de "${A.name}"`, `Ana: Cambió la foto de "${A.name}"`, `Beto: Quitó la foto de "${A.name}"`]);
  });

  it('rechaza fotos no válidas y productos que no existen', async () => {
    const r = new LocalRepository(new MemoryStore());
    await expect(r.setProductPhoto(A.id, 'data:image/svg+xml;base64,PHN2Zz4=', 'Ana')).rejects.toThrow(/no es válida/);
    await expect(r.setProductPhoto(A.id, 'data:image/jpeg;base64,' + 'A'.repeat(400_000), 'Ana')).rejects.toThrow(/pesa demasiado/);
    await expect(r.setProductPhoto('no-existe', JPG, 'Ana')).rejects.toThrow(/no encontrado/);
    expect(await r.getProductPhoto(A.id)).toBeNull();
  });

  it('sin espacio avisa en español y no deja nada a medias', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    await r.listProducts();
    const set = store.setItem.bind(store);
    store.setItem = (k, v) => {
      if (k.startsWith('pos-app/photos/')) throw Object.assign(new Error('lleno'), { name: 'QuotaExceededError' });
      set(k, v);
    };
    await expect(r.setProductPhoto(A.id, JPG, 'Ana')).rejects.toThrow(/No queda espacio/);
    expect(r.exportState().activity).toEqual([]);
  });

  it('en IndexedDB la foto queda guardada aparte y se lee al volver a abrir', async () => {
    const factory = new FakeIndexedDb();
    const store = await IdbStore.open(await openDb(factory));
    const r = new LocalRepository(store);
    await r.setProductPhoto(A.id, JPG, 'Ana');
    await store.flush();
    const again = new LocalRepository(await IdbStore.open(await openDb(factory)));
    expect(await again.getProductPhoto(A.id)).toBe(JPG);
  });
});

describe('fotos de productos: respaldo', () => {
  it('el respaldo incluye las fotos y al restaurar vuelven', async () => {
    const r = new LocalRepository(new MemoryStore());
    await r.setProductPhoto(A.id, JPG, 'Ana');
    await r.setProductPhoto(B.id, JPG2, 'Ana');
    const file = makeBackup(r.exportState(), new Date('2026-12-16T10:00:00Z'), r.exportPhotos());
    expect(file.photos).toEqual({ [A.id]: JPG, [B.id]: JPG2 });
    expect(JSON.stringify(file.state)).not.toContain('base64');

    const other = new LocalRepository(new MemoryStore());
    const res = readBackup(JSON.stringify(file), null);
    if ('error' in res) throw new Error(res.error);
    expect(res.summary).toContain('2 fotos');
    other.replaceState(res.state);
    expect(other.importPhotos(res.photos)).toBe(2);
    expect(await other.getProductPhoto(A.id)).toBe(JPG);
    expect(await other.getProductPhoto(B.id)).toBe(JPG2);
  });

  it('sin fotos el archivo no lleva la lista y un respaldo viejo restaura sin fotos', async () => {
    const r = new LocalRepository(new MemoryStore());
    const file = makeBackup(r.exportState());
    expect('photos' in file).toBe(false);
    const res = readBackup(JSON.stringify(file), null);
    if ('error' in res) throw new Error(res.error);
    expect(res.photos).toEqual({});
    expect(res.summary).not.toContain('foto');
  });

  it('descarta fotos dañadas o de productos que no están en el respaldo', async () => {
    const r = new LocalRepository(new MemoryStore());
    const file = { ...makeBackup(r.exportState()), photos: { [A.id]: JPG, [B.id]: '<svg>', fantasma: JPG } };
    const res = readBackup(JSON.stringify(file), null);
    if ('error' in res) throw new Error(res.error);
    expect(res.photos).toEqual({ [A.id]: JPG });
    expect(res.summary).toContain('1 foto');
  });

  it('exportPhotos no incluye fotos de productos que ya no están', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    await r.setProductPhoto(A.id, JPG, 'Ana');
    store.setItem('pos-app/photos/huerfano', JPG);
    expect(Object.keys(r.exportPhotos())).toEqual([A.id]);
  });
});
