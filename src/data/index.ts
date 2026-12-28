import { IdbStore, SwitchableStore, openStorage, type IdbFactoryLike, type OpenedStorage, type StorageKind } from './idbStore';
import { LocalRepository, MemoryStore } from './localRepository';
import { createDemoClock } from './demoClock';
import type { PosRepository } from './repository';
import { PhotoCache } from '../domain/photoCache';
import { STORAGE_LIMIT_CHARS, usedChars } from './storageUsage';
import { resolveBackend, type BackendChoice } from './backend';
import type { CloudClient } from './cloudAuth';
import { SupabaseRepository } from './supabaseRepository';
import { makeCloudUploadPort } from './cloudUploadPort';
import type { UploadPort } from './cloudUpload';

// Arranca sobre localStorage; `initData()` lo cambia a IndexedDB antes de mostrar la app (bloque 44).
const switchable = new SwitchableStore(window.localStorage);

/**
 * Modo demo (bloque 218): `npm run demo` / `npm run build:demo` (modo de Vite «demo»). Una bodega ficticia con 2 meses
 * de historia que vive solo en memoria: nunca lee ni escribe lo guardado en este navegador y nunca usa la nube.
 */
export const demoMode = import.meta.env.MODE === 'demo';
const demoClock = createDemoClock();
const demoStore = new MemoryStore();

/** Backend local. Respaldo y restauración solo existen aquí. */
export const localRepo = demoMode ? new LocalRepository(demoStore, { now: demoClock.now }) : new LocalRepository(switchable);

/**
 * Backend elegido con VITE_BACKEND (bloque 173): `local` (por defecto, sin variables) o `supabase`. Con Supabase, la
 * app pide correo y contraseña antes del PIN (CloudGate en main.tsx); los datos pasan a la nube con
 * SupabaseRepository (bloques 174 a 176): con backend supabase, `repo` es la nube; con local, el navegador.
 */
export const backend: BackendChoice = demoMode ? { kind: 'local' } : resolveBackend(import.meta.env);

/**
 * Datos en la nube: el `PosRepository` completo (174: negocio, apariencia y catálogo; 175: caja; 176: inventario,
 * compras, equipo, PIN y bitácora). Solo existe con backend supabase, y entonces es `repo`.
 */
export const cloudRepo: SupabaseRepository | null =
  backend.kind === 'supabase'
    ? (() => {
        const config = backend.config;
        return new SupabaseRepository(async () => {
          const { getSupabase, asCloudDb } = await import('./supabaseClient');
          return asCloudDb(await getSupabase(config));
        });
      })()
    : null;

/**
 * Punto único para elegir el repositorio (bloque 176): la nube con VITE_BACKEND=supabase, el navegador sin ella. Con la
 * nube, el respaldo y la restauración de Vitrina › Respaldo siguen trabajando sobre los datos de este equipo
 * (`localRepo`); desde el bloque 177 ahí mismo se suben a la nube (`cloudUploader`).
 */
export const repo: PosRepository = cloudRepo ?? localRepo;

/** Dónde guarda Vitrina › Registrar (bloque 183). Desde el bloque 176 es siempre `repo` (la nube con backend supabase). */
export const catalogRepo: PosRepository = repo;
/** La recepción con vencimiento existe en los dos backends (en la nube desde el bloque 176). */
export const catalogCanReceive = true;

/** Cliente de la nube, solo con backend supabase (supabase-js se descarga aquí, en un archivo aparte). */
export async function cloudClient(): Promise<CloudClient | null> {
  if (backend.kind !== 'supabase') return null;
  const { getSupabase, asCloudClient } = await import('./supabaseClient');
  return asCloudClient(await getSupabase(backend.config));
}

/** Acceso abierto (bloque 245): solo existe en la nube. */
export const openAccess: { get(): Promise<boolean>; set(on: boolean): Promise<boolean> } | null = cloudRepo
  ? { get: () => cloudRepo.getOpenAccess(), set: (on) => cloudRepo.setOpenAccess(on) }
  : null;

/** La carga de datos del equipo a la nube (bloque 177): solo con backend supabase. */
export function cloudUploader(): UploadPort | null {
  if (backend.kind !== 'supabase' || !cloudRepo) return null;
  const config = backend.config;
  return makeCloudUploadPort(async () => {
    const { getSupabase, asCloudDb } = await import('./supabaseClient');
    return asCloudDb(await getSupabase(config));
  }, cloudRepo);
}

/** Fotos de productos ya leídas (bloque 121): la Caja las pide de a una y quedan en memoria. */
export const productPhotos = new PhotoCache((id) => repo.getProductPhoto(id));

let opened: OpenedStorage = { store: window.localStorage, kind: 'localStorage', migrated: false };
let quotaBytes = STORAGE_LIMIT_CHARS;

/** Abre IndexedDB (con migración desde localStorage) y lo pone detrás de `localRepo`. Nunca rechaza. */
export async function initData(): Promise<OpenedStorage> {
  if (demoMode) {
    const { loadDemoData } = await import('./demo');
    await loadDemoData(localRepo, demoClock);
    opened = { store: demoStore, kind: 'localStorage', migrated: false, fallbackReason: 'Demo: los datos viven solo en memoria y se borran al recargar.' };
    return opened;
  }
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

/**
 * Dónde guardar copias del dispositivo que no son datos del negocio (bloque 188: el catálogo base, ~2 MB). Solo con
 * IndexedDB: en localStorage no hay espacio de sobra y la copia queda en memoria.
 */
export function deviceCacheStore(): Pick<IdbStore, 'getItem' | 'setItem'> | null {
  return opened.kind === 'indexeddb' ? switchable : null;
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
