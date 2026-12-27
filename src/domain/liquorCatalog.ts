/**
 * Bloque 263 (Fase 4, pedido de V45C0 el 2026-12-27): catálogo de bebidas alcohólicas con sus precios en los
 * supermercados del Perú, aunque todavía no tengamos su código. Lo recolecta `scripts/bebidas-mercado.ts` en la PC:
 * - Plaza Vea, Makro, Wong y Metro (VTEX): se recorren las categorías de vinos, licores, cervezas y espumantes del
 *   catálogo público (`/api/catalog_system/pub/products/search/?fq=C:/<id>/`), 50 productos por página;
 * - Tottus: por términos («pisco», «cerveza»…), 48 por página, sin EAN.
 * Respeta robots.txt, se identifica (`MARKET_AGENT`) y va a 1 consulta cada 2 s por tienda.
 *
 * Aquí solo está lo puro: leer cada respuesta (`parseVtexDrinks`, `parseTottusDrinks`), saber qué es bebida
 * alcohólica y de qué tipo (`drinkKind`), separar packs, validar el EAN, y pasarlo a filas para la base: todas las
 * lecturas a `market_drinks` (precio por tienda) y una ficha por bebida al catálogo base con fuente «mercado».
 */
import { cleanCatalogItem } from './catalogBase';
import type { CatalogImportRow } from './offImport';
import { presentationOf } from './productMatch';
import { foldText } from './search';
import type { Cents } from './types';

export type DrinkStoreId = 'plazavea' | 'makro' | 'wong' | 'metro' | 'tottus';

export interface DrinkStore {
  id: DrinkStoreId;
  label: string;
  base: string;
  kind: 'vtex' | 'tottus';
  /**
   * Categorías VTEX de bebidas alcohólicas como ruta de ids («4180/4181» = Vinos, licores y cervezas › Licores; VTEX
   * no encuentra la subcategoría sola). Cada una con menos de 2 500 productos: el tope de VTEX por búsqueda.
   */
  categories: string[];
}

export const DRINK_STORES: readonly DrinkStore[] = [
  { id: 'plazavea', label: 'Plaza Vea', base: 'https://www.plazavea.com.pe', kind: 'vtex', categories: ['4180/4181', '4180/4182', '4180/4183', '4180/4184'] },
  { id: 'makro', label: 'Makro', base: 'https://www.makro.plazavea.com.pe', kind: 'vtex', categories: ['4180/4181', '4180/4182', '4180/4184'] },
  { id: 'wong', label: 'Wong', base: 'https://www.wong.pe', kind: 'vtex', categories: ['2100/2101', '2100/2102', '2100/2111', '2100/1001153'] },
  { id: 'metro', label: 'Metro', base: 'https://www.metro.pe', kind: 'vtex', categories: ['2100/2101', '2100/2102', '2100/2111', '2100/1001153'] },
  { id: 'tottus', label: 'Tottus', base: 'https://www.tottus.com.pe', kind: 'tottus', categories: [] },
];

/** Términos que se buscan en Tottus (no tiene una categoría pública que se pueda recorrer). */
export const TOTTUS_DRINK_TERMS = ['cerveza', 'vino', 'espumante', 'pisco', 'ron', 'whisky', 'vodka', 'tequila', 'gin', 'licor', 'sangria', 'anisado', 'brandy', 'chilcano'];

/** Productos por página. */
export const VTEX_PAGE = 50;
/** VTEX no da más allá del producto 2 500 de una búsqueda. */
export const VTEX_MAX_FROM = 2_450;
export const TOTTUS_MAX_PAGES = 30;

export type DrinkKind = 'cerveza' | 'vino' | 'espumante' | 'pisco' | 'whisky' | 'ron' | 'vodka' | 'tequila' | 'gin' | 'licor' | 'coctel';

export const DRINK_KIND_LABELS: Record<DrinkKind, string> = {
  cerveza: 'Cerveza', vino: 'Vino', espumante: 'Espumante', pisco: 'Pisco', whisky: 'Whisky', ron: 'Ron', vodka: 'Vodka',
  tequila: 'Tequila', gin: 'Gin', licor: 'Licor', coctel: 'Cóctel listo',
};

/** Palabras de cada tipo, en el orden en que se prueban (la primera que aparece manda: «Licor de pisco» es licor). */
const KIND_WORDS: [DrinkKind, RegExp][] = [
  ['coctel', /\b(chilcano|coctel|cocktail|rtd|ready to drink|mojito|piña colada|pina colada|sour|hard seltzer|seltzer|smirnoff ice|four loko|mike'?s)\b/],
  ['licor', /\b(licor|crema de|baileys|bayles|sheridans?|amaretto|anisado|anis|cointreau|jagermeister|jägermeister|aperol|campari|fernet|vermouth|vermut|sangria|sambuca|triple sec|limoncello|brandy|cognac|cañazo|aguardiente|chicha de jora|macerado)\b/],
  ['espumante', /\b(espumante|champagne|champaña|cava|prosecco|lambrusco|sparkling|brut)\b/],
  ['pisco', /\bpisco\b/],
  ['whisky', /\b(whisky|whiskey|bourbon|scotch)\b/],
  ['ron', /\bron\b|\brum\b/],
  ['vodka', /\bvodka\b/],
  ['tequila', /\b(tequila|mezcal)\b/],
  ['gin', /\b(gin|ginebra)\b/],
  ['cerveza', /\b(cerveza|cervezas|beer|lager|ipa|stout|pilsen|pilsner|malta)\b/],
  ['vino', /\b(vino|vinos|wine|malbec|cabernet|merlot|tannat|syrah|carmenere|chardonnay|sauvignon|borgoña|borgona|rose|rosé|tinto|blend)\b/],
];

/** Lo que no es bebida alcohólica aunque esté en la categoría o use la palabra. */
const NOT_DRINK = /\b(sin alcohol|0[.,]0\s*%|cero alcohol|non alcoholic|vinagre|copa|copas|sacacorcho|sacacorchos|decantador|hielera|vaso|vasos|chocolate|bombon|bombones|queso|galleta|caramelo|gomita|panetón|paneton|jabon|perfume)\b/;

/** Tipo de bebida por el nombre (y la categoría de la tienda si el nombre no basta); null si no es bebida alcohólica. */
export function drinkKind(name: string, categories: readonly string[] = []): DrinkKind | null {
  const n = foldText(name);
  if (NOT_DRINK.test(n)) return null;
  for (const [kind, re] of KIND_WORDS) if (re.test(n)) return kind;
  const cats = foldText(categories.join(' '));
  if (/sin alcohol/.test(cats)) return null;
  for (const [kind, re] of KIND_WORDS) if (re.test(cats)) return kind;
  return /licor|vinos|cervezas/.test(cats) ? 'licor' : null;
}

/** ¿Se vende como pack (sixpack, caja de 12, «x2», «+ vaso», promoción armada)? */
export function isPack(name: string): boolean {
  const n = foldText(name);
  return /\b(pack|six ?pack|caja|paquete|twelve ?pack|kit|estuche|promo)\b/.test(n) || /\bx\s*\d{1,2}\b(?!\s*(ml|cl|l|lt|g|cc)\b)/.test(n) || /\+/.test(n);
}

/** Código de barras GTIN válido (8, 12, 13 o 14 dígitos, dígito de control) y no interno de la tienda (prefijo 2). */
export function gtinValid(code: string | undefined | null): code is string {
  if (!code || !/^(?:\d{8}|\d{12,14})$/.test(code)) return false;
  if (code.length === 13 && code.startsWith('2')) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** «750 ml», «1 L», «355 ml», «2.25 L» desde el nombre; undefined si no lo dice. */
export function drinkContent(name: string): string | undefined {
  const p = presentationOf(name);
  if (!p || p.unit !== 'ml' || p.amount <= 0 || p.amount > 20_000) return undefined;
  if (p.amount >= 1000) return `${Math.round(p.amount / 10) / 100} L`;
  return `${Math.round(p.amount)} ml`;
}

export interface MarketDrink {
  store: DrinkStoreId;
  /** Id del producto en la tienda. */
  sku: string;
  name: string;
  brand?: string;
  content?: string;
  ean?: string;
  kind: DrinkKind;
  pack: boolean;
  priceCents: Cents;
  /** Precio normal (sin oferta), ≥ el precio. */
  regularCents: Cents;
  available: boolean | null;
  url: string;
  /** Cuándo se leyó (ISO). */
  at: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 160): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : undefined);
const soles = (v: unknown): Cents | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 && n < 100_000 ? Math.round(n * 100) : null;
};

/** Marca con mayúscula inicial («SANTIAGO QUEIROLO» → «Santiago Queirolo»); las cortas se quedan («BBQ»). */
export function brandName(raw: string | undefined): string | undefined {
  const b = str(raw, 60);
  if (!b) return undefined;
  if (b !== b.toUpperCase()) return b;
  return b.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

const urlOf = (store: DrinkStore, link: unknown): string => {
  const u = str(link, 300);
  return u && u.startsWith(`${store.base}/`) ? u : '';
};

/** Una página del catálogo VTEX → las bebidas que trae (cada producto, su primer ítem y su primer vendedor). */
export function parseVtexDrinks(json: unknown, store: DrinkStore, at: string): MarketDrink[] {
  if (!Array.isArray(json)) return [];
  const out: MarketDrink[] = [];
  for (const p of json) {
    if (!isObj(p)) continue;
    const name = str(p.productName);
    const sku = str(p.productId, 40);
    const items = Array.isArray(p.items) ? p.items : [];
    const item = items.find(isObj);
    if (!name || !sku || !item) continue;
    const categories = Array.isArray(p.categories) ? p.categories.filter((c): c is string => typeof c === 'string') : [];
    const kind = drinkKind(name, categories);
    if (!kind) continue;
    const sellers = Array.isArray(item.sellers) ? item.sellers.filter(isObj) : [];
    const offer = sellers.map((s) => s.commertialOffer).find(isObj);
    const price = offer ? soles(offer.Price) : null;
    if (!offer || price == null) continue;
    const list = soles(offer.ListPrice) ?? soles(offer.PriceWithoutDiscount) ?? price;
    const ean = str(item.ean, 14);
    const drink: MarketDrink = {
      store: store.id, sku, name, kind, pack: isPack(name), priceCents: price, regularCents: Math.max(price, list),
      available: typeof offer.IsAvailable === 'boolean' ? offer.IsAvailable : null, url: urlOf(store, p.link), at,
    };
    const brand = brandName(str(p.brand, 60));
    if (brand) drink.brand = brand;
    const content = drinkContent(name);
    if (content) drink.content = content;
    if (gtinValid(ean)) drink.ean = ean;
    out.push(drink);
  }
  return out;
}

/** Una página de búsqueda de Tottus → bebidas (sin EAN: Tottus no lo publica en la búsqueda). */
export function parseTottusDrinks(json: unknown, store: DrinkStore, at: string): { drinks: MarketDrink[]; total: number } {
  const data = isObj(json) && isObj(json.data) ? json.data : null;
  const results = data && Array.isArray(data.results) ? data.results : [];
  const pag = data && isObj(data.pagination) ? data.pagination : null;
  const total = pag && typeof pag.count === 'number' ? pag.count : results.length;
  const drinks: MarketDrink[] = [];
  for (const r of results) {
    if (!isObj(r)) continue;
    const name = str(r.displayName);
    const sku = str(r.productId, 40);
    if (!name || !sku) continue;
    const kind = drinkKind(name);
    if (!kind) continue;
    const prices = Array.isArray(r.prices) ? r.prices.filter(isObj) : [];
    const amounts = prices.map((p) => (Array.isArray(p.price) ? soles(p.price[0]) : null)).filter((n): n is number => n != null);
    if (!amounts.length) continue;
    const crossed = prices.filter((p) => p.crossed === true).map((p) => (Array.isArray(p.price) ? soles(p.price[0]) : null)).filter((n): n is number => n != null);
    const price = Math.min(...amounts);
    const drink: MarketDrink = {
      store: store.id, sku, name, kind, pack: isPack(name), priceCents: price, regularCents: Math.max(price, ...crossed), available: null,
      url: urlOf(store, r.url), at,
    };
    const brand = brandName(str(r.brand, 60));
    if (brand) drink.brand = brand;
    const content = drinkContent(name);
    if (content) drink.content = content;
    drinks.push(drink);
  }
  return { drinks, total };
}

export const vtexCategoryPath = (category: string, from: number) => `/api/catalog_system/pub/products/search/?fq=C:/${category}/&_from=${from}&_to=${from + VTEX_PAGE - 1}`;
export const tottusTermPath = (term: string, page: number) => `/s/browse/v1/search/pe?Ntt=${encodeURIComponent(term)}&page=${page}`;

/** Una lectura por tienda y producto: la última (la misma bebida aparece en varias categorías o términos). */
export function dedupeDrinks(drinks: readonly MarketDrink[]): MarketDrink[] {
  const byKey = new Map<string, MarketDrink>();
  for (const d of drinks) {
    const key = `${d.store}:${d.sku}`;
    const prev = byKey.get(key);
    if (!prev || prev.at <= d.at) byKey.set(key, d);
  }
  return [...byKey.values()].sort((a, b) => a.store.localeCompare(b.store) || a.name.localeCompare(b.name, 'es'));
}

/** Revisa una lectura guardada (archivo de .cache o fila); null si no sirve. Las mismas reglas que la base (0041). */
export function cleanMarketDrink(v: unknown): MarketDrink | null {
  if (!isObj(v)) return null;
  const store = DRINK_STORES.find((s) => s.id === v.store);
  const name = str(v.name);
  const sku = str(v.sku, 40);
  const kind = (Object.keys(DRINK_KIND_LABELS) as DrinkKind[]).find((k) => k === v.kind);
  const price = typeof v.priceCents === 'number' && Number.isInteger(v.priceCents) && v.priceCents > 0 && v.priceCents <= 10_000_000 ? v.priceCents : null;
  const regular = typeof v.regularCents === 'number' && Number.isInteger(v.regularCents) && price != null && v.regularCents >= price ? v.regularCents : null;
  const at = typeof v.at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v.at) && !Number.isNaN(Date.parse(v.at)) ? v.at : null;
  if (!store || !name || !sku || !kind || price == null || regular == null || !at) return null;
  const url = typeof v.url === 'string' && v.url.startsWith(`${store.base}/`) ? v.url.slice(0, 300) : '';
  const d: MarketDrink = { store: store.id, sku, name, kind, pack: v.pack === true, priceCents: price, regularCents: regular, available: typeof v.available === 'boolean' ? v.available : null, url, at };
  const brand = str(v.brand, 60);
  if (brand) d.brand = brand;
  const content = str(v.content, 30);
  if (content) d.content = content;
  if (typeof v.ean === 'string' && gtinValid(v.ean)) d.ean = v.ean;
  return d;
}

/** Clave de una bebida para juntar las tiendas: su EAN, o nombre + tamaño sin la marca repetida ni tildes. */
export function drinkKey(d: Pick<MarketDrink, 'ean' | 'name' | 'content'>): string {
  if (d.ean) return d.ean.replace(/^0+/, '');
  const words = foldText(d.name).replace(/\d+(?:[.,]\d+)?\s*(ml|cl|l|lt|lts|litros?)\b/g, ' ').replace(/\b(botella|lata|bot|und|unidad|vidrio|descartable)\b/g, ' ').replace(/[^a-z0-9ñ]+/g, ' ').trim();
  return `${words}|${d.content ?? ''}`;
}

/**
 * Una ficha por bebida para el catálogo base (fuente «mercado»), sin los packs: el nombre más corto entre las tiendas
 * (suele ser el más limpio), la marca y el tamaño. Con EAN la ficha también sirve para escanear.
 */
export function drinksToCatalog(drinks: readonly MarketDrink[], at: string): CatalogImportRow[] {
  const groups = new Map<string, MarketDrink[]>();
  for (const d of drinks) {
    if (d.pack) continue;
    const key = drinkKey(d);
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const out: CatalogImportRow[] = [];
  for (const [key, list] of groups) {
    const best = [...list].sort((a, b) => a.name.length - b.name.length || a.store.localeCompare(b.store))[0];
    const ean = list.find((d) => d.ean)?.ean;
    const c = cleanCatalogItem({
      ...(ean ? { barcode: ean } : {}),
      name: best.name.slice(0, 120),
      brand: list.find((d) => d.brand)?.brand,
      content: best.content ?? list.find((d) => d.content)?.content,
      category: 'Licores',
    });
    if (!('item' in c)) continue;
    const i = c.item;
    out.push({
      source: 'mercado',
      source_id: (ean ? `ean:${ean}` : `n:${key}`).slice(0, 80),
      ...(i.barcode ? { barcode: i.barcode } : {}),
      name: i.name,
      ...(i.brand ? { brand: i.brand } : {}),
      ...(i.content ? { content: i.content } : {}),
      category: 'Licores',
      unit: 'und',
      igv_kind: 'gravado',
      perishable: false,
      source_updated_at: at,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export interface DrinkSummary {
  lecturas: number;
  porTienda: Record<string, { bebidas: number; conEan: number; packs: number; ofertas: number }>;
  porTipo: Record<string, number>;
  fichas: number;
  fichasConEan: number;
}

export function drinkSummary(drinks: readonly MarketDrink[], catalog: readonly CatalogImportRow[]): DrinkSummary {
  const porTienda: DrinkSummary['porTienda'] = {};
  const porTipo: Record<string, number> = {};
  for (const d of drinks) {
    const s = (porTienda[d.store] ??= { bebidas: 0, conEan: 0, packs: 0, ofertas: 0 });
    s.bebidas++;
    if (d.ean) s.conEan++;
    if (d.pack) s.packs++;
    if (d.regularCents > d.priceCents) s.ofertas++;
    if (!d.pack) porTipo[d.kind] = (porTipo[d.kind] ?? 0) + 1;
  }
  return { lecturas: drinks.length, porTienda, porTipo, fichas: catalog.length, fichasConEan: catalog.filter((c) => c.barcode).length };
}

/** SQL de carga de las lecturas (`import_market_drinks` de 0041), en partes; repetible (lo ya cargado se salta). */
export function marketDrinksLoadSql(drinks: readonly MarketDrink[], chunk = 500): string[] {
  const out: string[] = [];
  for (let i = 0; i < drinks.length; i += chunk) {
    const json = JSON.stringify(drinks.slice(i, i + chunk)).replace(/\$bebidas\$/g, '');
    out.push(`select import_market_drinks($bebidas$${json}$bebidas$::jsonb);\n`);
  }
  return out;
}
