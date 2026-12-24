/**
 * Precio de mercado del producto que no tienes (bloque 232): al escanear un código que no está registrado se consulta
 * en vivo Plaza Vea, Metro y Wong (VTEX: por código y, si no aparece, por «nombre + presentación») y Tottus (por
 * nombre), todas a la vez, y se devuelve lo antes posible.
 *
 * Las tiendas no aceptan llamadas del navegador (CORS), así que esto corre en el servidor: el Worker de Cloudflare
 * (`worker/index.ts`) en producción y el servidor de Vite en desarrollo, los dos con `createLiveHandler`. Igual que el
 * recolector (bloque 227): respeta `robots.txt`, se identifica con `MARKET_AGENT` y no insiste. Cada tienda tiene
 * `LIVE_TIMEOUT_MS` en total; la que tarda más queda como «no respondió» y no frena a las demás.
 *
 * Solo sale de la app un código EAN/UPC real (nunca los internos 200…) y el nombre sugerido del producto.
 */
import { formatPEN } from './money';
import { foldText } from './search';
import { storeLabel } from './marketCompare';
import {
  MARKET_AGENT,
  MARKET_STORES,
  MIN_NAME_SCORE,
  cleanMarketPrice,
  contentOf,
  nameScore,
  parseTottus,
  parseVtex,
  robotsAllows,
  searchableBarcode,
  tottusSearchPath,
  vtexSearchPath,
  type MarketPrice,
  type MarketStore,
  type MarketStoreId,
} from './marketPrices';

/** Tiempo máximo por tienda (todas sus consultas juntas). */
export const LIVE_TIMEOUT_MS = 4_000;
/** Una respuesta completa se reusa este tiempo (otra persona que escanea lo mismo no vuelve a consultar). */
export const LIVE_CACHE_MS = 6 * 60 * 60 * 1000;
/** robots.txt se vuelve a leer una vez al día. */
export const ROBOTS_CACHE_MS = 24 * 60 * 60 * 1000;
/** Largo máximo del texto de búsqueda. */
export const MAX_LIVE_QUERY = 120;

export interface LiveQuery {
  ean: string;
  /** «Chocolate Sublime 30 g»: para buscar por nombre. Vacío = solo por código. */
  q: string;
}

/** Lee `?ean=…&q=…`. El código es obligatorio y debe ser un EAN/UPC real. */
export function readLiveQuery(params: URLSearchParams): LiveQuery | { error: string } {
  const ean = (params.get('ean') ?? '').trim();
  if (!searchableBarcode(ean)) return { error: 'Falta un código de barras EAN/UPC válido.' };
  const q = (params.get('q') ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LIVE_QUERY);
  return { ean, q: /[a-zA-ZÀ-ÿ]{2}/.test(q) ? q : '' };
}

/** Texto de búsqueda a partir de la sugerencia del catálogo: nombre + marca + presentación, sin repetir. */
export function liveQueryText(info: { name: string; brand?: string; content?: string }): string {
  const parts = [info.name.trim()];
  const low = () => parts.join(' ').toLowerCase();
  if (info.brand?.trim() && !low().includes(info.brand.trim().toLowerCase())) parts.push(info.brand.trim());
  if (info.content?.trim() && !contentOf(low())) parts.push(info.content.trim());
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LIVE_QUERY);
}

/**
 * Palabras que cambian el producto (sabor, versión): si la tienda dice una que nuestro nombre no dice, no es el mismo.
 * En la prueba real «Inca Kola 500 ml» caía en «Inca Kola sin Azúcar» y «Sublime Clásico» en «Sublime con Almendras».
 */
const VARIANT_WORDS = ['sin', 'light', 'zero', 'cero', 'diet', 'integral', 'almendra', 'almendras', 'mani', 'bitter', 'blanco', 'fresa', 'vainilla', 'menta', 'limon', 'naranja', 'durazno', 'cafe', 'capuccino', 'coco', 'picante', 'ajo', 'queso'];

export function variantClash(ours: string, theirs: string): boolean {
  const words = (t: string) => new Set(foldText(t).replace(/[^a-z0-9]+/g, ' ').split(' '));
  const a = words(ours);
  const b = words(theirs);
  return VARIANT_WORDS.some((w) => b.has(w) && !a.has(w));
}

/** Búsqueda por texto en VTEX (los 10 primeros). */
export function vtexTextPath(q: string): string {
  return `/api/catalog_system/pub/products/search/?ft=${encodeURIComponent(q)}&_from=0&_to=9`;
}

/**
 * De una búsqueda por texto de VTEX, el producto más parecido a `q` (si llega a `MIN_NAME_SCORE` y, cuando `q` dice
 * la presentación, es la misma). El precio se lee igual que por código.
 */
export function parseVtexByName(json: unknown, store: MarketStoreId, q: string, barcode: string, at: string): MarketPrice | null {
  if (!Array.isArray(json)) return null;
  const want = contentOf(q);
  let best: MarketPrice | null = null;
  for (const p of json as { productName?: unknown; brand?: unknown; items?: unknown }[]) {
    if (typeof p?.productName !== 'string' || !Array.isArray(p.items)) continue;
    const got = contentOf(p.productName);
    if (want && (!got || got.unit !== want.unit || got.amount !== want.amount)) continue;
    if (variantClash(q, p.productName)) continue;
    const score = nameScore(q, `${p.productName} ${typeof p.brand === 'string' ? p.brand : ''}`);
    if (score < MIN_NAME_SCORE || (best && score <= (best.score ?? 0))) continue;
    const ean = (p.items as { ean?: unknown }[]).map((i) => i?.ean).find((e): e is string => typeof e === 'string' && e.length > 0);
    if (!ean) continue;
    const priced = parseVtex([p], store, ean, at)[0];
    if (priced) best = { ...priced, barcode, match: 'nombre', score };
  }
  return best;
}

export interface LiveAnswer {
  ean: string;
  query: string;
  at: string;
  /** Lo encontrado, del más barato al más caro. */
  results: MarketPrice[];
  /** Respondieron pero no lo tienen (o robots.txt no deja buscarlo). */
  notFound: MarketStoreId[];
  /** No respondieron a tiempo o fallaron. */
  failed: MarketStoreId[];
}

type Robots = { status: number; text: string } | null;

export interface LiveDeps {
  fetch: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;
  now?: () => number;
  timeoutMs?: number;
  /** robots.txt ya leídos (se comparte entre consultas del mismo servidor). */
  robots?: Map<MarketStoreId, { at: number; value: Robots }>;
  stores?: readonly MarketStore[];
}

const HEADERS = { 'user-agent': MARKET_AGENT, accept: 'application/json, text/plain;q=0.8' };

/** GET con el tiempo que le queda a la tienda; null = no respondió (red, tiempo o 5xx). */
async function get(deps: LiveDeps, url: string, deadline: number): Promise<{ status: number; text: string } | null> {
  const now = deps.now ?? Date.now;
  const left = deadline - now();
  if (left <= 0) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), left);
  try {
    const res = await deps.fetch(url, { headers: HEADERS, signal: ctrl.signal });
    const text = await res.text();
    return res.status >= 500 ? null : { status: res.status, text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function robotsFor(store: MarketStore, deps: LiveDeps, deadline: number): Promise<Robots> {
  const now = (deps.now ?? Date.now)();
  const hit = deps.robots?.get(store.id);
  if (hit && now - hit.at < ROBOTS_CACHE_MS) return hit.value;
  const value = await get(deps, `${store.base}/robots.txt`, deadline);
  // Un robots.txt que no respondió no se guarda: se vuelve a intentar en la próxima consulta.
  if (value) deps.robots?.set(store.id, { at: now, value });
  return value;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Una tienda: precio encontrado, «no lo tiene» o «no respondió». */
async function searchStore(store: MarketStore, query: LiveQuery, deps: LiveDeps, at: string): Promise<MarketPrice | 'no' | 'fallo'> {
  const deadline = (deps.now ?? Date.now)() + (deps.timeoutMs ?? LIVE_TIMEOUT_MS);
  const robots = await robotsFor(store, deps, deadline);
  if (!robots) return 'fallo';
  let failed = false;
  const ask = async (path: string): Promise<unknown> => {
    if (!robotsAllows(robots, path)) return null;
    const r = await get(deps, store.base + path, deadline);
    if (!r) {
      failed = true;
      return null;
    }
    return r.status >= 200 && r.status < 300 ? parseJson(r.text) : null;
  };
  if (store.kind === 'vtex') {
    const byCode = parseVtex(await ask(vtexSearchPath(query.ean)), store.id, query.ean, at)[0];
    if (byCode) return byCode;
    if (query.q) {
      const byName = parseVtexByName(await ask(vtexTextPath(query.q)), store.id, query.q, query.ean, at);
      if (byName) return byName;
    }
  } else if (query.q) {
    const raw = (await ask(tottusSearchPath(query.q))) as { data?: { results?: { displayName?: unknown }[] } } | null;
    const results = Array.isArray(raw?.data?.results) ? raw.data.results.filter((r) => typeof r?.displayName === 'string' && !variantClash(query.q, r.displayName)) : null;
    const byName = parseTottus(results ? { data: { results } } : null, query.ean, query.q, at, { needContent: false });
    if (byName) return byName;
  }
  return failed ? 'fallo' : 'no';
}

/** Consulta todas las tiendas a la vez. Nunca lanza. */
export async function lookupLivePrices(query: LiveQuery, deps: LiveDeps): Promise<LiveAnswer> {
  const at = new Date((deps.now ?? Date.now)()).toISOString();
  const stores = deps.stores ?? MARKET_STORES;
  const got = await Promise.all(stores.map((s) => searchStore(s, query, deps, at).catch(() => 'fallo' as const)));
  const answer: LiveAnswer = { ean: query.ean, query: query.q, at, results: [], notFound: [], failed: [] };
  got.forEach((g, i) => {
    if (g === 'no') answer.notFound.push(stores[i].id);
    else if (g === 'fallo') answer.failed.push(stores[i].id);
    else answer.results.push(g);
  });
  answer.results.sort((a, b) => a.priceCents - b.priceCents);
  return answer;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' },
  });

/**
 * El manejador de `GET /api/precios?ean=…&q=…` (Worker y servidor de Vite). Guarda en memoria las respuestas en las
 * que respondieron todas las tiendas, `LIVE_CACHE_MS`.
 */
export function createLiveHandler(deps: LiveDeps): (request: Request) => Promise<Response> {
  const cache = new Map<string, { at: number; answer: LiveAnswer }>();
  const robots = deps.robots ?? new Map();
  const full = { ...deps, robots };
  return async (request) => {
    if (request.method !== 'GET') return json({ error: 'Solo GET.' }, 405);
    const query = readLiveQuery(new URL(request.url).searchParams);
    if ('error' in query) return json(query, 400);
    const now = (deps.now ?? Date.now)();
    const key = `${query.ean}|${query.q.toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && now - hit.at < LIVE_CACHE_MS) return json(hit.answer);
    const answer = await lookupLivePrices(query, full);
    if (!answer.failed.length) {
      if (cache.size > 500) cache.clear();
      cache.set(key, { at: now, answer });
    }
    return json(answer);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Lado de la app

const STORE_IDS = new Set<string>(MARKET_STORES.map((s) => s.id));
const storeList = (v: unknown): MarketStoreId[] => (Array.isArray(v) ? v.filter((x): x is MarketStoreId => typeof x === 'string' && STORE_IDS.has(x)) : []);

/** Valida la respuesta del servidor (puede venir de una versión vieja o rota): null si no se entiende. */
export function readLiveAnswer(v: unknown): LiveAnswer | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.ean !== 'string' || !Array.isArray(o.results) || typeof o.at !== 'string') return null;
  const results = o.results.map(cleanMarketPrice).filter((p): p is MarketPrice => p !== null).sort((a, b) => a.priceCents - b.priceCents);
  return { ean: o.ean, query: typeof o.query === 'string' ? o.query : '', at: o.at, results, notFound: storeList(o.notFound), failed: storeList(o.failed) };
}

/** «Tottus S/ 2.10 · Plaza Vea S/ 2.30 (oferta)». */
export function livePricesText(results: readonly MarketPrice[]): string {
  return results.map((p) => `${storeLabel(p.store)} ${formatPEN(p.priceCents)}${p.offer ? ' (oferta)' : ''}`).join(' · ');
}

/** Lo que dice la pantalla: el título y una línea por estado. */
export function liveSummaryText(answer: LiveAnswer, title: string): string {
  if (answer.results.length) return `${title} — ${livePricesText(answer.results)}`;
  if (answer.failed.length && !answer.notFound.length) return `${title} — las tiendas no respondieron a tiempo.`;
  return `${title} — no lo encontramos en Plaza Vea, Metro, Wong ni Tottus.`;
}

/** Precio más bajo, más alto y promedio de lo encontrado (para decidir a cuánto venderlo). */
export function liveRange(results: readonly MarketPrice[]): { min: number; max: number; avg: number } | null {
  if (!results.length) return null;
  const ps = results.map((r) => r.priceCents);
  return { min: Math.min(...ps), max: Math.max(...ps), avg: Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) };
}
