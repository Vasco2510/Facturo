import { formatPEN } from './money';
import type { ProductDraft } from './productDictation';

/**
 * Guía para dictar un producto (bloque 192, docs/UX.md: reconocer antes que recordar y retroalimentación en vivo).
 * Mientras la persona habla se ve la lista de lo que conviene decir, y cada dato se marca cuando se entendió.
 * Sale del mismo lector del dictado (`parseProductDictation`) o de la ficha de la IA: la guía nunca adivina por su cuenta.
 */
export type GuideKey = 'name' | 'brand' | 'content' | 'price' | 'cost' | 'stock' | 'category' | 'supplier' | 'expiry';

export interface GuideItem {
  key: GuideKey;
  label: string;
  /** Cómo se dice, tal cual. */
  example: string;
  /** Sin esto no se puede guardar el producto. */
  required: boolean;
}

export const GUIDE_ITEMS: readonly GuideItem[] = [
  { key: 'name', label: 'Qué es', example: '«gaseosa»', required: true },
  { key: 'brand', label: 'Marca', example: '«Inca Kola»', required: false },
  { key: 'content', label: 'Contenido', example: '«de 500 ml», «de 1 kilo»', required: false },
  { key: 'price', label: 'Precio de venta', example: '«la vendo a 3.50»', required: true },
  { key: 'cost', label: 'Costo', example: '«me cuesta 2.80»', required: false },
  { key: 'stock', label: 'Cuántos tienes', example: '«tengo 24»', required: false },
  { key: 'category', label: 'Categoría', example: '«bebidas» (si no la dices, se adivina)', required: false },
  { key: 'supplier', label: 'Proveedor', example: '«proveedor Lindley»', required: false },
  { key: 'expiry', label: 'Vencimiento', example: '«vence el 15 de marzo»', required: false },
];

/** Frase de ejemplo completa, para mostrar arriba de la guía. */
export const GUIDE_EXAMPLE = '«Gaseosa Inca Kola de 500 ml, me cuesta 2.80 y la vendo a 3.50, tengo 24, proveedor Lindley»';

export interface GuideRow extends GuideItem {
  done: boolean;
  /** Lo entendido, para mostrarlo junto al ✓ («S/ 3.50»). */
  heard?: string;
  /** Se entendió con dudas: revisar. */
  unsure?: boolean;
}

export interface DictationGuide {
  rows: GuideRow[];
  /** Obligatorios que faltan (etiquetas), para «Falta decir: …». */
  missing: string[];
  done: number;
}

function heard(draft: ProductDraft, key: GuideKey): { value: string; unsure: boolean } | null {
  const f = (v: { value: unknown; confidence: string } | undefined, text: (x: never) => string) =>
    v ? { value: text(v.value as never), unsure: v.confidence === 'baja' } : null;
  switch (key) {
    case 'name': return f(draft.name, (v: string) => v);
    case 'brand': return f(draft.brand, (v: string) => v);
    case 'content': return f(draft.content, (v: { label: string }) => v.label);
    case 'price': return f(draft.priceCents, (v: number) => formatPEN(v));
    case 'cost': return f(draft.costCents, (v: number) => formatPEN(v));
    case 'stock': return f(draft.stock, (v: number) => String(v));
    case 'category': return f(draft.category, (v: { name: string }) => v.name);
    case 'supplier': return f(draft.supplier, (v: { name: string; isNew: boolean }) => (v.isNew ? `${v.name} (nuevo)` : v.name));
    case 'expiry': return f(draft.expiry, (v: string) => v.split('-').reverse().join('/'));
  }
}

/**
 * `draft` = lo entendido hasta ahora (null = todavía nada). `omit` = datos que en esa pantalla no se piden (el
 * formulario de Productos no registra vencimientos: van al recibir mercadería).
 */
export function dictationGuide(draft: ProductDraft | null, omit: readonly GuideKey[] = []): DictationGuide {
  const rows: GuideRow[] = GUIDE_ITEMS.filter((i) => !omit.includes(i.key)).map((item) => {
    const h = draft ? heard(draft, item.key) : null;
    return h ? { ...item, done: true, heard: h.value, ...(h.unsure ? { unsure: true } : {}) } : { ...item, done: false };
  });
  return {
    rows,
    missing: rows.filter((r) => r.required && !r.done).map((r) => r.label.toLowerCase()),
    done: rows.filter((r) => r.done).length,
  };
}

/** «Falta decir: precio de venta» / null si ya está lo obligatorio. */
export function guideHint(g: DictationGuide): string | null {
  return g.missing.length ? `Falta decir: ${g.missing.join(' y ')}` : null;
}

/** Lo que el dictado llena en el formulario de Vitrina › Productos (textos, como los guarda el formulario). */
export interface FormDictationPatch {
  name?: string;
  category?: string;
  price?: string;
  cost?: string;
  stock?: string;
  minStock?: string;
  unit?: 'und' | 'kg';
  supplierId?: string;
  brand?: string;
  content?: string;
  note?: string;
}

const money = (c: number) => (c / 100).toFixed(2);

/**
 * Del borrador del dictado a los campos del formulario. Solo trae lo que se dijo (lo demás no se toca: la persona ya
 * pudo haberlo escrito) y avisa lo que el formulario no puede guardar así (proveedor nuevo, vencimiento).
 */
export function formPatchFromDraft(draft: ProductDraft): { patch: FormDictationPatch; notes: string[] } {
  const patch: FormDictationPatch = {};
  const notes: string[] = [];
  if (draft.name) patch.name = draft.name.value;
  if (draft.brand) patch.brand = draft.brand.value;
  if (draft.content) patch.content = draft.content.value.label;
  if (draft.category) patch.category = draft.category.value.name;
  if (draft.priceCents) patch.price = money(draft.priceCents.value);
  if (draft.costCents) patch.cost = money(draft.costCents.value);
  if (draft.stock) patch.stock = String(draft.stock.value);
  if (draft.minStock) patch.minStock = String(draft.minStock.value);
  if (draft.note) patch.note = draft.note.value;
  // La unidad «und» es la que el lector supone si no se dijo nada: solo se cambia si se dijo «kilo», «a granel»…
  if (draft.unit.value === 'kg' || draft.unit.confidence === 'alta') patch.unit = draft.unit.value;
  if (draft.supplier) {
    if (draft.supplier.value.id) patch.supplierId = draft.supplier.value.id;
    else notes.push(`El proveedor «${draft.supplier.value.name}» todavía no existe: créalo en Cuentas › Inventario › Proveedores o elige uno de la lista.`);
  }
  if (draft.expiry) notes.push('El vencimiento se anota al recibir la mercadería (Cuentas › Inventario) o en Vitrina › Registrar.');
  notes.push(...draft.warnings);
  return { patch, notes };
}
