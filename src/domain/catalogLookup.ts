/**
 * Escanear contra el catálogo base (bloque 188). Orden al escanear un código que la tienda no tiene:
 *   1. tus productos (lo resuelve la pantalla antes de llegar aquí);
 *   2. el **catálogo base** — primero la copia guardada en el celular (sirve sin internet), y si todavía no se bajó,
 *      la consulta a la base;
 *   3. la plantilla de bodega (`templateMatches`, con lo que se supo del producto);
 *   4. Open Food Facts en vivo, solo si está encendido en Configuración;
 *   5. a mano.
 *
 * La copia del celular se pone al día por cambios: se piden las filas con `updated_at` posterior a la última vista
 * (incluidas las ocultas, para sacarlas de la copia). Todo es puro: la parte del navegador está en `src/lookup/`.
 */
import { CATALOG_SOURCES, type CatalogBaseItem } from './catalogBase';
import type { LookupInfo, LookupOutcome, ProductLookup } from './productLookup';

/** Copia del catálogo base en el celular. */
export interface CatalogCache {
  /** Mayor `updated_at` visto: la próxima vez se piden solo los cambios posteriores. */
  since?: string;
  /** Cuándo se puso al día por última vez (ISO). */
  syncedAt?: string;
  /** Solo los visibles. */
  items: CatalogBaseItem[];
}

export const EMPTY_CATALOG_CACHE: CatalogCache = { items: [] };
export const CATALOG_CACHE_KEY = 'pos-app/catalog-base/v1';
/** Cada cuánto se piden los cambios (no hace falta más: el catálogo cambia poco). */
export const CATALOG_SYNC_EVERY_MS = 6 * 60 * 60 * 1000;

/** Junta los cambios con la copia: reemplaza por id, saca los ocultos y avanza `since`. */
export function mergeCatalogDelta(cache: CatalogCache, delta: readonly CatalogBaseItem[], now: string): CatalogCache {
  const byId = new Map(cache.items.map((i) => [i.id, i]));
  let since = cache.since;
  for (const d of delta) {
    if (d.hidden) byId.delete(d.id);
    else byId.set(d.id, d);
    if (d.updatedAt && (!since || d.updatedAt > since)) since = d.updatedAt;
  }
  return { ...(since ? { since } : {}), syncedAt: now, items: [...byId.values()] };
}

/** ¿Toca pedir cambios? Nunca bajada, o hace más de `every`. */
export function catalogNeedsSync(cache: CatalogCache, nowMs: number, every = CATALOG_SYNC_EVERY_MS): boolean {
  if (!cache.syncedAt) return true;
  const t = Date.parse(cache.syncedAt);
  return !Number.isFinite(t) || nowMs - t >= every;
}

/** Lee la copia guardada desconfiando: cualquier cosa rara = copia vacía (se vuelve a bajar). */
export function readCatalogCache(text: string | null | undefined): CatalogCache {
  if (!text) return EMPTY_CATALOG_CACHE;
  try {
    const raw = JSON.parse(text) as Partial<CatalogCache>;
    if (!raw || !Array.isArray(raw.items)) return EMPTY_CATALOG_CACHE;
    const items = raw.items.filter((i): i is CatalogBaseItem => !!i && typeof i.id === 'string' && typeof i.name === 'string' && !i.hidden);
    return {
      ...(typeof raw.since === 'string' ? { since: raw.since } : {}),
      ...(typeof raw.syncedAt === 'string' ? { syncedAt: raw.syncedAt } : {}),
      items,
    };
  } catch {
    return EMPTY_CATALOG_CACHE;
  }
}

/** Formas del mismo código: un UPC-A de 12 dígitos es el EAN-13 con un 0 adelante (y al revés). */
export function barcodeVariants(code: string): string[] {
  const c = code.trim();
  const out = [c];
  if (/^\d{12}$/.test(c)) out.push(`0${c}`);
  if (/^0\d{12}$/.test(c)) out.push(c.slice(1));
  return out;
}

/** Índice código → ítem (para buscar al instante en miles). */
export function catalogIndex(cache: CatalogCache): Map<string, CatalogBaseItem> {
  const m = new Map<string, CatalogBaseItem>();
  for (const i of cache.items) if (i.barcode && !i.hidden) m.set(i.barcode, i);
  return m;
}

export function findInCatalog(index: ReadonlyMap<string, CatalogBaseItem>, code: string): CatalogBaseItem | undefined {
  for (const v of barcodeVariants(code)) {
    const hit = index.get(v);
    if (hit) return hit;
  }
  return undefined;
}

const SOURCE_SITE: Partial<Record<CatalogBaseItem['source'], string>> = {
  off: 'https://world.openfoodfacts.org/product/',
  opf: 'https://world.openproductsfacts.org/product/',
  obf: 'https://world.openbeautyfacts.org/product/',
};

/** Ítem del catálogo base → ficha propuesta (la misma forma que la de Open Food Facts en vivo). */
export function infoFromCatalog(item: CatalogBaseItem, code: string): LookupInfo {
  const site = SOURCE_SITE[item.source];
  const label = CATALOG_SOURCES[item.source].label;
  return {
    code,
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    ...(item.content ? { content: item.content } : {}),
    ...(item.category ? { category: item.category } : {}),
    ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
    source: site ? label : `Catálogo base (${label.toLowerCase()})`,
    sourceUrl: site && item.sourceId ? `${site}${encodeURIComponent(item.sourceId)}` : '',
    // Lo corregido a mano o propio no se cita como de la base pública.
    credit: site && !item.edited ? CATALOG_SOURCES[item.source].credit ?? '' : '',
    ...(site ? { photoCredit: `Foto: ${label} (CC BY-SA)` } : {}),
  };
}

/** ¿Vale la pena buscar este código en el catálogo? (de 8 a 14 dígitos y no interno 20–29 de 13). */
export const isCatalogCode = (code: string): boolean => /^\d{8,14}$/.test(code) && !/^2\d{12}$/.test(code);

/** Lo que el buscador combinado necesita del catálogo. */
export interface CatalogSource {
  /** Búsqueda en la copia del celular (al instante). */
  local(code: string): CatalogBaseItem | undefined;
  /** ¿La copia del celular ya se bajó entera alguna vez? Si no, se consulta a la base. */
  ready(): boolean;
  /** Consulta a la base (nube); local: siempre null. */
  remote(code: string): Promise<CatalogBaseItem | null>;
}

/** Buscador del alta por escaneo: catálogo base y, si está encendido, la base pública en vivo. */
export interface ScanLookup {
  label(online: boolean): string;
  lookup(code: string, opts: { online: boolean }): Promise<LookupOutcome>;
}

export function createScanLookup(catalog: CatalogSource, online: ProductLookup): ScanLookup {
  return {
    label: (on) => (on ? `el catálogo base y ${online.label}` : 'el catálogo base'),
    async lookup(code, opts) {
      let failed = false;
      if (isCatalogCode(code)) {
        const hit = catalog.local(code);
        if (hit) return { status: 'found', info: infoFromCatalog(hit, code) };
        if (!catalog.ready()) {
          try {
            const r = await catalog.remote(code);
            if (r && !r.hidden) return { status: 'found', info: infoFromCatalog(r, code) };
          } catch {
            failed = true;
          }
        }
      }
      if (opts.online) return online.lookup(code);
      if (failed) return { status: 'unavailable', reason: 'Sin conexión y el catálogo base aún no está en este celular: completa la ficha a mano' };
      return { status: 'not_found' };
    },
  };
}
