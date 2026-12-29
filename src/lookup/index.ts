import { readLiveAnswer, type LiveAnswer } from '../domain/livePrices';
import { createOffLookup, isOffImageUrl, type ProductLookup } from '../domain/productLookup';
import {
  CATALOG_CACHE_KEY,
  EMPTY_CATALOG_CACHE,
  catalogIndex,
  catalogNeedsSync,
  createScanLookup,
  findInCatalog,
  mergeCatalogDelta,
  readCatalogCache,
  type CatalogCache,
  type ScanLookup,
} from '../domain/catalogLookup';
import { CATALOG_SOURCES, type CatalogBaseItem } from '../domain/catalogBase';
import { buildNameIndex, candidateFromCatalog, candidateFromPantry, type NameCandidate, type NameIndex } from '../domain/nameSuggest';
import { PANTRY_TEMPLATE } from '../domain/pantryTemplate';
import { backend, deviceCacheStore, repo } from '../data';
import { resizeProductPhoto } from '../settings/resizeLogo';

/** Adaptador de la base pública de productos (Open Food Facts). Solo se usa si Configuración lo enciende. */
export const productLookup: ProductLookup = createOffLookup();

// ---------------------------------------------------------------------------------------------------------------
// Catálogo base en el celular (bloque 188)

let cache: CatalogCache = EMPTY_CATALOG_CACHE;
let index = new Map<string, CatalogBaseItem>();
let loaded = false;
let syncing: Promise<number> | null = null;

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    cache = readCatalogCache(deviceCacheStore()?.getItem(CATALOG_CACHE_KEY));
  } catch {
    cache = EMPTY_CATALOG_CACHE;
  }
  index = catalogIndex(cache);
}

/** Productos del catálogo base que hay en este celular. */
export function catalogBaseCount(): number {
  load();
  return cache.items.length;
}

/**
 * Pone al día la copia del celular pidiendo solo los cambios desde la última vez (cada pocas horas, o ya con `force`).
 * Solo con la nube; sin conexión no hace nada y se reintenta después. Devuelve cuántos ítems hay en la copia.
 */
export function syncCatalogBase(force = false): Promise<number> {
  load();
  if (backend.kind !== 'supabase') return Promise.resolve(cache.items.length);
  if (syncing) return syncing;
  if (!force && !catalogNeedsSync(cache, Date.now())) return Promise.resolve(cache.items.length);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(cache.items.length);
  syncing = (async () => {
    try {
      const delta = await repo.listCatalogBase(cache.since);
      cache = mergeCatalogDelta(cache, delta, new Date().toISOString());
      index = catalogIndex(cache);
      try {
        deviceCacheStore()?.setItem(CATALOG_CACHE_KEY, JSON.stringify(cache));
      } catch {
        /* sin espacio: la copia queda en memoria por esta sesión */
      }
    } catch {
      /* sin red o sin permiso: se reintenta la próxima vez */
    } finally {
      syncing = null;
    }
    return cache.items.length;
  })();
  return syncing;
}

// Bloque 264: sugerencias del nombre mientras se escribe (catálogo base del celular + plantilla de bodega).
let names: { from: CatalogCache; index: NameIndex } | null = null;

/** Índice de nombres para sugerir; se rehace solo cuando cambió la copia del catálogo base. */
export function nameIndex(): NameIndex {
  load();
  if (!names || names.from !== cache) {
    const fromCatalog = cache.items.map((i) => candidateFromCatalog(i, CATALOG_SOURCES[i.source].label)).filter((c): c is NameCandidate => !!c);
    names = { from: cache, index: buildNameIndex([...PANTRY_TEMPLATE.map(candidateFromPantry), ...fromCatalog]) };
  }
  return names.index;
}

const combined = createScanLookup(
  {
    local: (code) => {
      load();
      return findInCatalog(index, code);
    },
    ready: () => {
      load();
      return !!cache.syncedAt;
    },
    remote: (code) => (backend.kind === 'supabase' ? repo.findCatalogBase(code) : Promise.resolve(null)),
  },
  productLookup,
);

/** Buscador del alta por escaneo: catálogo base (y de paso lo pone al día) y, si está encendida, la base pública. */
export const scanLookup: ScanLookup = {
  label: combined.label,
  lookup(code, opts) {
    void syncCatalogBase();
    return combined.lookup(code, opts);
  },
};

/**
 * Baja la foto de la base pública y la deja del tamaño de las fotos de producto. Solo se llama cuando la persona
 * confirma («Traer la foto»); nunca sola.
 */
export async function downloadLookupPhoto(url: string): Promise<string> {
  if (!isOffImageUrl(url) && !/^https:\/\/images\.open(food|products|beauty)facts\.org\//.test(url)) throw new Error('La foto no viene de la base pública');
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo bajar la foto');
  const blob = await res.blob();
  return resizeProductPhoto(new File([blob], 'foto.jpg', { type: blob.type || 'image/jpeg' }));
}

/**
 * Precios de mercado en vivo de un código que no está registrado (bloque 232): pasa por `/api/precios` del mismo
 * servidor que sirve la app (Worker de Cloudflare o Vite). null = sin conexión, sin servidor o respuesta rara.
 */
export async function fetchLivePrices(ean: string, q: string, signal?: AbortSignal): Promise<LiveAnswer | null> {
  if (typeof fetch !== 'function' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LIVE_CLIENT_TIMEOUT_MS);
  signal?.addEventListener('abort', () => ctrl.abort());
  try {
    const res = await fetch(`/api/precios?${new URLSearchParams({ ean, q })}`, { signal: ctrl.signal });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    return readLiveAnswer(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Un poco más que el tope por tienda del servidor (`LIVE_TIMEOUT_MS`). */
const LIVE_CLIENT_TIMEOUT_MS = 6_000;
