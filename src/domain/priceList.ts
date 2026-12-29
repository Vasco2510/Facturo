import { productLabel } from './productProfile';
import { NO_CATEGORY } from './reports';
import { formatPEN } from './money';
import type { Product } from './types';
import { tiersSummary } from './wholesale';

/** Lista de precios imprimible (bloque 78): por categoría, con nombre, código y precio (y por mayor si hay). */
export interface PriceListItem {
  productId: string;
  name: string;
  code: string;
  price: string; // "S/ 4.50"
  unit: string; // "c/u" o "el kg"
  wholesale: string; // "x12: S/ 4.20 · x24: S/ 4.00", o ''
}

export interface PriceListSection {
  category: string;
  items: PriceListItem[];
}

export interface PriceListOptions {
  /** Solo esta categoría ('' o undefined: todas). Usa NO_CATEGORY para los productos sin categoría. */
  category?: string;
  /** Incluir productos inactivos (por defecto no: no se venden). */
  includeInactive?: boolean;
}

const categoryOf = (p: Product) => p.category?.trim() || NO_CATEGORY;

export function priceListItem(p: Product): PriceListItem {
  return {
    productId: p.id,
    name: productLabel(p),
    code: p.barcode,
    price: formatPEN(p.priceCents),
    unit: p.unit === 'kg' ? 'el kg' : 'c/u',
    wholesale: tiersSummary(p.wholesale, p.unit),
  };
}

/** Secciones por categoría en orden alfabético ("Sin categoría" al final), productos por nombre. */
export function priceList(products: Product[], opts: PriceListOptions = {}): PriceListSection[] {
  const groups = new Map<string, Product[]>();
  for (const p of products) {
    if (!opts.includeInactive && !p.active) continue;
    const c = categoryOf(p);
    if (opts.category && c !== opts.category) continue;
    const list = groups.get(c) ?? [];
    list.push(p);
    groups.set(c, list);
  }
  return [...groups]
    .sort(([a], [b]) => (a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : a.localeCompare(b, 'es')))
    .map(([category, list]) => ({
      category,
      items: list.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })).map(priceListItem),
    }));
}

export function priceListCount(sections: PriceListSection[]): number {
  return sections.reduce((n, s) => n + s.items.length, 0);
}

/** Título de la lista: "Lista de precios · Abarrotes · 16/12/2026". */
export function priceListTitle(category: string | undefined, day: string): string {
  const [y, m, d] = day.split('-');
  return ['Lista de precios', category || null, `${d}/${m}/${y}`].filter(Boolean).join(' · ');
}
