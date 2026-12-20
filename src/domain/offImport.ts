/**
 * Limpieza de lo extraído de las descargas públicas de Open Food Facts y sus bases hermanas (bloque 187) para el
 * catálogo base (`catalog_base`, migración 0035). Todo puro: el script `scripts/catalog-build.ts` lee
 * `.cache/off/*-peru.jsonl`, llama a `buildCatalogRows` y escribe el SQL de carga.
 *
 * - Nombre, marca y contenido con las mismas reglas que la consulta en vivo (bloque 157: `parseOffProduct`).
 * - Categoría: primero por las etiquetas de la base (en inglés: `en:biscuits` → Galletas), después por el nombre
 *   (`guessCategory`, las palabras del dictado). Sin pista, queda vacía (se completa al crear el producto).
 * - Se descarta lo que no tiene nombre (menos de 3 letras) o tiene un código que no es de 8 a 14 dígitos.
 * - Si el contenido no vino aparte, se toma de la medida al final del nombre; un contenido sin unidad («660») se ignora.
 * - Un código repetido entre bases o dentro de una se queda con la ficha más completa (a igualdad: food > products > beauty).
 * - Se suman los ítems de la plantilla de bodega (sin código: verduras a granel y genéricos).
 */
import { isCatalogImage, type CatalogSource } from './catalogBase';
import { PANTRY_TEMPLATE, pantryKey, type PantryItem } from './pantryTemplate';
import { KNOWN_CATEGORIES } from './productDictation';
import { parseOffProduct } from './productLookup';
import { contentFromText } from './productRegister';
import type { IgvKind } from './productProfile';
import type { Unit } from './types';

/** Una línea de `.cache/off/<fuente>-peru.jsonl` (columnas del CSV oficial). */
export interface OffDumpRow {
  source: 'off' | 'opf' | 'obf';
  code: string;
  product_name?: string;
  product_name_es?: string;
  generic_name?: string;
  generic_name_es?: string;
  brands?: string;
  quantity?: string;
  categories_tags?: string;
  image_small_url?: string;
  image_url?: string;
  last_modified_t?: string;
}

/** Fila para `import_catalog_base` (nombres de columna de la base). */
export interface CatalogImportRow {
  source: CatalogSource;
  source_id: string;
  barcode?: string;
  name: string;
  brand?: string;
  content?: string;
  category?: string;
  unit: Unit;
  igv_kind: IgvKind;
  perishable: boolean;
  shelf_life_days?: number;
  image_url?: string;
  source_updated_at?: string;
}

/**
 * Etiquetas de categoría de Open Food Facts (en inglés) → nuestras categorías. Se busca cada palabra clave dentro de
 * cada etiqueta, de la más específica (la última) a la más general; gana la primera regla que calce.
 */
export const OFF_CATEGORY_RULES: readonly [string, readonly string[]][] = [
  ['Licores', ['alcoholic', 'beers', 'wines', 'spirits', 'pisco', 'liqueurs', 'rums', 'vodkas', 'whiskies']],
  ['Cuidado personal', ['cosmetic', 'shampoo', 'conditioner', 'toothpaste', 'deodorant', 'body-cream', 'soaps', 'diaper', 'sanitary', 'toilet-paper', 'personal-care', 'hair', 'skin', 'lotion', 'perfume', 'razor']],
  ['Limpieza', ['cleaning', 'detergent', 'dishwashing', 'laundry', 'bleach', 'disinfectant', 'fabric-softener', 'household-cleaners']],
  ['Mascotas', ['pet-food', 'dog-food', 'cat-food']],
  ['Embutidos', ['hams', 'sausages', 'salami', 'bacon', 'mortadella', 'cold-cuts', 'chorizo', 'hot-dogs', 'deli-meats', 'prepared-meats']],
  ['Lácteos', ['yogurt', 'milk', 'cheese', 'butter', 'dairies', 'dairy', 'cream', 'dulce-de-leche', 'milk-jams', 'margarines', 'edam']],
  ['Galletas', ['biscuit', 'cookie', 'crackers', 'wafer']],
  ['Golosinas', ['chocolate', 'candies', 'candy', 'confectioner', 'turron', 'gummi', 'lollipop', 'chewing-gum', 'marshmallow', 'sweets']],
  ['Snacks', ['snack', 'crisps', 'chips', 'popcorn', 'nuts', 'peanuts', 'extruded']],
  ['Panadería', ['bread', 'panettone', 'cakes', 'alfajores', 'pastries', 'toasts', 'buns', 'muffins']],
  ['Bebidas', ['beverage', 'sodas', 'waters', 'juices', 'nectars', 'energy-drinks', 'teas-drinks', 'iced-teas', 'sports-drinks']],
  ['Frutas y verduras', ['fresh-fruits', 'fresh-vegetables', 'blueberries', 'grapes', 'mangoes', 'avocados', 'bananas', 'citrus', 'apples', 'vegetables', 'fruits']],
  ['Abarrotes', ['rice', 'pasta', 'noodles', 'oils', 'fats', 'sugar', 'salt', 'flour', 'cereals', 'oats', 'quinoa', 'legumes', 'beans', 'lentils', 'sauces', 'mayonnaise', 'ketchup', 'mustard', 'condiments', 'spices', 'seasoning', 'canned', 'tunas', 'sardines', 'coffees', 'teas', 'cocoa', 'jelly', 'desserts-mixes', 'groceries', 'eggs', 'vinegars', 'soups', 'chia', 'seeds']],
];

/**
 * Categoría por las etiquetas (solo las de nuestra lista); undefined si ninguna calza. En inglés el sustantivo va al
 * final («milk-chocolates» es chocolate, «chocolate-milks» es leche): primero se mira cómo termina cada etiqueta y solo
 * después si la palabra aparece en cualquier parte.
 */
export function categoryFromTags(tags: string | undefined): string | undefined {
  const list = (tags ?? '')
    .split(',')
    .map((t) => t.trim().toLowerCase().replace(/^[a-z]{2}:/, ''))
    .filter(Boolean)
    .reverse();
  const ends = (tag: string, k: string) => tag === k || tag.endsWith(`-${k}`) || (tag.split('-').pop() ?? '').startsWith(k);
  for (const test of [ends, (tag: string, k: string) => tag.includes(k)])
    for (const tag of list) for (const [cat, keys] of OFF_CATEGORY_RULES) if (keys.some((k) => test(tag, k))) return cat;
  return undefined;
}

/** Medida al final del nombre («Maíz gigante 500 g», «Gaseosa 1.5L»). */
const TRAILING_MEASURE = /\s*(\d+(?:[.,]\d+)?)\s*(ml|l|lt|lts|g|gr|grs|kg)\.?$/i;

/** Arreglos al nombre y al contenido que la consulta en vivo no necesita (en la descarga hay más ruido). */
function tidy(name: string, content: string | undefined): { name: string; content?: string } {
  let n = name.replace(/\s+(x|de|con|y)$/i, '').trim();
  let c = content && /[a-z]/i.test(content) ? content : undefined; // «660» sin unidad no sirve
  if (!c) {
    const m = TRAILING_MEASURE.exec(n);
    if (m && m.index > 0) {
      c = contentFromText(`${m[1]} ${m[2]}`).label;
      n = n.slice(0, m.index).trim();
    }
  }
  return { name: n, ...(c ? { content: c } : {}) };
}

/** Fresco que no lleva IGV (frutas y verduras frescas: Apéndice I). Lo demás, gravado. */
const igvFor = (category: string | undefined): IgvKind => (category === 'Frutas y verduras' ? 'exonerado' : 'gravado');

const SOURCE_RANK: Record<OffDumpRow['source'], number> = { off: 0, opf: 1, obf: 2 };

/** Una fila de la descarga → fila del catálogo base, o el motivo por el que se descarta. */
export function rowFromDump(d: OffDumpRow): { row: CatalogImportRow } | { skip: 'sin_nombre' | 'codigo_invalido' } {
  const code = (d.code ?? '').trim();
  if (!/^\d{8,14}$/.test(code)) return { skip: 'codigo_invalido' };
  const info = parseOffProduct(
    {
      status: 1,
      product: {
        product_name: d.product_name,
        product_name_es: d.product_name_es,
        generic_name: d.generic_name,
        generic_name_es: d.generic_name_es,
        brands: d.brands,
        quantity: d.quantity,
        categories_tags: [],
      },
    },
    code,
    KNOWN_CATEGORIES,
  );
  if (!info) return { skip: 'sin_nombre' };
  const fixed = tidy(info.name, info.content || undefined);
  if (fixed.name.replace(/[^\p{L}]/gu, '').length < 3) return { skip: 'sin_nombre' };
  const category = categoryFromTags(d.categories_tags) ?? info.category;
  const image = [d.image_small_url, d.image_url].find(isCatalogImage);
  const t = Number(d.last_modified_t);
  return {
    row: {
      source: d.source,
      source_id: code,
      barcode: code,
      name: fixed.name.slice(0, 120),
      ...(info.brand ? { brand: info.brand.slice(0, 60) } : {}),
      ...(fixed.content ? { content: fixed.content.slice(0, 30) } : {}),
      ...(category ? { category } : {}),
      unit: 'und',
      igv_kind: igvFor(category),
      perishable: false,
      ...(image ? { image_url: image } : {}),
      ...(Number.isFinite(t) && t > 0 ? { source_updated_at: new Date(t * 1000).toISOString() } : {}),
    },
  };
}

/** Cuántos campos útiles tiene (para elegir entre fichas con el mismo código). */
const richness = (r: CatalogImportRow) => [r.brand, r.content, r.category, r.image_url].filter(Boolean).length;

/** Ítem de la plantilla → fila del catálogo base (sin código; la clave es su nombre completo). */
export function rowFromPantry(item: PantryItem): CatalogImportRow {
  return {
    source: 'plantilla',
    source_id: pantryKey(item).slice(0, 80),
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    ...(item.content ? { content: item.content } : {}),
    category: item.category,
    unit: item.unit,
    igv_kind: item.igv ?? 'gravado',
    perishable: item.perishable === true || item.shelfLifeDays != null,
    ...(item.shelfLifeDays != null ? { shelf_life_days: item.shelfLifeDays } : {}),
  };
}

export interface CatalogBuild {
  rows: CatalogImportRow[];
  summary: {
    leidas: number;
    descartadas: { sin_nombre: number; codigo_invalido: number };
    codigos_repetidos: number;
    con_categoria: number;
    de_la_plantilla: number;
    por_fuente: Record<string, number>;
  };
}

/** Todo junto: limpia, descarta, junta repetidos y suma la plantilla. El orden de salida es estable. */
export function buildCatalogRows(dump: readonly OffDumpRow[], pantry: readonly PantryItem[] = PANTRY_TEMPLATE): CatalogBuild {
  const byCode = new Map<string, CatalogImportRow>();
  const skipped = { sin_nombre: 0, codigo_invalido: 0 };
  let dup = 0;
  for (const d of dump) {
    const r = rowFromDump(d);
    if ('skip' in r) {
      skipped[r.skip]++;
      continue;
    }
    const prev = byCode.get(r.row.barcode!);
    if (prev) {
      dup++;
      const better =
        richness(r.row) > richness(prev) ||
        (richness(r.row) === richness(prev) && SOURCE_RANK[r.row.source as OffDumpRow['source']] < SOURCE_RANK[prev.source as OffDumpRow['source']]);
      if (!better) continue;
    }
    byCode.set(r.row.barcode!, r.row);
  }
  const pantryRows = new Map<string, CatalogImportRow>();
  for (const item of pantry) pantryRows.set(pantryKey(item), rowFromPantry(item));
  const rows = [...[...byCode.values()].sort((a, b) => a.barcode!.localeCompare(b.barcode!)), ...pantryRows.values()];
  const porFuente: Record<string, number> = {};
  for (const r of rows) porFuente[r.source] = (porFuente[r.source] ?? 0) + 1;
  return {
    rows,
    summary: {
      leidas: dump.length,
      descartadas: skipped,
      codigos_repetidos: dup,
      con_categoria: rows.filter((r) => r.category).length,
      de_la_plantilla: pantryRows.size,
      por_fuente: porFuente,
    },
  };
}

/**
 * SQL de carga por partes: `select import_catalog_base($catalogo$[...]$catalogo$::jsonb);`. Cada parte devuelve el
 * conteo de la base. El delimitador no puede aparecer en el texto (se quita por las dudas).
 */
export function catalogLoadSql(rows: readonly CatalogImportRow[], chunk = 500): string[] {
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const json = JSON.stringify(rows.slice(i, i + chunk)).replace(/\$catalogo\$/g, '');
    out.push(`select import_catalog_base($catalogo$${json}$catalogo$::jsonb);\n`);
  }
  return out;
}
