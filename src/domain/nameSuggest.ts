/**
 * Bloque 264 (Fase 5, pedido de V45C0 el 2026-12-27): el campo «Nombre» de Registrar busca mientras se escribe, a
 * media palabra («pis queir» → «Pisco Quebranta Santiago Queirolo 750 ml»), en el catálogo base del celular (Open Food
 * Facts, bebidas del mercado del bloque 263…) y en la plantilla de bodega. Elegir una sugerencia llena la ficha:
 * nombre corto, marca, contenido y categoría (y el código si la ficha lo trae y el producto aún no tiene uno real).
 *
 * Es puro: `buildNameIndex` prepara las palabras una sola vez (miles de fichas) y `searchNames` busca en ellas.
 */
import type { CatalogBaseItem } from './catalogBase';
import { pantryKey, type PantryItem } from './pantryTemplate';
import { productLabel } from './productProfile';
import { foldSizes, foldText } from './search';
import type { RegisterState } from './productRegister';
import type { Unit } from './types';

export interface NameCandidate {
  /** Clave estable (para la lista de la pantalla). */
  key: string;
  /** Nombre corto, sin la marca ni el tamaño (van en su campo). */
  name: string;
  brand?: string;
  content?: string;
  category?: string;
  unit: Unit;
  barcode?: string;
  /** De dónde sale: «Supermercados del Perú», «Plantilla de bodega», «Open Food Facts»… */
  from: string;
}

interface Indexed {
  c: NameCandidate;
  label: string;
  words: string[];
  brandWords: string[];
}

export interface NameIndex {
  items: Indexed[];
}

/** Palabras de envase que sobran en un nombre del supermercado («Botella», «Lata»). */
const CONTAINER = /\b(botella|botellita|lata|bot|vidrio|descartable|pet|caja|tetrapak|tetra pak|doypack|sachet|bolsa|frasco|und|unidad)\b/gi;
const SIZE = /\b\d+(?:[.,]\d+)?\s*(?:ml|cl|l|lt|lts|litros?|g|gr|grs|kg|kilos?|oz|cc)\b/gi;

/**
 * El nombre corto de una ficha: sin las palabras de la marca, el tamaño ni el envase, y sin MAYÚSCULAS sostenidas
 * («Pisco QUEIROLO Quebranta Botella 750ml», marca «Santiago Queirolo» → «Pisco Quebranta»). Si se quedara vacío,
 * vuelve el nombre original.
 */
export function shortName(name: string, brand?: string): string {
  let out = name.replace(SIZE, ' ').replace(CONTAINER, ' ');
  for (const w of (brand ?? '').split(/\s+/).filter((x) => x.length >= 3)) {
    out = out.replace(new RegExp(`(^|\\s)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'gi'), ' ');
  }
  out = out.replace(/\s+/g, ' ').replace(/^[\s,.\-–]+|[\s,.\-–]+$/g, '').trim();
  if (!out) return name.trim();
  // «QUEBRANTA» → «Quebranta»; las siglas cortas («IPA», «XO») se quedan.
  out = out.replace(/\p{Lu}{4,}/gu, (w) => w[0] + w.slice(1).toLocaleLowerCase('es'));
  return out[0].toLocaleUpperCase('es') + out.slice(1);
}

const wordsOf = (text: string) => foldSizes(foldText(text)).split(/[^a-z0-9ñ.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);

/** Candidato desde una ficha del catálogo base (las ocultas no se proponen). */
export function candidateFromCatalog(i: CatalogBaseItem, from: string): NameCandidate | null {
  if (i.hidden) return null;
  return {
    key: `cb:${i.id}`,
    name: shortName(i.name, i.brand),
    ...(i.brand ? { brand: i.brand } : {}),
    ...(i.content ? { content: i.content } : {}),
    ...(i.category ? { category: i.category } : {}),
    unit: i.unit,
    ...(i.barcode ? { barcode: i.barcode } : {}),
    from,
  };
}

export function candidateFromPantry(p: PantryItem): NameCandidate {
  return {
    key: `pl:${pantryKey(p)}`,
    name: p.name,
    ...(p.brand ? { brand: p.brand } : {}),
    ...(p.content ? { content: p.content } : {}),
    category: p.category,
    unit: p.unit,
    from: 'Plantilla de bodega',
  };
}

/** Prepara las palabras de cada candidato. Si dos dicen lo mismo (nombre + marca + tamaño), queda el primero. */
export function buildNameIndex(candidates: readonly NameCandidate[]): NameIndex {
  const seen = new Set<string>();
  const items: Indexed[] = [];
  for (const c of candidates) {
    const label = productLabel(c);
    const k = foldText(label);
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({ c, label, words: wordsOf(label), brandWords: wordsOf(c.brand ?? '') });
  }
  return { items };
}

/** Mínimo de letras para empezar a sugerir. */
export const NAME_SUGGEST_MIN = 2;

/**
 * Candidatos para lo escrito: cada palabra escrita tiene que ser el comienzo de alguna palabra del candidato (en
 * cualquier orden). Primero los que empiezan igual que lo escrito, luego los que nombran la marca, luego los más
 * cortos. `exclude` saca los que ya están registrados (por nombre completo plegado).
 */
export function searchNames(index: NameIndex, query: string, opts: { limit?: number; exclude?: ReadonlySet<string> } = {}): NameCandidate[] {
  const q = wordsOf(query);
  if (q.join('').length < NAME_SUGGEST_MIN) return [];
  const limit = opts.limit ?? 6;
  const scored: { c: NameCandidate; score: number; len: number; label: string }[] = [];
  for (const it of index.items) {
    if (!q.every((w) => it.words.some((x) => x.startsWith(w)))) continue;
    if (opts.exclude?.has(foldText(it.label))) continue;
    let score = 0;
    if (it.words[0]?.startsWith(q[0])) score += 2;
    if (q.some((w) => it.brandWords.some((b) => b.startsWith(w)))) score += 1;
    if (q.every((w) => it.words.includes(w))) score += 1;
    scored.push({ c: it.c, score, len: it.label.length, label: it.label });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.len - b.len || a.label.localeCompare(b.label, 'es'))
    .slice(0, limit)
    .map((s) => s.c);
}

/** Texto de la sugerencia en la lista: «Pisco Quebranta · Santiago Queirolo · 750 ml». */
export function candidateText(c: NameCandidate): string {
  return [c.name, c.brand, c.content].filter(Boolean).join(' · ');
}

/**
 * Elegir una sugerencia en Registrar: llena nombre, marca, contenido, categoría y unidad (marcados «media»: vienen
 * de una ficha, hay que mirarlos). Si el producto todavía va con un código interno 200… y la ficha trae su EAN, lo
 * propone como código, con un aviso para confirmarlo con el lector.
 */
export function applyNameCandidate(state: RegisterState, c: NameCandidate): RegisterState {
  const form = {
    ...state.form,
    name: c.name,
    brand: c.brand ?? '',
    content: c.content ?? '',
    category: c.category ?? state.form.category,
    unit: c.unit,
  };
  const marks = { ...state.marks, name: 'media', brand: 'media', content: 'media', category: 'media', unit: 'media' } as const;
  const takeCode = !!c.barcode && state.codeSource === 'interno' && !state.editingId;
  const warnings = takeCode ? [...state.warnings.filter((w) => !w.startsWith('Código tomado')), `Código tomado de la ficha (${c.barcode}): confírmalo pasando el lector por el producto.`] : state.warnings;
  return { ...state, form, marks: { ...marks }, warnings, error: undefined, ...(takeCode ? { barcode: c.barcode!, codeSource: 'escaneo' as const } : {}) };
}
