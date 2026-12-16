import { IdbStore, SwitchableStore, openStorage, type IdbFactoryLike, type OpenedStorage, type StorageKind } from './idbStore';
import { LocalRepository } from './localRepository';
import type { PosRepository } from './repository';
import { PhotoCache } from '../domain/photoCache';
import { STORAGE_LIMIT_CHARS, usedChars } from './storageUsage';

// Arranca sobre localStorage; `initData()` lo cambia a IndexedDB antes de mostrar la app (bloque 44).
const switchable = new SwitchableStore(window.localStorage);

/** Backend local. Respaldo y restauración solo existen aquí. */
export const localRepo = new LocalRepository(switchable);

/** Punto único para elegir el backend. Cambiar aquí a SupabaseRepository cuando exista (ver BACKLOG). */
export const repo: PosRepository = localRepo;

/** Fotos de productos ya leídas (bloque 121): la Caja las pide de a una y quedan en memoria. */
export const productPhotos = new PhotoCache((id) => repo.getProductPhoto(id));

let opened: OpenedStorage = { store: window.localStorage, kind: 'localStorage', migrated: false };
let quotaBytes = STORAGE_LIMIT_CHARS;

/** Abre IndexedDB (con migración desde localStorage) y lo pone detrás de `localRepo`. Nunca rechaza. */
export async function initData(): Promise<OpenedStorage> {
  const factory = (globalThis as { indexedDB?: unknown }).indexedDB as IdbFactoryLike | undefined;
  try {
    opened = await openStorage(factory, window.localStorage);
  } catch (e) {
    opened = { store: window.localStorage, kind: 'localStorage', migrated: false, fallbackReason: String(e) };
  }
  switchable.use(opened.store);
  if (opened.kind === 'indexeddb') {
    quotaBytes = 500_000_000; // tope prudente si el navegador no dice cuánto da
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota) quotaBytes = est.quota;
    } catch {
      /* sin estimación */
    }
  }
  return opened;
}

export function storageInfo(): OpenedStorage {
  return opened;
}

export function storageKind(): StorageKind {
  return opened.kind;
}

export function idbStore(): IdbStore | undefined {
  return opened.idb;
}

/** Uso del espacio donde viven los datos: caracteres usados, del estado y de la copia para deshacer, y el tope. */
export function dataUsage(): { total: number; stateChars: number; undoChars: number; limit: number } {
  const u = opened.idb ? opened.idb.usedChars() : usedChars(window.localStorage);
  return {
    total: u.total,
    // El estado puede estar en varias claves (ventas y movimientos por mes, bloque 53).
    stateChars: Object.entries(u.byKey).reduce((n, [k, c]) => (k === 'pos-app/state/v1' || k.startsWith('pos-app/state/v1/') ? n + c : n), 0),
    undoChars: u.byKey['pos-app/state/before-restore'] ?? 0,
    // IndexedDB cuenta en bytes y el texto de la app es casi todo ASCII: 1 carácter ≈ 1 byte.
    limit: opened.kind === 'indexeddb' ? quotaBytes : STORAGE_LIMIT_CHARS,
  };
}

/** Espera a que lo último quede guardado (antes de recargar la página tras restaurar). */
export async function flushData(): Promise<void> {
  await opened.idb?.flush();
}
