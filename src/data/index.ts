import { IdbStore, SwitchableStore, openStorage, type IdbFactoryLike, type OpenedStorage, type StorageKind } from './idbStore';
import { LocalRepository } from './localRepository';
import type { PosRepository } from './repository';
import { PhotoCache } from '../domain/photoCache';
import { STORAGE_LIMIT_CHARS, usedChars } from './storageUsage';
import { resolveBackend, type BackendChoice } from './backend';
import type { CloudClient } from './cloudAuth';
import { SupabaseRepository } from './supabaseRepository';

// Arranca sobre localStorage; `initData()` lo cambia a IndexedDB antes de mostrar la app (bloque 44).
const switchable = new SwitchableStore(window.localStorage);

/** Backend local. Respaldo y restauración solo existen aquí. */
export const localRepo = new LocalRepository(switchable);

/**
 * Backend elegido con VITE_BACKEND (bloque 173): `local` (por defecto, sin variables) o `supabase`. Con Supabase, la
 * app pide correo y contraseña antes del PIN (CloudGate en main.tsx); los datos pasan a la nube con
 * SupabaseRepository (bloques 174 a 176; 174 y 175 hechos). Hasta entonces `repo` sigue siendo el local con los dos backends.
 */
export const backend: BackendChoice = resolveBackend(import.meta.env);

/**
 * Datos en la nube (bloque 174: negocio, apariencia y catálogo; 175: caja con ventas, turnos, efectivo y fiado; inventario, compras y equipo en 176).
 * Solo existe con backend supabase. Todavía NO es `repo`: sin usuarios, PIN, ventas ni turnos en la nube nadie podría
 * entrar ni vender. Cuando el bloque 176 complete el contrato, `repo` pasa a ser este con backend supabase.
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

/** Punto único para elegir el repositorio (hoy el local con los dos backends; ver `cloudRepo`). */
export const repo: PosRepository = localRepo;

/**
 * Dónde guarda Vitrina › Registrar (bloque 183): con backend supabase, directo en la nube (`cloudRepo`, el catálogo ya
 * funciona ahí) aunque `repo` siga local; así el dueño puebla la base desde el celular. Con backend local, `repo`.
 */
export const catalogRepo: PosRepository = cloudRepo ?? repo;
/** La recepción con vencimiento existe en el backend de `catalogRepo` (en la nube llega con el bloque 176). */
export const catalogCanReceive = cloudRepo == null;

/** Cliente de la nube, solo con backend supabase (supabase-js se descarga aquí, en un archivo aparte). */
export async function cloudClient(): Promise<CloudClient | null> {
  if (backend.kind !== 'supabase') return null;
  const { getSupabase, asCloudClient } = await import('./supabaseClient');
  return asCloudClient(await getSupabase(backend.config));
}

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
