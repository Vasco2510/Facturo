/**
 * Catálogo base (bloque 186): productos de referencia comunes a las tiendas, en nuestra propia base. Vienen de las
 * descargas públicas de Open Food Facts y sus bases hermanas (productos vendidos en Perú) y de la plantilla de bodega;
 * el dueño puede corregirlos (quedan `edited` y una importación nueva no los pisa) u ocultarlos.
 *
 * Las reglas de `cleanCatalogItem` repiten `pos_catalog_item_problem` de la migración 0035.
 */
import type { IgvKind } from './productProfile';
import type { Unit } from './types';

export type CatalogSource = 'off' | 'opf' | 'obf' | 'plantilla' | 'mercado' | 'manual';

export const CATALOG_SOURCES: Record<CatalogSource, { label: string; credit?: string }> = {
  off: { label: 'Open Food Facts', credit: 'Datos: Open Food Facts (ODbL)' },
  opf: { label: 'Open Products Facts', credit: 'Datos: Open Products Facts (ODbL)' },
  obf: { label: 'Open Beauty Facts', credit: 'Datos: Open Beauty Facts (ODbL)' },
  plantilla: { label: 'Plantilla de bodega' },
  mercado: { label: 'Supermercados del Perú' },
  manual: { label: 'Agregado a mano' },
};

export interface CatalogBaseItem {
  id: string;
  source: CatalogSource;
  sourceId: string;
  barcode?: string;
  name: string;
  brand?: string;
  content?: string;
  category?: string;
  unit: Unit;
  igv: IgvKind;
  perishable: boolean;
  shelfLifeDays?: number;
  imageUrl?: string;
  /** Corregido a mano: una importación nueva no lo pisa. */
  edited: boolean;
  hidden: boolean;
  updatedAt: string;
}

/** Lo que se puede escribir (corregir o agregar a mano). */
export interface CatalogItemInput {
  id?: string;
  barcode?: string;
  name: string;
  brand?: string;
  content?: string;
  category?: string;
  unit?: Unit;
  igv?: IgvKind;
  perishable?: boolean;
  shelfLifeDays?: number;
  hidden?: boolean;
}

export const CATALOG_LIMITS = { name: 120, brand: 60, content: 30, category: 60 } as const;

const IMAGE_RE = /^https:\/\/images\.open(food|products|beauty)facts\.org\//;

/** ¿Es una foto de las bases Open Facts? (lo único que acepta la base). */
export const isCatalogImage = (url: unknown): url is string => typeof url === 'string' && IMAGE_RE.test(url);

const opt = (v: string | undefined): string | undefined => {
  const t = v?.trim();
  return t ? t : undefined;
};

/** Limpia y valida un ítem para corregirlo o agregarlo. Mismas reglas que la base. */
export function cleanCatalogItem(raw: CatalogItemInput): { item: CatalogItemInput } | { error: string } {
  const name = raw.name?.trim() ?? '';
  if (!name || name.length > CATALOG_LIMITS.name) return { error: `El nombre es obligatorio (hasta ${CATALOG_LIMITS.name} letras)` };
  const barcode = opt(raw.barcode);
  if (barcode && !/^\d{8,14}$/.test(barcode)) return { error: 'El código debe tener de 8 a 14 dígitos' };
  const brand = opt(raw.brand);
  if (brand && brand.length > CATALOG_LIMITS.brand) return { error: `La marca es muy larga (hasta ${CATALOG_LIMITS.brand})` };
  const content = opt(raw.content);
  if (content && content.length > CATALOG_LIMITS.content) return { error: `El contenido es muy largo (hasta ${CATALOG_LIMITS.content})` };
  const category = opt(raw.category);
  if (category && category.length > CATALOG_LIMITS.category) return { error: `La categoría es muy larga (hasta ${CATALOG_LIMITS.category})` };
  const unit = raw.unit ?? 'und';
  if (unit !== 'und' && unit !== 'kg') return { error: 'Unidad inválida' };
  const igv = raw.igv ?? 'gravado';
  if (!['gravado', 'exonerado', 'inafecto'].includes(igv)) return { error: 'Afectación del IGV inválida' };
  const days = raw.shelfLifeDays;
  if (days != null && (!Number.isInteger(days) || days < 1 || days > 3650)) return { error: 'La vida útil es de 1 a 3650 días' };
  return {
    item: {
      ...(raw.id ? { id: raw.id } : {}),
      ...(barcode ? { barcode } : {}),
      name,
      ...(brand ? { brand } : {}),
      ...(content ? { content } : {}),
      ...(category ? { category } : {}),
      unit,
      igv,
      perishable: raw.perishable === true || days != null,
      ...(days != null ? { shelfLifeDays: days } : {}),
      ...(raw.hidden != null ? { hidden: raw.hidden } : {}),
    },
  };
}

type Row = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** Fila de `catalog_base` → ítem. Desconfía de lo que llega (valores fuera de lista vuelven a lo de fábrica). */
export function catalogItemFromRow(r: Row): CatalogBaseItem {
  const source = (['off', 'opf', 'obf', 'plantilla', 'mercado', 'manual'] as const).find((s) => s === r.source) ?? 'manual';
  const igv = (['gravado', 'exonerado', 'inafecto'] as const).find((s) => s === r.igv_kind) ?? 'gravado';
  const days = typeof r.shelf_life_days === 'number' ? r.shelf_life_days : undefined;
  return {
    id: String(r.id),
    source,
    sourceId: String(r.source_id ?? ''),
    ...(str(r.barcode) ? { barcode: String(r.barcode) } : {}),
    name: String(r.name ?? ''),
    ...(str(r.brand) ? { brand: String(r.brand) } : {}),
    ...(str(r.content) ? { content: String(r.content) } : {}),
    ...(str(r.category) ? { category: String(r.category) } : {}),
    unit: r.unit === 'kg' ? 'kg' : 'und',
    igv,
    perishable: r.perishable === true,
    ...(days != null ? { shelfLifeDays: days } : {}),
    ...(isCatalogImage(r.image_url) ? { imageUrl: r.image_url } : {}),
    edited: r.edited === true,
    hidden: r.hidden === true,
    updatedAt: String(r.updated_at ?? ''),
  };
}

/** Ítem limpio → argumento de `save_catalog_base_item`. */
export function catalogItemToRow(i: CatalogItemInput): Row {
  return {
    ...(i.id ? { id: i.id } : {}),
    barcode: i.barcode ?? null,
    name: i.name,
    brand: i.brand ?? null,
    content: i.content ?? null,
    category: i.category ?? null,
    unit: i.unit ?? 'und',
    igv_kind: i.igv ?? 'gravado',
    perishable: i.perishable ?? false,
    shelf_life_days: i.shelfLifeDays ?? null,
    ...(i.hidden != null ? { hidden: i.hidden } : {}),
  };
}

/** Cita de la fuente para mostrar o guardar en la nota del producto (vacía para la plantilla y lo manual). */
export const catalogCredit = (i: Pick<CatalogBaseItem, 'source'>): string => CATALOG_SOURCES[i.source].credit ?? '';
