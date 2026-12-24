/**
 * Precios de la competencia (bloque 227): lectura de los catálogos públicos de los supermercados y emparejamiento con
 * los productos de la tienda. Lógica pura: la red, el ritmo y los archivos están en `scripts/precios-mercado.ts`.
 *
 * Reglas: solo se guarda nombre, precio, precio de lista (para saber si hay oferta), disponibilidad, fecha y enlace;
 * uso interno de la tienda, no se republica. Se respeta `robots.txt` (RFC 9309: si no se puede leer por un error del
 * servidor, no se entra) y se va despacio.
 *
 * Plaza Vea, Metro y Wong usan VTEX: se busca por el código de barras (EAN) y solo cuenta si el EAN coincide.
 * Tottus no busca por código: se busca por el nombre y se acepta solo un parecido alto con el mismo contenido
 * («500 ml»); esas lecturas quedan marcadas `match: 'nombre'`.
 */
import { foldText } from './search';
import { productLabel } from './productProfile';
import type { Cents } from './types';

export type MarketStoreId = 'plazavea' | 'metro' | 'wong' | 'tottus';

export interface MarketStore {
  id: MarketStoreId;
  label: string;
  base: string;
  kind: 'vtex' | 'tottus';
}

export const MARKET_STORES: readonly MarketStore[] = [
  { id: 'plazavea', label: 'Plaza Vea', base: 'https://www.plazavea.com.pe', kind: 'vtex' },
  { id: 'metro', label: 'Metro', base: 'https://www.metro.pe', kind: 'vtex' },
  { id: 'wong', label: 'Wong', base: 'https://www.wong.pe', kind: 'vtex' },
  { id: 'tottus', label: 'Tottus', base: 'https://www.tottus.com.pe', kind: 'tottus' },
];

/** Cómo se presenta el recolector (robots.txt y servidores lo ven). */
export const MARKET_AGENT = 'FacturoPrecios/0.1 (uso interno de una bodega; 1 consulta cada 2 s)';
export const MARKET_GAP_MS = 2_000;
/** Una lectura sirve por estos días; después se vuelve a consultar. */
export const MARKET_FRESH_DAYS = 3;
/** Parecido mínimo (0–1) para aceptar un producto de Tottus por su nombre. */
export const MIN_NAME_SCORE = 0.6;

export interface MarketPrice {
  store: MarketStoreId;
  /** Código de barras del producto de la tienda (la llave para unir). */
  barcode: string;
  name: string;
  /** Precio que se paga hoy (con oferta si la hay). */
  priceCents: Cents;
  /** Precio normal: si es mayor que `priceCents`, hay oferta. */
  regularCents: Cents;
  offer: boolean;
  /** null = la tienda no lo dice. */
  available: boolean | null;
  url: string;
  at: string;
  match: 'codigo' | 'nombre';
  /** Parecido del nombre (solo `match: 'nombre'`). */
  score?: number;
}

const toCents = (soles: number): Cents => Math.round(soles * 100);

// ---------------------------------------------------------------------------------------------------------------
// robots.txt

interface RobotsRule {
  allow: boolean;
  path: string;
}

/** Reglas que tocan a `agent` (su grupo propio si existe; si no, el de `*`). */
export function robotsRules(text: string, agent: string): RobotsRule[] {
  const me = agent.toLowerCase().split('/')[0];
  const groups: { agents: string[]; rules: RobotsRule[] }[] = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && current) {
      if (value) current.rules.push({ allow: key === 'allow', path: value });
      lastWasAgent = false;
    } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && me.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(path);
}

/**
 * ¿Se puede pedir `path`? `status` es el de robots.txt: 2xx = según sus reglas (gana la regla más larga; a igual
 * largo, Allow); 4xx = no hay reglas, se puede; 5xx o sin respuesta = no se entra.
 */
export function robotsAllows(robots: { status: number; text: string } | null, path: string, agent: string = MARKET_AGENT): boolean {
  if (!robots || robots.status >= 500 || robots.status < 200) return false;
  if (robots.status >= 400) return true;
  if (robots.status >= 300) return false;
  let best: RobotsRule | null = null;
  for (const r of robotsRules(robots.text, agent)) {
    if (!ruleMatches(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

// ---------------------------------------------------------------------------------------------------------------
// VTEX (Plaza Vea, Metro, Wong): por código

/** Ruta de búsqueda por EAN en el catálogo público de VTEX. */
export function vtexSearchPath(ean: string): string {
  return `/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(ean)}`;
}

/** Mismo código aunque uno traiga ceros a la izquierda (UPC-A de 12 vs EAN-13). */
export const sameBarcode = (a: string, b: string): boolean => a.replace(/^0+/, '') === b.replace(/^0+/, '');

/** Lee la respuesta de VTEX: solo los ítems cuyo EAN es el buscado y que tienen precio. */
export function parseVtex(json: unknown, store: MarketStoreId, barcode: string, at: string): MarketPrice[] {
  if (!Array.isArray(json)) return [];
  const out: MarketPrice[] = [];
  for (const p of json as { productName?: unknown; link?: unknown; items?: unknown }[]) {
    if (!p || !Array.isArray(p.items)) continue;
    for (const it of p.items as { ean?: unknown; nameComplete?: unknown; sellers?: unknown }[]) {
      if (typeof it?.ean !== 'string' || !sameBarcode(it.ean, barcode) || !Array.isArray(it.sellers)) continue;
      const offers = (it.sellers as { commertialOffer?: { Price?: unknown; ListPrice?: unknown; AvailableQuantity?: unknown } }[])
        .map((s) => s?.commertialOffer)
        .filter((o): o is { Price: number; ListPrice?: unknown; AvailableQuantity?: unknown } => typeof o?.Price === 'number' && o.Price > 0);
      if (!offers.length) continue;
      const o = offers.reduce((a, b) => (b.Price < a.Price ? b : a));
      const price = toCents(o.Price);
      const list = typeof o.ListPrice === 'number' && o.ListPrice > o.Price ? toCents(o.ListPrice) : price;
      out.push({
        store,
        barcode,
        name: String(typeof p.productName === 'string' ? p.productName : it.nameComplete ?? '').slice(0, 160),
        priceCents: price,
        regularCents: list,
        offer: list > price,
        available: typeof o.AvailableQuantity === 'number' ? o.AvailableQuantity > 0 : null,
        url: typeof p.link === 'string' ? p.link : '',
        at,
        match: 'codigo',
      });
      break;
    }
  }
  return out.slice(0, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Tottus: por nombre

export function tottusSearchPath(query: string): string {
  return `/s/browse/v1/search/pe?Ntt=${encodeURIComponent(query)}&page=1`;
}

/** «500 ml», «1 L», «1kg», «x 6 und» → cantidad en ml / g / und. */
export function contentOf(text: string): { amount: number; unit: 'ml' | 'g' | 'und' } | null {
  const t = foldText(text).replace(/,/g, '.');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(ml|cc|l|lt|lts|litros?|g|gr|grs|kg|kilos?|und|unid|unidades)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2];
  if (['ml', 'cc'].includes(u)) return { amount: n, unit: 'ml' };
  if (u.startsWith('l')) return { amount: Math.round(n * 1000), unit: 'ml' };
  if (['g', 'gr', 'grs'].includes(u)) return { amount: n, unit: 'g' };
  if (u.startsWith('k')) return { amount: Math.round(n * 1000), unit: 'g' };
  return { amount: n, unit: 'und' };
}

const STOP = new Set(['de', 'del', 'la', 'el', 'en', 'con', 'x', 'y', 'botella', 'bolsa', 'lata', 'caja', 'paquete', 'pack', 'frasco', 'sachet', 'doypack']);

function tokens(text: string): Set<string> {
  const t = foldText(text).replace(/(\d)\s*(ml|l|g|kg|gr|lt)\b/g, '$1$2').replace(/[^a-z0-9]+/g, ' ');
  return new Set(t.split(' ').filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+(ml|l|g|kg|gr|lt)$/.test(w)));
}

/** Parecido de dos nombres (0–1): palabras en común sobre las del producto de la tienda, sin contar el contenido. */
export function nameScore(ours: string, theirs: string): number {
  const a = tokens(ours);
  const b = tokens(theirs);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  const union = new Set([...a, ...b]).size;
  return Math.round(((common / a.size) * 0.7 + (common / union) * 0.3) * 100) / 100;
}

const priceNumber = (s: unknown): number | null => {
  if (typeof s !== 'string' && typeof s !== 'number') return null;
  const n = Number(String(s).replace(/[^\d.,]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Lee la búsqueda de Tottus y se queda con el más parecido a `label` (nombre + marca + contenido de la tienda) si
 * llega a `MIN_NAME_SCORE` y tiene el mismo contenido. Sin contenido en la ficha no se empareja: en la prueba real,
 * «Salchicha Suiza» caía en «Salchicha de Huacho Suiza» y «cuaderno college» en uno de Barbie.
 */
export function parseTottus(json: unknown, barcode: string, label: string, at: string, opts: { needContent?: boolean } = {}): MarketPrice | null {
  const results = (json as { data?: { results?: unknown } } | null)?.data?.results;
  if (!Array.isArray(results)) return null;
  const want = contentOf(label);
  // En vivo (bloque 232) se acepta sin contenido: la pantalla muestra el nombre de la tienda para que se vea qué es.
  if (!want && opts.needContent !== false) return null;
  let best: MarketPrice | null = null;
  for (const r of results as { displayName?: unknown; brand?: unknown; url?: unknown; prices?: unknown }[]) {
    if (typeof r?.displayName !== 'string' || !Array.isArray(r.prices)) continue;
    const full = `${r.displayName} ${typeof r.brand === 'string' ? r.brand : ''}`;
    const got = contentOf(r.displayName);
    if (want && (!got || got.unit !== want.unit || got.amount !== want.amount)) continue;
    const score = nameScore(label, full);
    if (score < MIN_NAME_SCORE || (best && score <= (best.score ?? 0))) continue;
    const ps = (r.prices as { type?: unknown; crossed?: unknown; price?: unknown }[])
      .map((p) => ({ type: p?.type, crossed: p?.crossed === true, value: priceNumber(Array.isArray(p?.price) ? p.price[0] : p?.price) }))
      .filter((p): p is { type: unknown; crossed: boolean; value: number } => p.value !== null);
    // La tarjeta de la tienda (cmrPrice) no es el precio de todos: no cuenta.
    const open = ps.filter((p) => !p.crossed && p.type !== 'cmrPrice');
    if (!open.length) continue;
    const price = toCents(Math.min(...open.map((p) => p.value)));
    const crossed = ps.filter((p) => p.crossed).map((p) => toCents(p.value));
    const regular = crossed.length ? Math.max(price, ...crossed) : price;
    best = {
      store: 'tottus', barcode, name: r.displayName.slice(0, 160), priceCents: price, regularCents: regular, offer: regular > price,
      available: null, url: typeof r.url === 'string' ? r.url : '', at, match: 'nombre', score,
    };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Caché y ritmo

/** Lo ya consultado: `tienda:código` → cuándo y qué se encontró (vacío = no lo tienen). */
export type MarketCache = Record<string, { at: string; prices: MarketPrice[] }>;

export const cacheKey = (store: MarketStoreId, barcode: string): string => `${store}:${barcode}`;

export function isFresh(entry: { at: string } | undefined, now: Date, days: number = MARKET_FRESH_DAYS): boolean {
  if (!entry) return false;
  const t = Date.parse(entry.at);
  return Number.isFinite(t) && t <= now.getTime() && now.getTime() - t < days * 86_400_000;
}

/** Cuánto esperar antes de la próxima consulta a la misma tienda. */
export function waitBefore(lastAt: number | undefined, now: number, gapMs: number = MARKET_GAP_MS): number {
  return lastAt === undefined ? 0 : Math.max(0, lastAt + gapMs - now);
}

/** Códigos que vale la pena buscar: EAN-8/12/13/14 reales (no los internos 200… de la tienda ni los PLU de balanza). */
export function searchableBarcode(code: string): boolean {
  return /^\d{8}$|^\d{12,14}$/.test(code) && !/^2\d{12}$/.test(code);
}

/** Todas las lecturas de la caché, la más reciente por tienda y código. */
export function latestPrices(cache: MarketCache): MarketPrice[] {
  return Object.values(cache).flatMap((e) => e.prices);
}

// ---------------------------------------------------------------------------------------------------------------
// Qué buscar

export interface MarketTarget {
  barcode: string;
  /** Nombre + marca + contenido, como se busca en Tottus. */
  label: string;
}

/** Productos activos con un código real, sin repetir; `label` = `productLabel` (nombre, marca, contenido). */
export function marketTargets(products: readonly { barcode: string; name: string; brand?: string; content?: string; active: boolean }[]): MarketTarget[] {
  const seen = new Set<string>();
  const out: MarketTarget[] = [];
  for (const p of products) {
    const code = p.barcode.trim();
    if (!p.active || !searchableBarcode(code) || seen.has(code)) continue;
    seen.add(code);
    out.push({ barcode: code, label: productLabel({ name: p.name, brand: p.brand, content: p.content }) });
  }
  return out;
}

/**
 * Productos desde `products.csv` de un respaldo de la base (`scripts/db-backup.sh`): filas con encabezado. También
 * sirve `catalog_base.csv` (sin `active`; lo oculto, `hidden = t`, no cuenta), para probar con productos reales.
 */
export function productsFromBackupCsv(rows: string[][]): { barcode: string; name: string; brand?: string; content?: string; active: boolean }[] {
  const [head, ...body] = rows;
  if (!head) return [];
  const col = (name: string) => head.indexOf(name);
  const [b, n, br, c, a, h] = ['barcode', 'name', 'brand', 'content', 'active', 'hidden'].map(col);
  if (b < 0 || n < 0) return [];
  return body
    .filter((r) => r.length > Math.max(b, n))
    .map((r) => ({
      barcode: r[b] ?? '',
      name: r[n] ?? '',
      ...(br >= 0 && r[br] ? { brand: r[br] } : {}),
      ...(c >= 0 && r[c] ? { content: r[c] } : {}),
      active: a >= 0 ? r[a] === 't' || r[a] === 'true' : h >= 0 ? r[h] !== 't' && r[h] !== 'true' : true,
    }));
}

/**
 * SQL de carga para `bash scripts/db-apply.sh --precios` (función `import_market_prices` de la migración 0037): un
 * solo archivo con una sentencia por trozo.
 */
export function marketPricesLoadSql(prices: readonly MarketPrice[], chunk = 500): string {
  const out: string[] = [];
  for (let i = 0; i < prices.length; i += chunk) {
    // El texto viene de afuera: sin la etiqueta de las comillas no puede cerrar el literal.
    const json = JSON.stringify(prices.slice(i, i + chunk)).replace(/\$precios\$/g, '');
    out.push(`select import_market_prices($precios$${json}$precios$::jsonb);\n`);
  }
  return out.join('');
}

// ---------------------------------------------------------------------------------------------------------------
// En la app: leer lo cargado (archivo del recolector o la vista de la nube)

const STORE_IDS = new Set<string>(MARKET_STORES.map((s) => s.id));
const URL_OK = /^https:\/\/www\.(plazavea\.com\.pe|metro\.pe|wong\.pe|tottus\.com\.pe)\//;

/** Una lectura válida (mismas reglas que `pos_market_price_problem` de la 0037) o null. */
export function cleanMarketPrice(v: unknown): MarketPrice | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const int = (x: unknown) => typeof x === 'number' && Number.isInteger(x);
  if (typeof o.store !== 'string' || !STORE_IDS.has(o.store)) return null;
  if (typeof o.barcode !== 'string' || !/^\d{8,14}$/.test(o.barcode)) return null;
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 160) return null;
  if (!int(o.priceCents) || (o.priceCents as number) <= 0 || (o.priceCents as number) > 10_000_000) return null;
  if (!int(o.regularCents) || (o.regularCents as number) < (o.priceCents as number)) return null;
  if (o.match !== 'codigo' && o.match !== 'nombre') return null;
  if (o.score != null && (typeof o.score !== 'number' || o.score < 0 || o.score > 1)) return null;
  const url = typeof o.url === 'string' ? o.url : '';
  if (url && !URL_OK.test(url)) return null;
  if (typeof o.at !== 'string' || !Number.isFinite(Date.parse(o.at))) return null;
  return {
    store: o.store as MarketStoreId, barcode: o.barcode, name: o.name.trim(), priceCents: o.priceCents as number,
    regularCents: o.regularCents as number, offer: (o.regularCents as number) > (o.priceCents as number),
    available: typeof o.available === 'boolean' ? o.available : null, url, at: new Date(o.at).toISOString(), match: o.match,
    ...(typeof o.score === 'number' ? { score: o.score } : {}),
  };
}

/** Lee un archivo `precios-AAAA-MM-DD.json`: las lecturas válidas y cuántas se descartaron. */
export function readMarketFile(text: string): { prices: MarketPrice[]; skipped: number } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'El archivo no es JSON' };
  }
  if (!Array.isArray(raw)) return { error: 'El archivo no es una lista de precios (usa el precios-AAAA-MM-DD.json del recolector)' };
  const prices = raw.map(cleanMarketPrice).filter((p): p is MarketPrice => p !== null);
  return { prices, skipped: raw.length - prices.length };
}

/** Junta lecturas y deja la más reciente de cada tienda y código. */
export function mergeLatest(...lists: readonly (readonly MarketPrice[])[]): MarketPrice[] {
  const best = new Map<string, MarketPrice>();
  for (const list of lists) {
    for (const p of list) {
      const k = cacheKey(p.store, p.barcode);
      const cur = best.get(k);
      if (!cur || Date.parse(p.at) > Date.parse(cur.at)) best.set(k, p);
    }
  }
  return [...best.values()];
}

/** Fila de la vista `market_prices_latest` (0037) → lectura. */
export function marketPriceFromRow(r: Record<string, unknown>): MarketPrice | null {
  return cleanMarketPrice({
    store: r.store, barcode: r.barcode, name: r.name, priceCents: r.price_cents, regularCents: r.regular_cents,
    available: r.available, url: r.url, match: r.match, score: r.score == null ? undefined : Number(r.score), at: r.read_at,
  });
}
