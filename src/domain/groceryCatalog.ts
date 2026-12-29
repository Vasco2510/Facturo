/**
 * Bloque 273 (pedido de V45C0 el 2026-12-29): productos de bodega (abarrotes, lácteos, bebidas, limpieza, cuidado
 * personal, snacks, golosinas, embutidos, panadería envasada, mascotas) con su código de barras y su precio en los
 * supermercados del Perú. Lo recolecta `scripts/mercado-productos.ts` en la PC, con las mismas reglas que las bebidas
 * (bloque 263): catálogo público VTEX de Plaza Vea, Makro, Wong y Metro, robots.txt, `MARKET_AGENT`, 1 consulta cada
 * 2 s por tienda. Tottus no se recorre: no publica el código de barras y sin código no sirve para escanear ni para
 * comparar precios.
 *
 * Aquí solo está lo puro:
 * - `groceryCategory` decide, por el nombre de la categoría de la tienda, a cuál de las nuestras va (o que no sirve:
 *   accesorios, canastas, pan del día…); `groceryPaths` arma las rutas VTEX a recorrer desde el árbol de categorías;
 * - `parseVtexGroceries` lee una página; `dedupeGroceries` deja una lectura por tienda y producto;
 * - `groceriesToCatalog` → una ficha por código de barras para el catálogo base (fuente «mercado»);
 * - `groceriesToMarketPrices` → lecturas para `market_prices` (0037), y `ownMarketPricesSql` las carga SOLO para los
 *   códigos que la bodega ya tiene (la app baja esa vista entera; el resto se queda en el archivo de .cache y entra en
 *   una carga posterior, cuando el producto se registre).
 */
import { cleanCatalogItem } from './catalogBase';
import { brandName, gtinValid, isPack } from './liquorCatalog';
import type { MarketPrice, MarketStoreId } from './marketPrices';
import type { CatalogImportRow } from './offImport';
import { presentationOf } from './productMatch';
import { foldText } from './search';
import type { Cents } from './types';

export type GroceryStoreId = 'plazavea' | 'makro' | 'wong' | 'metro';

export interface GroceryStore {
  id: GroceryStoreId;
  label: string;
  base: string;
}

export const GROCERY_STORES: readonly GroceryStore[] = [
  { id: 'plazavea', label: 'Plaza Vea', base: 'https://www.plazavea.com.pe' },
  { id: 'makro', label: 'Makro', base: 'https://www.makro.plazavea.com.pe' },
  { id: 'wong', label: 'Wong', base: 'https://www.wong.pe' },
  { id: 'metro', label: 'Metro', base: 'https://www.metro.pe' },
];

/** Nuestras categorías (las de `KNOWN_CATEGORIES`) que se recolectan. */
export type GroceryCategory = 'Abarrotes' | 'Lácteos' | 'Bebidas' | 'Limpieza' | 'Cuidado personal' | 'Snacks' | 'Galletas' | 'Golosinas' | 'Embutidos' | 'Panadería' | 'Mascotas';

export const VTEX_PAGE = 50;
/** VTEX no da más allá del producto 2 500 de una búsqueda: por eso se recorren subcategorías. */
export const VTEX_MAX_FROM = 2_450;
export const categoryTreePath = '/api/catalog_system/pub/category/tree/2';
export const vtexGroceryPath = (path: string, from: number) => `/api/catalog_system/pub/products/search/?fq=C:/${path}/&_from=${from}&_to=${from + VTEX_PAGE - 1}`;

/** Lo que no se recolecta aunque esté dentro de una categoría que sí. */
const SKIP_SUB = /\b(canasta|accesorio|packs? de regalo|regalo|bienestar sexual|pan de la casa|pasteleria|postres|tablas|depilacion|vitamina|salud|otras mascotas|electro)/;

/**
 * Nuestra categoría para «categoría › subcategoría» de la tienda; null si no es de bodega. La subcategoría manda
 * cuando es más precisa (Abarrotes › Galletas y Golosinas → Galletas; Quesos y Fiambres › Embutidos → Embutidos).
 */
export function groceryCategory(top: string, sub = ''): GroceryCategory | null {
  const t = foldText(top);
  const s = foldText(sub);
  if (SKIP_SUB.test(s)) return null;
  if (/vinos|licores|cervezas/.test(t)) return null; // las bebidas alcohólicas las recoge el bloque 263
  if (/mascota/.test(t)) return /comida|alimento|snack|premio|higiene/.test(s) ? 'Mascotas' : null;
  if (/snack|piqueo/.test(s)) return 'Snacks';
  if (/galleta/.test(s)) return 'Galletas';
  if (/golosina|chocolat|caramel|confite/.test(s)) return 'Golosinas';
  if (/fiambre|embutido|jamon|salame|salchich|chorizo|hot dog/.test(s) || /embutido/.test(t)) return 'Embutidos';
  if (/queso|lacteo|yogur|mantequilla/.test(t) || /queso|yogur|mantequilla|margarina/.test(s)) return 'Lácteos';
  if (/abarrote|desayuno/.test(t)) return 'Abarrotes';
  if (/bebida|aguas/.test(t)) return 'Bebidas';
  if (/limpieza/.test(t)) return 'Limpieza';
  if (/cuidado personal|higiene|belleza/.test(t)) return 'Cuidado personal';
  if (/panaderia/.test(t)) return 'Panadería';
  return null;
}

interface TreeNode {
  id: number;
  name: string;
  children: TreeNode[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function treeNodes(v: unknown): TreeNode[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).flatMap((n) => (typeof n.id === 'number' && typeof n.name === 'string' ? [{ id: n.id, name: n.name, children: treeNodes(n.children) }] : []));
}

export interface GroceryPath {
  /** Ruta de ids VTEX («431/436»): la subcategoría sola no la encuentra. */
  path: string;
  category: GroceryCategory;
  label: string;
}

/** Del árbol de categorías (profundidad 2) a las subcategorías que se recorren; sin hijos, la categoría entera. */
export function groceryPaths(tree: unknown): GroceryPath[] {
  const out: GroceryPath[] = [];
  for (const top of treeNodes(tree)) {
    const subs = top.children.length ? top.children : [{ id: top.id, name: '', children: [] }];
    for (const sub of subs) {
      const category = groceryCategory(top.name, sub.name);
      if (!category) continue;
      out.push({ path: sub.name ? `${top.id}/${sub.id}` : `${top.id}`, category, label: sub.name ? `${top.name} › ${sub.name}` : top.name });
    }
  }
  return out;
}

export interface MarketGrocery {
  store: GroceryStoreId;
  sku: string;
  name: string;
  brand?: string;
  content?: string;
  ean?: string;
  category: GroceryCategory;
  pack: boolean;
  priceCents: Cents;
  regularCents: Cents;
  available: boolean | null;
  url: string;
  at: string;
}

const str = (v: unknown, max = 160): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : undefined);
const soles = (v: unknown): Cents | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 && n < 100_000 ? Math.round(n * 100) : null;
};
const num = (n: number) => String(Math.round(n * 100) / 100);

/** «500 ml», «1 L», «250 g», «1 kg» desde el nombre; undefined si no lo dice. */
export function groceryContent(name: string): string | undefined {
  const p = presentationOf(name);
  if (!p || !(p.amount > 0)) return undefined;
  if (p.unit === 'ml') return p.amount > 20_000 ? undefined : p.amount >= 1000 ? `${num(p.amount / 1000)} L` : `${num(p.amount)} ml`;
  if (p.unit === 'g') return p.amount > 50_000 ? undefined : p.amount >= 1000 ? `${num(p.amount / 1000)} kg` : `${num(p.amount)} g`;
  return undefined;
}

/** Una página del catálogo VTEX → los productos que trae (su primer ítem y su primer vendedor con precio). */
export function parseVtexGroceries(json: unknown, store: GroceryStore, category: GroceryCategory, at: string): MarketGrocery[] {
  if (!Array.isArray(json)) return [];
  const out: MarketGrocery[] = [];
  for (const p of json) {
    if (!isObj(p)) continue;
    const name = str(p.productName);
    const sku = str(p.productId, 40);
    const item = (Array.isArray(p.items) ? p.items : []).find(isObj);
    if (!name || !sku || !item) continue;
    const sellers = Array.isArray(item.sellers) ? item.sellers.filter(isObj) : [];
    const offer = sellers.map((s) => s.commertialOffer).find(isObj);
    const price = offer ? soles(offer.Price) : null;
    if (!offer || price == null) continue;
    const list = soles(offer.ListPrice) ?? soles(offer.PriceWithoutDiscount) ?? price;
    const link = str(p.link, 300);
    const g: MarketGrocery = {
      store: store.id, sku, name, category, pack: isPack(name), priceCents: price, regularCents: Math.max(price, list),
      available: typeof offer.IsAvailable === 'boolean' ? offer.IsAvailable : null, url: link && link.startsWith(`${store.base}/`) ? link : '', at,
    };
    const brand = brandName(str(p.brand, 60));
    if (brand && !/^gen[eé]ric[oa]$/i.test(brand)) g.brand = brand;
    const content = groceryContent(name);
    if (content) g.content = content;
    const ean = str(item.ean, 14);
    if (gtinValid(ean)) g.ean = ean;
    out.push(g);
  }
  return out;
}

/** Una lectura por tienda y producto (el mismo producto sale en varias subcategorías): la última. */
export function dedupeGroceries(items: readonly MarketGrocery[]): MarketGrocery[] {
  const byKey = new Map<string, MarketGrocery>();
  for (const g of items) {
    const key = `${g.store}:${g.sku}`;
    const prev = byKey.get(key);
    if (!prev || prev.at <= g.at) byKey.set(key, g);
  }
  return [...byKey.values()].sort((a, b) => a.store.localeCompare(b.store) || a.name.localeCompare(b.name, 'es'));
}

const eanKey = (ean: string) => ean.replace(/^0+/, '');

/**
 * Una ficha por código de barras para el catálogo base (fuente «mercado»), sin packs ni productos sin código: el
 * nombre más corto entre las tiendas (suele ser el más limpio), la marca, el tamaño y la categoría más votada.
 */
export function groceriesToCatalog(items: readonly MarketGrocery[], at: string): CatalogImportRow[] {
  const groups = new Map<string, MarketGrocery[]>();
  for (const g of items) {
    if (g.pack || !g.ean) continue;
    const key = eanKey(g.ean);
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  const out: CatalogImportRow[] = [];
  for (const list of groups.values()) {
    const best = [...list].sort((a, b) => a.name.length - b.name.length || a.store.localeCompare(b.store))[0];
    const votes = new Map<GroceryCategory, number>();
    for (const g of list) votes.set(g.category, (votes.get(g.category) ?? 0) + 1);
    const category = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const c = cleanCatalogItem({
      barcode: best.ean,
      name: best.name.slice(0, 120),
      brand: list.find((g) => g.brand)?.brand,
      content: best.content ?? list.find((g) => g.content)?.content,
      category,
    });
    if (!('item' in c) || !c.item.barcode) continue;
    const i = c.item;
    out.push({
      source: 'mercado',
      source_id: `ean:${i.barcode}`.slice(0, 80),
      barcode: i.barcode,
      name: i.name,
      ...(i.brand ? { brand: i.brand } : {}),
      ...(i.content ? { content: i.content } : {}),
      category,
      unit: 'und',
      igv_kind: 'gravado',
      perishable: category === 'Lácteos' || category === 'Embutidos' || category === 'Panadería',
      source_updated_at: at,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

const PRICE_STORES = new Set<MarketStoreId>(['plazavea', 'metro', 'wong']);

/** Lecturas para `market_prices` (0037): solo las tiendas que esa tabla conoce, con código y sin packs. */
export function groceriesToMarketPrices(items: readonly MarketGrocery[]): MarketPrice[] {
  const out: MarketPrice[] = [];
  for (const g of items) {
    if (g.pack || !g.ean || !PRICE_STORES.has(g.store as MarketStoreId)) continue;
    out.push({
      store: g.store as MarketStoreId, barcode: g.ean, name: g.name, priceCents: g.priceCents, regularCents: g.regularCents,
      offer: g.regularCents > g.priceCents, available: g.available, url: g.url, at: g.at, match: 'codigo',
    });
  }
  return out;
}

/**
 * SQL que carga en `market_prices` solo las lecturas de códigos que la bodega ya tiene (código principal o extra de
 * `product_codes`). Repetible: `import_market_prices` salta lo ya cargado. Se puede volver a correr cuando se
 * registren más productos y entran sus precios.
 */
export function ownMarketPricesSql(prices: readonly MarketPrice[], chunk = 500): string {
  const out: string[] = [];
  for (let i = 0; i < prices.length; i += chunk) {
    const json = JSON.stringify(prices.slice(i, i + chunk)).replace(/\$precios\$/g, '');
    out.push(
      `select import_market_prices(coalesce((select jsonb_agg(x) from jsonb_array_elements($precios$${json}$precios$::jsonb) x ` +
        `where exists (select 1 from public.products p where p.barcode = x->>'barcode') ` +
        `or exists (select 1 from public.product_codes c where c.code = x->>'barcode')), '[]'::jsonb));\n`,
    );
  }
  return out.join('');
}

export interface GrocerySummary {
  lecturas: number;
  porTienda: Record<string, { productos: number; conEan: number; ofertas: number }>;
  porCategoria: Record<string, number>;
  fichas: number;
  precios: number;
}

export function grocerySummary(items: readonly MarketGrocery[], catalog: readonly CatalogImportRow[], prices: readonly MarketPrice[]): GrocerySummary {
  const porTienda: GrocerySummary['porTienda'] = {};
  const porCategoria: Record<string, number> = {};
  for (const g of items) {
    const s = (porTienda[g.store] ??= { productos: 0, conEan: 0, ofertas: 0 });
    s.productos++;
    if (g.ean) s.conEan++;
    if (g.regularCents > g.priceCents) s.ofertas++;
  }
  for (const c of catalog) if (c.category) porCategoria[c.category] = (porCategoria[c.category] ?? 0) + 1;
  return { lecturas: items.length, porTienda, porCategoria, fichas: catalog.length, precios: prices.length };
}
