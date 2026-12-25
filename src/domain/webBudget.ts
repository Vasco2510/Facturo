/**
 * Presupuesto de créditos de los buscadores web y caché larga de sus respuestas (bloque 239). Pedido de V45C0: usar
 * Tavily en el plan «pay as you go» (1.500 créditos gratis al mes, luego US$ 0,008 cada uno) **sin pasar nunca de lo
 * gratis**, y aprovechar mejor cada búsqueda.
 *
 * - **Tope por buscador** (`WEB_CAPS`), siempre por debajo de su cuota gratis, con margen.
 * - **A ritmo**: en el día d de un mes de D días se puede haber gastado como mucho `tope × d / D` + un 10 % de holgura;
 *   lo que no se usó un día queda para los siguientes. Así un pico (o un abuso) no se come el mes en una semana.
 * - **Si no hay certeza, no se gasta**: si el contador no responde, ese buscador se salta (se pasa al siguiente o a
 *   solo tiendas). Nunca se paga por un error.
 * - **Caché larga**: lo que dijo la web de un producto se reusa 7 días (3 si no encontró nada); las tiendas, que son
 *   gratis, siguen frescas con la caché de 24 h de `apiGuard`.
 *
 * El contador y la caché viven en un Durable Object en Cloudflare (`worker/preciosStore.ts`, exacto y persistente) y en
 * memoria en el servidor de Vite. Los meses son de Lima (UTC−5, sin horario de verano).
 */
import type { LivePrice } from './livePrices';
import { foldText } from './search';
import type { WebProviderId } from './webSearch';

export interface WebCap {
  /** Créditos que se permiten por mes (de Lima). */
  monthly: number;
  /** Tope de por vida si el plan gratis no se renueva (Serper regala 2.500 una sola vez). */
  total?: number;
}

/** Topes, con margen bajo cada cuota gratis (1 crédito ≈ 1 búsqueda). */
export const WEB_CAPS: Readonly<Record<WebProviderId, WebCap>> = {
  tavily: { monthly: 1_400 }, // 1.500 gratis al mes en «pay as you go»
  serper: { monthly: 200, total: 2_400 }, // 2.500 gratis una sola vez
  brave: { monthly: 900 }, // US$ 5 al mes ≈ 1.000
  serpapi: { monthly: 230 }, // 250 al mes
};

/** Holgura sobre el ritmo del mes (fracción del tope). */
export const WEB_BURST = 0.1;
export const WEB_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
export const WEB_EMPTY_CACHE_MS = 3 * 24 * 60 * 60 * 1000;

const LIMA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** «2026-12» del mes de Lima en ese instante. */
export function limaMonth(now: number): string {
  const d = new Date(now - LIMA_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Fracción del mes de Lima que ya pasó (0 al empezar, 1 al terminar). */
export function monthProgress(now: number): number {
  const d = new Date(now - LIMA_OFFSET_MS);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return (d.getTime() - start) / (end - start);
}

/** Cuántos créditos se pueden haber gastado a esta altura del mes. */
export function pacedLimit(monthly: number, now: number): number {
  return Math.min(monthly, Math.ceil(monthly * monthProgress(now)) + Math.ceil(monthly * WEB_BURST));
}

/** Almacén de contadores (el Durable Object o un Map). */
export interface CounterStore {
  get(key: string): Promise<number | undefined>;
  put(key: string, value: number): Promise<void>;
}

export const usageKey = (id: WebProviderId, now: number): string => `uso:${id}:${limaMonth(now)}`;
const totalKey = (id: WebProviderId): string => `uso:${id}:total`;

/** Reserva un crédito si cabe en el tope y el ritmo. true = se puede consultar (y ya quedó contado). */
export async function takeCredit(store: CounterStore, id: WebProviderId, now: number, caps: Readonly<Record<string, WebCap>> = WEB_CAPS): Promise<boolean> {
  const cap = caps[id];
  if (!cap) return false;
  const month = usageKey(id, now);
  const used = (await store.get(month)) ?? 0;
  if (used >= pacedLimit(cap.monthly, now)) return false;
  if (cap.total !== undefined) {
    const total = (await store.get(totalKey(id))) ?? 0;
    if (total >= cap.total) return false;
    await store.put(totalKey(id), total + 1);
  }
  await store.put(month, used + 1);
  return true;
}

/** Uso del mes por buscador (para mostrar o revisar). */
export async function monthUsage(store: CounterStore, now: number, caps: Readonly<Record<string, WebCap>> = WEB_CAPS): Promise<Record<string, { used: number; cap: number; pacedNow: number }>> {
  const out: Record<string, { used: number; cap: number; pacedNow: number }> = {};
  for (const [id, cap] of Object.entries(caps)) {
    out[id] = { used: (await store.get(usageKey(id as WebProviderId, now))) ?? 0, cap: cap.monthly, pacedNow: pacedLimit(cap.monthly, now) };
  }
  return out;
}

/** El presupuesto tal como lo usa la búsqueda web. Si `take` lanza, se trata como «no». */
export interface WebBudget {
  take(id: WebProviderId, now: number): Promise<boolean>;
}

/** Lo que dijo la web de un producto. */
export interface WebCacheEntry {
  at: number;
  prices: LivePrice[];
  via?: string;
}

export interface WebCache {
  get(key: string): Promise<WebCacheEntry | undefined>;
  put(key: string, entry: WebCacheEntry): Promise<void>;
}

/** La misma búsqueda con otras mayúsculas, tildes o espacios usa la misma entrada. */
export function webCacheKey(q: string): string {
  return `web:${foldText(q).replace(/\s+/g, ' ').trim()}`;
}

/** ¿Sigue valiendo? 7 días si encontró precios, 3 si no encontró nada. */
export function webEntryFresh(entry: WebCacheEntry, now: number): boolean {
  const ttl = entry.prices.length ? WEB_CACHE_MS : WEB_EMPTY_CACHE_MS;
  return now - entry.at >= 0 && now - entry.at < ttl;
}

/** Versión en memoria (servidor de Vite y pruebas). */
export function memoryCounters(): CounterStore & { data: Map<string, number> } {
  const data = new Map<string, number>();
  return { data, get: async (k) => data.get(k), put: async (k, v) => void data.set(k, v) };
}

export function memoryWebStore(maxEntries = 2_000): { budget: WebBudget; cache: WebCache } {
  const counters = memoryCounters();
  const entries = new Map<string, WebCacheEntry>();
  return {
    budget: { take: (id, now) => takeCredit(counters, id, now) },
    cache: {
      get: async (k) => entries.get(k),
      put: async (k, e) => {
        if (entries.size >= maxEntries) entries.clear();
        entries.set(k, e);
      },
    },
  };
}
