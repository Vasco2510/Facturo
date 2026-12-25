/**
 * Alta por escaneo (bloque 157): qué proponer cuando se escanea un código que la tienda no tiene.
 *
 * Orden (bloque 188, `catalogLookup.ts`): el catálogo base propio, luego la **plantilla de bodega** (bloque 155): los
 * productos que ya se crearon desde ella (inactivos, con código interno 200…) y los ítems que todavía no se crearon,
 * buscados por nombre, marca y contenido; y la base pública en vivo (`productLookup.ts`), solo si está encendida. La persona siempre confirma o corrige la ficha antes de guardar.
 *
 * Asociar el código real a un producto de la plantilla puede hacerse de dos maneras:
 * - `replace` (lo normal): el producto cambia su código interno 200… por el real. El interno era solo un marcador
 *   hasta tener el producto en la mano, y nada lo usa todavía (no tiene ventas: nació inactivo).
 * - `extra`: el real se agrega como código adicional y el principal no cambia (para un producto que ya tiene un código
 *   real, o si ya imprimiste la etiqueta interna y quieres que ambos funcionen).
 *
 * Todo es puro: las pantallas (Registrar y el alta rápida de la Caja) solo muestran y llaman.
 */
import { PANTRY_TEMPLATE, pantryLabel, type PantryItem } from './pantryTemplate';
import { productLabel } from './productProfile';
import { noteWithSource, type LookupInfo } from './productLookup';
import { contentFromText, formFromProduct, isInternalCode, TEMPLATE_NOTE_PREFIX, type RegisterForm, type RegisterState } from './productRegister';
import { foldText } from './search';
import type { Product } from './types';

/** Lo que se sabe del producto escaneado, venga de la base pública o de lo que se escribió. */
export interface TemplateQuery {
  name: string;
  brand?: string;
  content?: string;
}

export type TemplateMatch =
  /** Producto ya creado desde la plantilla (o cualquiera parecido sin código real): se le asocia el código. */
  | { kind: 'product'; product: Product; score: number; modes: AssociateMode[]; mode: AssociateMode }
  /** Ítem de la plantilla que todavía no se creó: se crea con este código. */
  | { kind: 'item'; item: PantryItem; score: number };

export type AssociateMode = 'replace' | 'extra';

/** ¿Lo creó la plantilla y sigue esperando su código real? */
export const isTemplateProduct = (p: Pick<Product, 'note'>): boolean => p.note?.startsWith(TEMPLATE_NOTE_PREFIX) ?? false;

/** Formas de asociar un código a un producto: cambiar el interno solo si el principal es un 200…; si no, solo adicional. */
export function associateModes(p: Pick<Product, 'barcode'>): AssociateMode[] {
  return isInternalCode(p.barcode) ? ['replace', 'extra'] : ['extra'];
}

export const MODE_TEXT: Record<AssociateMode, { title: string; help: string }> = {
  replace: {
    title: 'Cambiar su código interno por este',
    help: 'El código interno 200… era solo un marcador hasta tener el producto en la mano: se reemplaza por el real.',
  },
  extra: {
    title: 'Agregarlo como código adicional',
    help: 'Los dos códigos abren el mismo producto; el principal no cambia (útil si ya imprimiste su etiqueta interna).',
  },
};

/** «500 ml», «0.5 L» y «500ml» son el mismo contenido: se comparan medidos. */
function contentKey(text: string | undefined): string {
  if (!text?.trim()) return '';
  const c = contentFromText(text);
  return c.amount > 0 ? `${c.amount}${c.unit}` : foldText(text).replace(/\s+/g, '');
}

/** Parecido de dos textos por palabras (Dice, de 0 a 1). Más estricto que el de duplicados: «Leche Gloria» no es «Leche evaporada Gloria». */
function dice(a: string, b: string): number {
  const words = (t: string) => new Set(foldText(t).split(/[^a-z0-9ñ.]+/).filter(Boolean));
  const ta = words(a);
  const tb = words(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

/** Desde este puntaje se propone el candidato de la plantilla. */
export const TEMPLATE_MATCH_MIN = 0.9;

/** Etiqueta con el contenido en su forma medida («0.5 L» → «500 ml») para comparar. */
const comparable = (p: Pick<Product, 'name' | 'brand' | 'content'>): string =>
  productLabel({ name: p.name, brand: p.brand, content: p.content?.trim() ? contentFromText(p.content).label : undefined });

/** Puntaje de 0 a 1 de que la consulta sea el candidato; 0 si la marca o el contenido se contradicen. */
export function matchScore(query: TemplateQuery, cand: Pick<Product, 'name' | 'brand' | 'content'>): number {
  const qb = foldText(query.brand ?? '');
  const cb = foldText(cand.brand ?? '');
  if (qb && cb && qb !== cb && !qb.includes(cb) && !cb.includes(qb)) return 0;
  const qc = contentKey(query.content);
  const cc = contentKey(cand.content);
  if (qc && cc && qc !== cc) return 0;
  const sim = dice(comparable({ name: query.name, brand: query.brand, content: query.content }), comparable(cand));
  // Si el contenido o la marca no están de un lado, no se puede confirmar: baja un poco, no se descarta.
  const unknown = (!qc || !cc ? 0.05 : 0) + (!qb || !cb ? 0.05 : 0);
  return Math.max(0, sim - unknown);
}

/**
 * Candidatos de la plantilla para lo escaneado: primero los productos que la plantilla ya creó (los que esperan código)
 * y los demás productos parecidos que no tienen un código real; después los ítems sin crear. Hasta `limit`.
 */
export function templateMatches(query: TemplateQuery, products: readonly Product[], items: readonly PantryItem[] = PANTRY_TEMPLATE, limit = 3): TemplateMatch[] {
  if (!query.name.trim()) return [];
  const out: TemplateMatch[] = [];
  for (const p of products) {
    const waiting = isTemplateProduct(p) || isInternalCode(p.barcode);
    const score = matchScore(query, p);
    if (score < TEMPLATE_MATCH_MIN) continue;
    // Un producto que ya tiene código real y no vino de la plantilla se avisa como duplicado (duplicateHints), no se propone.
    if (!waiting) continue;
    const modes = associateModes(p);
    out.push({ kind: 'product', product: p, score: score + (isTemplateProduct(p) ? 0.01 : 0), modes, mode: modes[0] });
  }
  const have = new Set(products.map((p) => foldText(productLabel(p))));
  for (const item of items) {
    if (have.has(foldText(pantryLabel(item)))) continue;
    const score = matchScore(query, item);
    if (score >= TEMPLATE_MATCH_MIN) out.push({ kind: 'item', item, score });
  }
  return out.sort((a, b) => b.score - a.score || (a.kind === 'product' ? -1 : 1)).slice(0, limit);
}

/** Consulta con lo que ya está en la ficha escrita. */
export const queryFromForm = (f: Pick<RegisterForm, 'name' | 'brand' | 'content'>): TemplateQuery => ({ name: f.name, brand: f.brand, content: f.content });

/** Consulta con lo que devolvió la base pública. */
export const queryFromInfo = (i: Pick<LookupInfo, 'name' | 'brand' | 'content'>): TemplateQuery => ({ name: i.name, brand: i.brand, content: i.content });

// ---------------------------------------------------------------------------------------------------------------
// Pasos del estado de Registrar

/**
 * Asocia el código escaneado a un producto de la plantilla: se abre ese producto para completarlo (precio, costo…) y al
 * guardar se aplica el cambio de código. Si el producto no tiene precio, la nota queda «falta precio».
 */
export function associateProduct(state: RegisterState, product: Product, mode: AssociateMode, suppliers: readonly { id: string; name: string }[]): RegisterState {
  const form = formFromProduct(product, suppliers);
  if (isTemplateProduct(product)) form.note = product.priceCents > 0 ? '' : 'De la plantilla: falta precio';
  const effective = associateModes(product).includes(mode) ? mode : 'extra';
  return {
    ...state,
    step: 'revisar',
    editingId: product.id,
    codeChange: { mode: effective, from: product.barcode },
    form,
    marks: {},
    leftover: [],
    warnings: [],
    error: undefined,
  };
}

/** Crea el ítem de la plantilla con el código escaneado: la ficha queda llena para confirmar y poner el precio. */
export function fromTemplateItem(state: RegisterState, item: PantryItem): RegisterState {
  const form: RegisterForm = {
    ...state.form,
    name: item.name,
    brand: item.brand ?? '',
    content: item.content ?? '',
    category: item.category,
    unit: item.unit,
  };
  return {
    ...state,
    step: 'revisar',
    form,
    marks: { name: 'media', brand: 'media', content: 'media', category: 'media' },
    error: undefined,
  };
}

/**
 * Llena la ficha con lo que propuso la base pública (solo los campos que la persona no corrigió a mano) y cita la
 * fuente en la nota (y la de la foto, solo si se va a traer). La foto no se baja aquí.
 */
export function applyLookupInfo(state: RegisterState, info: LookupInfo, withPhoto = false): RegisterState {
  const form = { ...state.form };
  const marks = { ...state.marks };
  const put = (f: 'name' | 'brand' | 'content' | 'category', v: string | undefined) => {
    if (!v || marks[f] === 'editado') return;
    form[f] = v;
    marks[f] = 'media';
  };
  put('name', info.name);
  put('brand', info.brand);
  put('content', info.content);
  put('category', info.category);
  form.note = noteWithSource(form.note, withPhoto, info);
  return { ...state, step: 'revisar', form, marks, fromLookup: true, error: undefined };
}

/** Texto de un candidato para la lista. */
export function matchText(m: TemplateMatch): string {
  return m.kind === 'product'
    ? `${productLabel(m.product)} (${m.product.active ? 'activo' : 'inactivo'}, código ${m.product.barcode})`
    : `${pantryLabel(m.item)} (de la plantilla, todavía sin crear)`;
}

