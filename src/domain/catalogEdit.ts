/**
 * Corregir el catálogo base (bloque 189): buscar, corregir una ficha, ocultarla y unir duplicados. Solo el dueño
 * escribe (igual que `save_catalog_base_item` de la migración 0035); el resto del personal con «productos» solo mira.
 * Lo corregido queda `edited` y una importación nueva no lo pisa.
 */
import { CATALOG_SOURCES, cleanCatalogItem, type CatalogBaseItem, type CatalogItemInput, type CatalogSource } from './catalogBase';
import type { PermissionSubject } from './permissions';
import { productLabel, type IgvKind } from './productProfile';
import { foldText } from './search';
import type { Unit } from './types';

/** ¿Puede corregir el catálogo base? Solo el dueño activo. */
export const canEditCatalog = (u: Pick<PermissionSubject, 'role' | 'active'> | null | undefined): boolean => !!u && u.active && u.role === 'owner';

export const catalogLabel = (i: Pick<CatalogBaseItem, 'name' | 'brand' | 'content'>): string => productLabel({ name: i.name, brand: i.brand, content: i.content });

export interface CatalogQuery {
  text: string;
  showHidden?: boolean;
  source?: CatalogSource | 'todas';
  /** Solo los corregidos a mano. */
  onlyEdited?: boolean;
}

/** Busca por palabras (todas deben estar) en nombre, marca, contenido, categoría y código. Hasta `limit`. */
export function searchCatalog(items: readonly CatalogBaseItem[], q: CatalogQuery, limit = 50): { items: CatalogBaseItem[]; total: number } {
  const words = foldText(q.text).split(/\s+/).filter(Boolean);
  const hits = items.filter((i) => {
    if (i.hidden && !q.showHidden) return false;
    if (q.source && q.source !== 'todas' && i.source !== q.source) return false;
    if (q.onlyEdited && !i.edited) return false;
    if (!words.length) return true;
    const hay = foldText(`${catalogLabel(i)} ${i.category ?? ''} ${i.barcode ?? ''}`);
    return words.every((w) => hay.includes(w));
  });
  hits.sort((a, b) => catalogLabel(a).localeCompare(catalogLabel(b), 'es'));
  return { items: hits.slice(0, limit), total: hits.length };
}

/** Grupos de ítems visibles con el mismo nombre completo (nombre + marca + contenido): candidatos a unir. */
export function catalogDuplicates(items: readonly CatalogBaseItem[], limit = 50): CatalogBaseItem[][] {
  const groups = new Map<string, CatalogBaseItem[]>();
  for (const i of items) {
    if (i.hidden) continue;
    const k = foldText(catalogLabel(i)).replace(/\s+/g, ' ').trim();
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  }
  return [...groups.values()].filter((g) => g.length > 1).slice(0, limit);
}

/** La ficha como texto para el formulario. */
export interface CatalogForm {
  name: string;
  brand: string;
  content: string;
  category: string;
  barcode: string;
  unit: Unit;
  igv: IgvKind;
  perishable: boolean;
  shelfLifeDays: string;
}

export const EMPTY_CATALOG_FORM: CatalogForm = { name: '', brand: '', content: '', category: '', barcode: '', unit: 'und', igv: 'gravado', perishable: false, shelfLifeDays: '' };

export function formFromItem(i: CatalogBaseItem): CatalogForm {
  return {
    name: i.name,
    brand: i.brand ?? '',
    content: i.content ?? '',
    category: i.category ?? '',
    barcode: i.barcode ?? '',
    unit: i.unit,
    igv: i.igv,
    perishable: i.perishable,
    shelfLifeDays: i.shelfLifeDays != null ? String(i.shelfLifeDays) : '',
  };
}

/** Formulario → ítem limpio (mismas reglas que la base), o el error en español. */
export function inputFromForm(f: CatalogForm, id?: string, hidden?: boolean): { item: CatalogItemInput } | { error: string } {
  const days = f.shelfLifeDays.trim();
  if (days && !/^\d+$/.test(days)) return { error: 'La vida útil va en días (un número entero)' };
  return cleanCatalogItem({
    ...(id ? { id } : {}),
    name: f.name,
    brand: f.brand,
    content: f.content,
    category: f.category,
    barcode: f.barcode,
    unit: f.unit,
    igv: f.igv,
    perishable: f.perishable,
    ...(days ? { shelfLifeDays: Number(days) } : {}),
    ...(hidden != null ? { hidden } : {}),
  });
}

/** El ítem tal cual, para guardarlo cambiando solo lo que se indique (ocultar, mostrar). */
export function inputFromItem(i: CatalogBaseItem, patch: Partial<CatalogItemInput> = {}): CatalogItemInput {
  return {
    id: i.id,
    ...(i.barcode ? { barcode: i.barcode } : {}),
    name: i.name,
    ...(i.brand ? { brand: i.brand } : {}),
    ...(i.content ? { content: i.content } : {}),
    ...(i.category ? { category: i.category } : {}),
    unit: i.unit,
    igv: i.igv,
    perishable: i.perishable,
    ...(i.shelfLifeDays != null ? { shelfLifeDays: i.shelfLifeDays } : {}),
    hidden: i.hidden,
    ...patch,
  };
}

/**
 * Unir dos fichas del mismo producto: se queda `keep`, completado con lo que le falte de `drop` (código, marca,
 * contenido, categoría, vida útil), y `drop` se oculta soltando su código (un código abre un solo ítem). Se guardan en
 * ese orden: primero `drop`, después `keep`. Con códigos distintos no se unen: son productos distintos.
 */
export function mergeCatalogItems(keep: CatalogBaseItem, drop: CatalogBaseItem): { drop: CatalogItemInput; keep: CatalogItemInput } | { error: string } {
  if (keep.id === drop.id) return { error: 'Elige dos fichas distintas' };
  if (keep.barcode && drop.barcode && keep.barcode !== drop.barcode) {
    return { error: 'Tienen códigos distintos: son productos distintos (si una sobra, ocúltala)' };
  }
  const { barcode: _code, ...dropRest } = inputFromItem(drop, { hidden: true });
  const fill = <K extends 'barcode' | 'brand' | 'content' | 'category' | 'shelfLifeDays'>(k: K) => (keep[k] == null && drop[k] != null ? { [k]: drop[k] } : {});
  return {
    drop: dropRest,
    keep: inputFromItem(keep, {
      ...fill('barcode'),
      ...fill('brand'),
      ...fill('content'),
      ...fill('category'),
      ...fill('shelfLifeDays'),
      ...(drop.perishable && !keep.perishable ? { perishable: true } : {}),
      hidden: false,
    }),
  };
}

/** Texto corto de la fuente para la lista («Open Food Facts · corregido»). */
export function sourceText(i: Pick<CatalogBaseItem, 'source' | 'edited' | 'hidden'>): string {
  return [CATALOG_SOURCES[i.source].label, ...(i.edited ? ['corregido'] : []), ...(i.hidden ? ['oculto'] : [])].join(' · ');
}
