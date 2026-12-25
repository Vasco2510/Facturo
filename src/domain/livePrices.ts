/**
 * Precio de mercado del producto que no tienes (bloques 232 y 235): al escanear un código que no está registrado se
 * consulta en vivo, todo a la vez:
 * - las tiendas con catálogo público (`LIVE_STORES`): Plaza Vea, Metro, Wong y Makro (VTEX: por código y, si no
 *   aparece, por «nombre + presentación») y Tottus (por nombre);
 * - y, si hay clave de algún buscador (`webKeys`: cadena Tavily → Serper → Brave → SerpApi, webSearch.ts), la web
 *   en general con «nombre + presentación + precio»:
 *   cualquier sitio que muestre el precio en soles (bodegas en línea, farmacias, otros supermercados…).
 *
 * Las tiendas no aceptan llamadas del navegador (CORS), así que esto corre en el servidor: el Worker de Cloudflare
 * (`worker/index.ts`) y el servidor de Vite, los dos con `createLiveHandler`. Con las tiendas, igual que el recolector
 * (bloque 227): respeta `robots.txt`, se identifica con `MARKET_AGENT` y no insiste. Cada fuente tiene
 * `LIVE_TIMEOUT_MS` en total; la que tarda más queda como «no respondió» y no frena a las demás.
 *
 * Solo sale de la app un código EAN/UPC real (nunca los internos 200…) y el nombre sugerido del producto.
 */
import { formatPEN } from './money';
import { foldText } from './search';
import {
  MARKET_AGENT,
  MARKET_STORES,
  MIN_NAME_SCORE,
  contentOf,
  nameScore,
  parseTottus,
  parseVtex,
  robotsAllows,
  searchableBarcode,
  tottusSearchPath,
  vtexSearchPath,
  type MarketPrice,
  type MarketStoreId,
} from './marketPrices';
import type { Cents } from './types';
import { webCacheKey, webEntryFresh, type WebBudget, type WebCache } from './webBudget';
import { activeProviders, outcomeOf, pauseProvider, type WebItem, type WebKeys, type WebPauses } from './webSearch';

/** Tiempo máximo por fuente (todas sus consultas juntas). */
export const LIVE_TIMEOUT_MS = 4_000;
/** Una respuesta completa se reusa este tiempo (otra persona que escanea lo mismo no vuelve a consultar). */
export const LIVE_CACHE_MS = 6 * 60 * 60 * 1000;
/** robots.txt se vuelve a leer una vez al día. */
export const ROBOTS_CACHE_MS = 24 * 60 * 60 * 1000;
/** Largo máximo del texto de búsqueda. */
export const MAX_LIVE_QUERY = 120;
/** Como mucho tantos sitios de la búsqueda web (uno por dominio). */
export const MAX_WEB_RESULTS = 4;

export interface LiveStore {
  id: string;
  label: string;
  base: string;
  kind: 'vtex' | 'tottus';
}

/** Tiendas que se consultan en vivo. Makro (bloque 235) da precio mayorista: sirve de referencia de costo. */
export const LIVE_STORES: readonly LiveStore[] = [
  ...MARKET_STORES,
  { id: 'makro', label: 'Makro', base: 'https://www.makro.plazavea.com.pe', kind: 'vtex' },
];

/** Un precio encontrado en vivo: de una tienda de la lista o de un sitio de la web. */
export interface LivePrice {
  /** Id de la tienda («plazavea») o el dominio del sitio («vivanda.com.pe»). */
  source: string;
  label: string;
  name: string;
  priceCents: Cents;
  regularCents: Cents;
  offer: boolean;
  url: string;
  /** codigo = el mismo EAN; nombre = por nombre en la tienda; web = lo que dice un sitio en la búsqueda. */
  match: 'codigo' | 'nombre' | 'web';
  score?: number;
}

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
 * Palabras que cambian el producto (sabor, versión): si la otra parte dice una que nuestro nombre no dice, no es el
 * mismo. En la prueba real «Inca Kola 500 ml» caía en «Inca Kola sin Azúcar» y «Sublime Clásico» en «con Almendras».
 */
const VARIANT_WORDS = ['sin', 'light', 'zero', 'cero', 'diet', 'integral', 'almendra', 'almendras', 'mani', 'bitter', 'blanco', 'fresa', 'vainilla', 'menta', 'limon', 'naranja', 'durazno', 'cafe', 'capuccino', 'coco', 'picante', 'ajo', 'queso'];

export function variantClash(ours: string, theirs: string): boolean {
  const words = (t: string) => new Set(foldText(t).replace(/[^a-z0-9]+/g, ' ').split(' '));
  const a = words(ours);
  const b = words(theirs);
  return VARIANT_WORDS.some((w) => b.has(w) && !a.has(w));
}

/** ¿Es el mismo producto por nombre? Parecido suficiente, sin variante distinta y, si ambos la dicen, misma presentación. */
function sameProduct(q: string, theirs: string, minScore: number): number | null {
  const want = contentOf(q);
  const got = contentOf(theirs);
  if (want && got && (got.unit !== want.unit || got.amount !== want.amount)) return null;
  if (variantClash(q, theirs)) return null;
  const score = nameScore(q, theirs);
  return score >= minScore ? score : null;
}

/** Búsqueda por texto en VTEX (los 10 primeros). */
export function vtexTextPath(q: string): string {
  return `/api/catalog_system/pub/products/search/?ft=${encodeURIComponent(q)}&_from=0&_to=9`;
}

/**
 * De una búsqueda por texto de VTEX, el producto más parecido a `q` (si llega a `MIN_NAME_SCORE` y, cuando `q` dice
 * la presentación, es la misma). El precio se lee igual que por código.
 */
export function parseVtexByName(json: unknown, store: string, q: string, barcode: string, at: string): MarketPrice | null {
  if (!Array.isArray(json)) return null;
  const want = contentOf(q);
  let best: MarketPrice | null = null;
  for (const p of json as { productName?: unknown; brand?: unknown; items?: unknown }[]) {
    if (typeof p?.productName !== 'string' || !Array.isArray(p.items)) continue;
    if (want && !contentOf(p.productName)) continue;
    const score = sameProduct(q, `${p.productName} ${typeof p.brand === 'string' ? p.brand : ''}`, MIN_NAME_SCORE);
    if (score === null || (best && score <= (best.score ?? 0))) continue;
    const ean = (p.items as { ean?: unknown }[]).map((i) => i?.ean).find((e): e is string => typeof e === 'string' && e.length > 0);
    if (!ean) continue;
    const priced = parseVtex([p], store as MarketStoreId, ean, at)[0];
    if (priced) best = { ...priced, barcode, match: 'nombre', score };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Búsqueda web (bloque 237: cadena de buscadores en webSearch.ts)

/** Dominios que ya se consultan directo (no se repiten desde la web). */
const DIRECT_HOSTS = LIVE_STORES.map((s) => new URL(s.base).hostname.replace(/^www\./, ''));

/**
 * «S/ 2.30», «S/.2,30», «S/ 12.90», «PEN 2.30» → céntimos; el primero que aparezca. No cuenta precios por kilo o por
 * litro («S/ 12.90 x kg», «S/ 3.50/L»): no son el precio del paquete.
 */
export function solesIn(text: string): Cents | null {
  const re = /(?:S\/\.?|PEN)\s?(\d{1,4}(?:[.,]\d{1,2})?)(?![\d.,])(\s*(?:x|\/|por)\s*(?:kg|kilo|lt|litro|l|100\s?g)\b)?/gi;
  for (const m of text.matchAll(re)) {
    if (m[2]) continue;
    const n = Number(m[1].replace(',', '.'));
    if (Number.isFinite(n) && n > 0 && n < 100_000) return Math.round(n * 100);
  }
  return null;
}

const strip = (s: unknown): string => (typeof s === 'string' ? s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"') : '');

/**
 * De los resultados de cualquier buscador: los sitios (uno por dominio, sin las tiendas que ya se consultan) cuyo
 * título se parece al producto y que muestran un precio en soles en el título o los textos.
 */
export function pricesFromWebItems(items: readonly WebItem[], q: string): LivePrice[] {
  const out: LivePrice[] = [];
  const seen = new Set<string>();
  for (const r of items) {
    if (!/^https:\/\/[^\s]+$/.test(r.url) || r.url.length > 500) continue;
    let host: string;
    try {
      host = new URL(r.url).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    if (seen.has(host) || DIRECT_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
    const title = strip(r.title).trim();
    const score = sameProduct(q, title, 0.5);
    if (score === null) continue;
    const price = [title, ...r.text.map(strip)].map(solesIn).find((p): p is Cents => p !== null);
    if (!price) continue;
    seen.add(host);
    out.push({ source: host, label: host, name: title.slice(0, 160), priceCents: price, regularCents: price, offer: false, url: r.url, match: 'web', score });
    if (out.length >= MAX_WEB_RESULTS) break;
  }
  return out;
}

/**
 * Quita precios de la web que no cuadran: lejos de lo que dicen las tiendas (menos del 40 % o más de 2.5 veces su
 * mediana) o, sin tiendas, lejos de los demás sitios. Así un «pack x 12» o un precio viejo no mueve el promedio.
 */
export function dropWebOutliers(results: readonly LivePrice[]): LivePrice[] {
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const stores = results.filter((r) => r.match !== 'web').map((r) => r.priceCents);
  const web = results.filter((r) => r.match === 'web');
  let lo = 0;
  let hi = Infinity;
  if (stores.length) {
    const m = median(stores);
    [lo, hi] = [m * 0.4, m * 2.5];
  } else if (web.length >= 3) {
    const m = median(web.map((r) => r.priceCents));
    [lo, hi] = [m * 0.5, m * 2];
  }
  return results.filter((r) => r.match !== 'web' || (r.priceCents >= lo && r.priceCents <= hi));
}

// ---------------------------------------------------------------------------------------------------------------
// Consulta

export interface LiveAnswer {
  ean: string;
  query: string;
  at: string;
  /** Lo encontrado, del más barato al más caro. */
  results: LivePrice[];
  /** Etiquetas de las fuentes que respondieron pero no lo tienen (o robots.txt no deja buscarlo). */
  notFound: string[];
  /** Etiquetas de las que no respondieron a tiempo o fallaron. */
  failed: string[];
  /** ¿Se buscó también en la web? (false = no hay clave de ningún buscador o no había nombre). */
  web: boolean;
  /** Qué buscador respondió (Tavily, Serper, Brave, SerpApi), si alguno. */
  webVia?: string;
}

type Robots = { status: number; text: string } | null;

export interface LiveDeps {
  fetch: (url: string, init: { method?: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;
  now?: () => number;
  timeoutMs?: number;
  /** robots.txt ya leídos (se comparte entre consultas del mismo servidor). */
  robots?: Map<string, { at: number; value: Robots }>;
  stores?: readonly LiveStore[];
  /** Claves de los buscadores web (secretos del servidor). Sin ninguna, no se busca en la web. */
  webKeys?: WebKeys;
  /** Pausas de los buscadores (se comparten entre consultas del mismo servidor). */
  webPauses?: WebPauses;
  /** Bloque 239: créditos por buscador (sin él no hay tope; el Worker y Vite siempre lo pasan). */
  webBudget?: WebBudget;
  /** Bloque 239: lo que dijo la web de un producto, reusado 7 días. */
  webCache?: WebCache;
}

/** Tiempo total para la web (los buscadores se prueban uno tras otro) y tope de cada uno. */
export const LIVE_WEB_BUDGET_MS = 4_500;
export const WEB_PROVIDER_TIMEOUT_MS = 2_500;

const HEADERS = { 'user-agent': MARKET_AGENT, accept: 'application/json, text/plain;q=0.8' };

/** GET con el tiempo que le queda a la fuente; null = no respondió (red, tiempo o 5xx). */
async function get(deps: LiveDeps, url: string, deadline: number, req: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; text: string } | null> {
  const now = deps.now ?? Date.now;
  const left = deadline - now();
  if (left <= 0) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), left);
  try {
    const res = await deps.fetch(url, { method: req.method ?? 'GET', headers: req.headers ?? HEADERS, ...(req.body ? { body: req.body } : {}), signal: ctrl.signal });
    const text = await res.text();
    return res.status >= 500 ? null : { status: res.status, text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function robotsFor(store: LiveStore, deps: LiveDeps, deadline: number): Promise<Robots> {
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

const fromMarket = (p: MarketPrice, store: LiveStore): LivePrice => ({
  source: store.id, label: store.label, name: p.name, priceCents: p.priceCents, regularCents: p.regularCents, offer: p.offer, url: p.url, match: p.match,
  ...(p.score != null ? { score: p.score } : {}),
});

/** Una tienda: precio encontrado, «no lo tiene» o «no respondió». */
async function searchStore(store: LiveStore, query: LiveQuery, deps: LiveDeps, at: string): Promise<LivePrice | 'no' | 'fallo'> {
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
    const byCode = parseVtex(await ask(vtexSearchPath(query.ean)), store.id as MarketStoreId, query.ean, at)[0];
    if (byCode) return fromMarket(byCode, store);
    if (query.q) {
      const byName = parseVtexByName(await ask(vtexTextPath(query.q)), store.id, query.q, query.ean, at);
      if (byName) return fromMarket(byName, store);
    }
  } else if (query.q) {
    const raw = (await ask(tottusSearchPath(query.q))) as { data?: { results?: { displayName?: unknown }[] } } | null;
    const results = Array.isArray(raw?.data?.results) ? raw.data.results.filter((r) => typeof r?.displayName === 'string' && !variantClash(query.q, r.displayName)) : null;
    const byName = parseTottus(results ? { data: { results } } : null, query.ean, query.q, at, { needContent: false });
    if (byName) return fromMarket(byName, store);
  }
  return failed ? 'fallo' : 'no';
}

/**
 * La web por la cadena de buscadores: se prueba el primero que tenga clave y no esté en pausa; si falla (cupo, clave,
 * caído, respuesta rara) queda en pausa y se pasa al siguiente. Si responde pero sin precios, se prueba uno más (otro
 * índice puede tenerlo) y se para: no se gasta el cupo de todos en un producto que la web no tiene.
 */
async function searchWeb(query: LiveQuery, deps: LiveDeps): Promise<{ prices: LivePrice[]; via?: string } | 'fallo'> {
  const now = deps.now ?? Date.now;
  const pauses = deps.webPauses ?? new Map();
  const budget = deps.timeoutMs ? Math.max(deps.timeoutMs, 1) : LIVE_WEB_BUDGET_MS;
  const deadline = now() + budget;
  // Cada buscador tiene a lo más algo más de la mitad del tiempo: si uno se cuelga, el siguiente alcanza a responder.
  const perProvider = Math.min(WEB_PROVIDER_TIMEOUT_MS, Math.round(budget * 0.55));
  const key = webCacheKey(query.q);
  const cached = await deps.webCache?.get(key).catch(() => undefined);
  if (cached && webEntryFresh(cached, now())) return cached.via ? { prices: cached.prices, via: cached.via } : { prices: cached.prices };
  let answered = 0;
  let tried = 0;
  let found: { prices: LivePrice[]; via?: string } | null = null;
  for (const p of activeProviders(deps.webKeys ?? {}, pauses, now())) {
    if (now() >= deadline || answered >= 2) break;
    // Sin crédito asegurado (tope del mes, ritmo, o el contador no respondió) ese buscador no se usa.
    const allowed = deps.webBudget ? await deps.webBudget.take(p.id, now()).catch(() => false) : true;
    if (!allowed) continue;
    tried++;
    const req = p.request(query.q, deps.webKeys?.[p.id] ?? '');
    const r = await get(deps, req.url, Math.min(deadline, now() + perProvider), req);
    const outcome = outcomeOf(r?.status ?? null);
    const items = outcome === 'ok' && r ? p.items(parseJson(r.text)) : null;
    if (outcome !== 'ok' || !items) {
      pauseProvider(pauses, p.id, outcome === 'ok' ? 'raro' : outcome, now());
      continue;
    }
    pauseProvider(pauses, p.id, 'ok', now());
    answered++;
    const prices = pricesFromWebItems(items, query.q);
    if (prices.length) {
      found = { prices, via: p.label };
      break;
    }
  }
  // Todos sin crédito este mes: la consulta sigue con las tiendas, sin marcar la web como caída ni guardar nada.
  if (!tried) return { prices: [] };
  if (!found && !answered) return 'fallo';
  const result = found ?? { prices: [] };
  await deps.webCache?.put(key, { at: now(), ...result }).catch(() => undefined);
  return result;
}

/** Consulta todas las fuentes a la vez. Nunca lanza. */
export async function lookupLivePrices(query: LiveQuery, deps: LiveDeps): Promise<LiveAnswer> {
  const at = new Date((deps.now ?? Date.now)()).toISOString();
  const stores = deps.stores ?? LIVE_STORES;
  const web = Boolean(query.q && Object.values(deps.webKeys ?? {}).some(Boolean));
  const [got, fromWeb] = await Promise.all([
    Promise.all(stores.map((s) => searchStore(s, query, deps, at).catch(() => 'fallo' as const))),
    web ? searchWeb(query, deps).catch(() => 'fallo' as const) : Promise.resolve({ prices: [] } as { prices: LivePrice[]; via?: string }),
  ]);
  const answer: LiveAnswer = { ean: query.ean, query: query.q, at, results: [], notFound: [], failed: [], web };
  got.forEach((g, i) => {
    if (g === 'no') answer.notFound.push(stores[i].label);
    else if (g === 'fallo') answer.failed.push(stores[i].label);
    else answer.results.push(g);
  });
  if (fromWeb === 'fallo') answer.failed.push('la web');
  else {
    answer.results.push(...fromWeb.prices);
    if (fromWeb.via) answer.webVia = fromWeb.via;
  }
  answer.results = dropWebOutliers(answer.results).sort((a, b) => a.priceCents - b.priceCents);
  return answer;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' },
  });

/**
 * El manejador de `GET /api/precios?ean=…&q=…` (Worker y servidor de Vite). Guarda en memoria las respuestas en las
 * que respondieron todas las fuentes, `LIVE_CACHE_MS` (también ahorra consultas del buscador, que tiene cupo).
 */
export function createLiveHandler(deps: LiveDeps): (request: Request) => Promise<Response> {
  const cache = new Map<string, { at: number; answer: LiveAnswer }>();
  const robots = deps.robots ?? new Map();
  const full = { ...deps, robots, webPauses: deps.webPauses ?? new Map() };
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

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const cents = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 10_000_000;

function cleanLivePrice(v: unknown): LivePrice | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const source = text(o.source, 100);
  const label = text(o.label, 100);
  const name = text(o.name, 160);
  if (!source || !label || !name || !cents(o.priceCents) || !cents(o.regularCents) || o.regularCents < o.priceCents) return null;
  if (o.match !== 'codigo' && o.match !== 'nombre' && o.match !== 'web') return null;
  // Solo enlaces https: nunca javascript: ni otros esquemas en la pantalla.
  const url = typeof o.url === 'string' && /^https:\/\/[^\s]+$/.test(o.url) && o.url.length <= 500 ? o.url : '';
  return {
    source, label, name, priceCents: o.priceCents, regularCents: o.regularCents, offer: o.regularCents > o.priceCents, url, match: o.match,
    ...(typeof o.score === 'number' && o.score >= 0 && o.score <= 1 ? { score: o.score } : {}),
  };
}

const labels = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 100) : []);

/** Valida la respuesta del servidor (puede venir de una versión vieja o rota): null si no se entiende. */
export function readLiveAnswer(v: unknown): LiveAnswer | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.ean !== 'string' || !Array.isArray(o.results) || typeof o.at !== 'string') return null;
  const results = o.results.map(cleanLivePrice).filter((p): p is LivePrice => p !== null).sort((a, b) => a.priceCents - b.priceCents);
  const via = typeof o.webVia === 'string' && o.webVia.length <= 40 ? { webVia: o.webVia } : {};
  return { ean: o.ean, query: typeof o.query === 'string' ? o.query : '', at: o.at, results, notFound: labels(o.notFound), failed: labels(o.failed), web: o.web === true, ...via };
}

/** «Tottus S/ 2.10 · Plaza Vea S/ 2.30 (oferta)». */
export function livePricesText(results: readonly LivePrice[]): string {
  return results.map((p) => `${p.label} ${formatPEN(p.priceCents)}${p.offer ? ' (oferta)' : ''}`).join(' · ');
}

/** Lo que dice la pantalla en una línea (para compartir o copiar). */
export function liveSummaryText(answer: LiveAnswer, title: string): string {
  if (answer.results.length) return `${title} — ${livePricesText(answer.results)}`;
  if (answer.failed.length && !answer.notFound.length) return `${title} — las tiendas no respondieron a tiempo.`;
  return `${title} — no lo encontramos en ${answer.web ? 'las tiendas ni en la web' : 'las tiendas'}.`;
}

/** Precio más bajo, más alto y promedio de lo encontrado (para decidir a cuánto venderlo). */
export function liveRange(results: readonly LivePrice[]): { min: number; max: number; avg: number } | null {
  if (!results.length) return null;
  const ps = results.map((r) => r.priceCents);
  return { min: Math.min(...ps), max: Math.max(...ps), avg: Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) };
}
