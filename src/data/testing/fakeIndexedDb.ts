/**
 * IndexedDB falso en memoria para las pruebas (sin paquetes). Imita lo que usa `idbStore.ts`:
 * abrir con versión y `onupgradeneeded`, transacciones que se confirman solas al terminar la tarea
 * en curso y que son todo o nada, y peticiones `getAll`/`getAllKeys`. Permite simular fallos.
 */
import type { DbLike, IdbFactoryLike, ObjectStoreLike, OpenReqLike, ReqLike, TxLike } from '../idbStore';

type Data = Map<string, Map<string, string>>;

const later = (fn: () => void) => setTimeout(fn, 0);

function req<T>(): ReqLike<T> {
  return { result: undefined as T, error: null, onsuccess: null, onerror: null };
}

export class FakeIndexedDb implements IdbFactoryLike {
  dbs = new Map<string, { version: number; data: Data }>();
  /** El próximo `open` falla. */
  failOpen = false;
  /** El próximo `open` nunca responde (para probar el tiempo de espera). */
  hangOpen = false;
  /** Cuántas transacciones de escritura más deben fallar (sin aplicar nada). */
  failWrites = 0;
  commits = 0;

  open(name: string, version: number): OpenReqLike {
    const r = req<DbLike>() as OpenReqLike;
    r.onupgradeneeded = null;
    if (this.hangOpen) {
      this.hangOpen = false;
      return r;
    }
    later(() => {
      if (this.failOpen) {
        this.failOpen = false;
        r.error = new Error('open falló');
        r.onerror?.({});
        return;
      }
      let entry = this.dbs.get(name);
      const upgrade = !entry || entry.version < version;
      if (!entry) {
        entry = { version, data: new Map() };
        this.dbs.set(name, entry);
      }
      entry.version = version;
      r.result = new FakeDb(this, entry.data);
      if (upgrade) r.onupgradeneeded?.({});
      r.onsuccess?.({});
    });
    return r;
  }

  /** Lo guardado de verdad (confirmado), para revisar en las pruebas. */
  stored(db = 'pos-app', store = 'kv'): Record<string, string> {
    return Object.fromEntries(this.dbs.get(db)?.data.get(store) ?? []);
  }
}

class FakeDb implements DbLike {
  closed = false;
  constructor(private factory: FakeIndexedDb, private data: Data) {}
  objectStoreNames = { contains: (n: string) => this.data.has(n) };
  createObjectStore(name: string) {
    this.data.set(name, new Map());
    return {};
  }
  close() {
    this.closed = true;
  }
  transaction(name: string, mode: 'readonly' | 'readwrite'): TxLike {
    if (this.closed) throw new Error('La base está cerrada');
    const target = this.data.get(name);
    if (!target) throw new Error(`No existe el almacén ${name}`);
    const ops: ((m: Map<string, string>) => void)[] = [];
    const reads: (() => void)[] = [];
    const tx: TxLike = {
      oncomplete: null,
      onerror: null,
      onabort: null,
      error: null,
      objectStore: (): ObjectStoreLike => ({
        put: (v: string, k: string) => {
          if (mode !== 'readwrite') throw new Error('ReadOnlyError');
          ops.push((m) => m.set(k, v));
        },
        delete: (k: string) => {
          if (mode !== 'readwrite') throw new Error('ReadOnlyError');
          ops.push((m) => m.delete(k));
        },
        getAll: () => {
          const r = req<unknown[]>();
          reads.push(() => {
            r.result = [...target.values()];
            r.onsuccess?.({});
          });
          return r;
        },
        getAllKeys: () => {
          const r = req<unknown[]>();
          reads.push(() => {
            r.result = [...target.keys()];
            r.onsuccess?.({});
          });
          return r;
        },
      }),
    };
    later(() => {
      reads.forEach((f) => f());
      if (mode === 'readwrite' && this.factory.failWrites > 0) {
        this.factory.failWrites--;
        tx.error = Object.assign(new Error('Fallo simulado'), { name: 'QuotaExceededError' });
        tx.onerror?.({});
        return;
      }
      // Todo o nada: se aplica sobre una copia y recién al final se reemplaza.
      const copy = new Map(target);
      ops.forEach((op) => op(copy));
      target.clear();
      copy.forEach((v, k) => target.set(k, v));
      if (mode === 'readwrite') this.factory.commits++;
      tx.oncomplete?.({});
    });
    return tx;
  }
}
