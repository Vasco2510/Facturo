/**
 * Almacenamiento en IndexedDB (bloque 44). `localStorage` admite unos 5 MB (≈2 000 ventas, bloque 40);
 * IndexedDB admite cientos de MB. Sin paquetes: se usa la API del navegador directamente.
 *
 * Cómo funciona:
 * - Al abrir la app se leen todas las claves a memoria (`IdbStore.open`). Después `getItem` responde
 *   al instante desde memoria, así `LocalRepository` sigue igual (su contrato es síncrono).
 * - Cada `setItem`/`removeItem` abre UNA transacción de IndexedDB: una operación del repositorio
 *   (una venta, un ingreso, etc.) se guarda entera o no se guarda.
 * - La primera vez copia los datos de `localStorage` en una sola transacción. Solo cuando esa
 *   transacción terminó bien borra la copia vieja. Si IndexedDB no abre o la copia falla, la app
 *   sigue con `localStorage` como antes (vuelta atrás).
 */
import type { KeyValueStore } from './localRepository';

export const DB_NAME = 'pos-app';
export const DB_VERSION = 1;
export const STORE_NAME = 'kv';
/** Claves que pasan de localStorage a IndexedDB (las grandes). Carrito, caja y recordatorios quedan en localStorage. */
export const MIGRATED_KEYS = ['pos-app/state/v1', 'pos-app/state/before-restore'] as const;
/** Marca en localStorage: los datos ya viven en IndexedDB. */
export const STORAGE_MARK_KEY = 'pos-app/storage';
export const OPEN_TIMEOUT_MS = 4000;

// Subconjunto de la API de IndexedDB que se usa (así las pruebas pueden usar uno falso en memoria).
export interface ReqLike<T> {
  result: T;
  error: unknown;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export interface OpenReqLike extends ReqLike<DbLike> {
  onupgradeneeded: ((ev: unknown) => void) | null;
  onblocked?: ((ev: unknown) => void) | null;
}
export interface ObjectStoreLike {
  put(value: string, key: string): unknown;
  delete(key: string): unknown;
  getAll(): ReqLike<unknown[]>;
  getAllKeys(): ReqLike<unknown[]>;
}
export interface TxLike {
  objectStore(name: string): ObjectStoreLike;
  oncomplete: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onabort: ((ev: unknown) => void) | null;
  error: unknown;
}
export interface DbLike {
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(name: string, mode: 'readonly' | 'readwrite'): TxLike;
  close(): void;
}
export interface IdbFactoryLike {
  open(name: string, version: number): OpenReqLike;
}

/** Storage mínimo de localStorage que usa la migración. */
export interface LocalLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function txDone(tx: TxLike): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Error de IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('Transacción de IndexedDB cancelada'));
  });
}

function reqDone<T>(req: ReqLike<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Error de IndexedDB'));
  });
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: no respondió en ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export async function openDb(factory: IdbFactoryLike, timeoutMs = OPEN_TIMEOUT_MS): Promise<DbLike> {
  const req = factory.open(DB_NAME, DB_VERSION);
  const p = new Promise<DbLike>((resolve, reject) => {
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB está bloqueado por otra pestaña'));
  });
  return withTimeout(p, timeoutMs, 'IndexedDB');
}

export class IdbStore implements KeyValueStore {
  private cache = new Map<string, string>();
  /** Claves cuya última escritura por `writeMany` falló: se reintentan con la siguiente. */
  private unsaved = new Set<string>();
  private pending: Promise<void> = Promise.resolve();
  private pendingCount = 0;
  /** Último error al guardar (null si todo bien). La app lo muestra como aviso. */
  lastError: unknown = null;
  private listeners = new Set<(e: unknown) => void>();

  private constructor(private db: DbLike) {}

  /** Abre la base y carga todas las claves a memoria. */
  static async open(db: DbLike): Promise<IdbStore> {
    const s = new IdbStore(db);
    const tx = db.transaction(STORE_NAME, 'readonly');
    const os = tx.objectStore(STORE_NAME);
    const [keys, values] = await Promise.all([reqDone(os.getAllKeys()), reqDone(os.getAll())]);
    keys.forEach((k, i) => {
      if (typeof k === 'string' && typeof values[i] === 'string') s.cache.set(k, values[i] as string);
    });
    return s;
  }

  getItem(k: string): string | null {
    return this.cache.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    this.cache.set(k, v);
    this.write((os) => os.put(v, k));
  }

  removeItem(k: string): void {
    this.cache.delete(k);
    this.write((os) => os.delete(k));
  }

  /** Varias claves en una sola transacción (la usa la migración). */
  putMany(entries: [string, string][]): Promise<void> {
    for (const [k, v] of entries) this.cache.set(k, v);
    return this.write((os) => entries.forEach(([k, v]) => os.put(v, k)));
  }

  /**
   * Varias claves escritas y borradas en una sola transacción: o quedan todas o ninguna (bloque 53, guardado
   * por partes). La memoria se actualiza al instante, como en `setItem`.
   */
  writeMany(puts: [string, string][], removes: string[]): void {
    for (const [k, v] of puts) this.cache.set(k, v);
    for (const k of removes) this.cache.delete(k);
    // Lo que no se pudo guardar antes viaja en esta escritura (el repositorio solo manda los meses que cambiaron).
    const touched = new Set([...puts.map(([k]) => k), ...removes, ...this.unsaved]);
    this.write((os) => {
      for (const k of touched) {
        const v = this.cache.get(k);
        if (v === undefined) os.delete(k);
        else os.put(v, k);
      }
    }).then(
      () => touched.forEach((k) => this.unsaved.delete(k)),
      () => touched.forEach((k) => this.unsaved.add(k)),
    );
  }

  /** Vuelve a guardar todo lo que hay en memoria en una sola transacción (tras un fallo). */
  retry(): Promise<void> {
    const gone = [...this.unsaved].filter((k) => !this.cache.has(k));
    return this.write((os) => {
      for (const [k, v] of this.cache) os.put(v, k);
      gone.forEach((k) => os.delete(k));
    }).then(() => this.unsaved.clear());
  }

  keys(): string[] {
    return [...this.cache.keys()];
  }

  /** Caracteres guardados (clave + valor), como `usedChars` de localStorage. */
  usedChars(): { total: number; byKey: Record<string, number> } {
    const byKey: Record<string, number> = {};
    let total = 0;
    for (const [k, v] of this.cache) {
      byKey[k] = k.length + v.length;
      total += byKey[k];
    }
    return { total, byKey };
  }

  /** ¿Hay escrituras sin confirmar? (para avisar antes de cerrar la pestaña). */
  get busy(): boolean {
    return this.pendingCount > 0;
  }

  /** Espera a que terminen las escrituras en curso. Rechaza si alguna falló. */
  async flush(): Promise<void> {
    await this.pending;
    if (this.lastError) throw this.lastError;
  }

  onError(fn: (e: unknown) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    this.db.close();
  }

  // Las transacciones readwrite sobre el mismo almacén se aplican en el orden en que se crean,
  // así que basta con crearlas en orden; `pending` solo sirve para esperar y reportar.
  private write(fn: (os: ObjectStoreLike) => void): Promise<void> {
    this.pendingCount++;
    let done: Promise<void>;
    try {
      const tx = this.db.transaction(STORE_NAME, 'readwrite');
      fn(tx.objectStore(STORE_NAME));
      done = txDone(tx);
    } catch (e) {
      done = Promise.reject(e);
    }
    const tracked = done.then(
      () => {
        this.pendingCount--;
        this.lastError = null;
      },
      (e) => {
        this.pendingCount--;
        this.lastError = e;
        this.listeners.forEach((l) => l(e));
        throw e;
      },
    );
    this.pending = this.pending.then(() => tracked.catch(() => undefined));
    return tracked;
  }
}

export type StorageKind = 'indexeddb' | 'localStorage';

export interface OpenedStorage {
  store: KeyValueStore;
  kind: StorageKind;
  idb?: IdbStore;
  /** Si se volvió a localStorage, por qué (para mostrar en Respaldo). */
  fallbackReason?: string;
  migrated: boolean;
  /**
   * Los datos ya vivían en IndexedDB pero esta vez no abrió: lo que se guarde ahora queda en
   * localStorage, aparte. La app lo avisa en rojo.
   */
  dataElsewhere?: boolean;
  /** Quedaron datos en localStorage además de los de IndexedDB (se pueden descargar desde Respaldo). */
  leftover?: boolean;
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Elige dónde guardar: IndexedDB si abre, con migración desde localStorage la primera vez;
 * si algo falla, localStorage como hasta ahora.
 */
export async function openStorage(factory: IdbFactoryLike | undefined, local: LocalLike, timeoutMs = OPEN_TIMEOUT_MS): Promise<OpenedStorage> {
  const wasIdb = local.getItem(STORAGE_MARK_KEY) === 'indexeddb';
  if (!factory) return { store: local, kind: 'localStorage', fallbackReason: 'Este navegador no tiene IndexedDB.', migrated: false, dataElsewhere: wasIdb };
  let idb: IdbStore;
  try {
    idb = await IdbStore.open(await openDb(factory, timeoutMs));
  } catch (e) {
    return { store: local, kind: 'localStorage', fallbackReason: `No se pudo abrir IndexedDB (${describe(e)}).`, migrated: false, dataElsewhere: wasIdb };
  }

  const old: [string, string][] = [];
  for (const k of MIGRATED_KEYS) {
    const v = local.getItem(k);
    if (v !== null) old.push([k, v]);
  }
  const idbHasState = idb.getItem(MIGRATED_KEYS[0]) !== null;

  if (old.length > 0 && !idbHasState) {
    try {
      await idb.putMany(old);
    } catch (e) {
      idb.close();
      return { store: local, kind: 'localStorage', fallbackReason: `No se pudieron copiar los datos a IndexedDB (${describe(e)}).`, migrated: false };
    }
    // La copia quedó confirmada: recién ahora se borra la vieja (libera los 5 MB de localStorage).
    for (const [k] of old) local.removeItem(k);
    local.setItem(STORAGE_MARK_KEY, 'indexeddb');
    return { store: idb, kind: 'indexeddb', idb, migrated: true };
  }

  if (old.length > 0 && idbHasState) {
    // Ya hay datos en IndexedDB y además quedó algo en localStorage (una vez que IndexedDB no abrió y
    // se siguió vendiendo, o una pestaña con la versión vieja). Manda IndexedDB; lo de localStorage
    // se deja intacto para no perderlo y se puede descargar como respaldo desde Admin › Respaldo.
    local.setItem(STORAGE_MARK_KEY, 'indexeddb');
    return { store: idb, kind: 'indexeddb', idb, migrated: false, leftover: true };
  }

  local.setItem(STORAGE_MARK_KEY, 'indexeddb');
  return { store: idb, kind: 'indexeddb', idb, migrated: false };
}

/** Deja cambiar el almacenamiento detrás de `LocalRepository` después de crearlo (al terminar de abrir IndexedDB). */
export class SwitchableStore implements KeyValueStore {
  constructor(private inner: KeyValueStore) {}
  use(store: KeyValueStore) {
    this.inner = store;
  }
  get current(): KeyValueStore {
    return this.inner;
  }
  getItem(k: string) {
    return this.inner.getItem(k);
  }
  setItem(k: string, v: string) {
    this.inner.setItem(k, v);
  }
  removeItem(k: string) {
    this.inner.removeItem?.(k);
  }
  /** Solo existen si el almacenamiento de adentro los tiene (IndexedDB sí, localStorage no). */
  get writeMany(): KeyValueStore['writeMany'] {
    const inner = this.inner;
    return inner.writeMany ? (puts, removes) => inner.writeMany!(puts, removes) : undefined;
  }
  get keys(): KeyValueStore['keys'] {
    const inner = this.inner;
    return inner.keys ? () => inner.keys!() : undefined;
  }
}
