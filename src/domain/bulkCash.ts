/**
 * Granel en la Caja (bloque 151): lo que muestra el botón «Sin código». Funciones puras: la cuadrícula de productos,
 * las formas de venta de cada uno (la última usada primero), el teclado numérico y lo que el vendedor debe entregar.
 * La venta en sí la calcula `domain/bulk.ts` (la misma que usa el repositorio al cobrar).
 */
import { bulkOf, MAX_PORTIONS, sellByAmount, sellByPortion, sellByWeight, type BulkSale } from './bulk';
import { formatPEN, parsePEN } from './money';
import { parseQty, type ScaleConfig } from './scale';
import { weighUpToText } from './portionGuide';
import type { Cents, Product } from './types';

/** Qué se está escogiendo: peso, monto o una porción concreta. */
export type BulkChoice = { form: 'weight' } | { form: 'amount' } | { form: 'portion'; portionId: string };

export const choiceKey = (c: BulkChoice): string => (c.form === 'portion' ? `portion:${c.portionId}` : c.form);

export interface BulkOption {
  key: string;
  choice: BulkChoice;
  label: string; // «Por peso», «Por monto», «Atado chico · S/ 0.50»
  detail?: string; // «≈ 3 tallos · 150 g»
}

/** Productos que se venden sin código: los de kg activos (con buscador), los usados hace poco primero. */
export function bulkGridProducts(products: Product[], recentIds: string[] = [], filter = ''): Product[] {
  const q = filter.trim().toLowerCase();
  const rank = new Map(recentIds.map((id, i) => [id, i]));
  return products
    .filter((p) => p.active && p.unit === 'kg' && (!q || p.name.toLowerCase().includes(q) || (p.category ?? '').toLowerCase().includes(q)))
    .sort((a, b) => {
      const ra = rank.get(a.id) ?? Infinity;
      const rb = rank.get(b.id) ?? Infinity;
      return ra !== rb ? ra - rb : a.name.localeCompare(b.name, 'es');
    });
}

/** Las formas que permite el producto, con la última usada primero (después: peso, monto y porciones en su orden). */
export function bulkOptions(p: Pick<Product, 'unit' | 'bulk' | 'name' | 'priceCents'>, lastKey?: string): BulkOption[] {
  const b = bulkOf(p);
  if (!b) return [];
  const out: BulkOption[] = [];
  if (b.byWeight) out.push({ key: 'weight', choice: { form: 'weight' }, label: 'Por peso', detail: `${formatPEN(p.priceCents)} el kg` });
  if (b.byAmount) out.push({ key: 'amount', choice: { form: 'amount' }, label: 'Por monto', detail: 'Cuánto quiere gastar' });
  for (const x of b.portions.slice(0, MAX_PORTIONS)) {
    const bits = [x.pieces ? `≈ ${x.pieces} ${x.pieces === 1 ? 'unidad' : 'unidades'}` : '', `${x.grams} g`].filter(Boolean);
    out.push({ key: `portion:${x.id}`, choice: { form: 'portion', portionId: x.id }, label: `${x.name} · ${formatPEN(x.priceCents)}`, detail: bits.join(' · ') });
  }
  const i = out.findIndex((o) => o.key === lastKey);
  return i > 0 ? [out[i], ...out.slice(0, i), ...out.slice(i + 1)] : out;
}

// ── Teclado numérico grande ─────────────────────────────────────────────────

export type KeypadMode = 'kg' | 'money' | 'count';
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back' | 'clear';

export const KEYPAD_LAYOUT: KeypadKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'back'];

const DECIMALS: Record<KeypadMode, number> = { kg: 3, money: 2, count: 0 };

/** Aplica una tecla al texto que se va escribiendo: sin ceros de más, con los decimales que admite cada modo. */
export function keypadPress(text: string, key: KeypadKey, mode: KeypadMode): string {
  if (key === 'clear') return '';
  if (key === 'back') return text.slice(0, -1);
  if (key === '.') {
    if (mode === 'count' || text.includes('.')) return text;
    return (text === '' ? '0' : text) + '.';
  }
  if (text.length >= 8) return text;
  const dot = text.indexOf('.');
  if (dot >= 0 && text.length - dot - 1 >= DECIMALS[mode]) return text;
  if (text === '0') return key === '0' ? text : key;
  return text + key;
}

/** Montos rápidos para vender por monto. */
export const AMOUNT_SHORTCUTS: Cents[] = [50, 100, 200, 500];

export interface BulkPreview {
  sale: BulkSale | null;
  /** Lo que ve el vendedor: qué entregar, o por qué todavía no se puede. */
  text: string;
  error: boolean;
  /** Con balanza y venta por monto: «Pesa hasta 167 g» (bloque 152). */
  weighHint?: string;
}

/** Qué entregar y cuánto cobrar con lo que lleva escrito el teclado (vacío = todavía nada). */
export function bulkPreview(p: Product, choice: BulkChoice, typed: string, scale?: Pick<ScaleConfig, 'enabled'>): BulkPreview {
  const empty = (text: string): BulkPreview => ({ sale: null, text, error: false });
  let r: BulkSale | { error: string };
  if (choice.form === 'weight') {
    const kg = parseQty(typed);
    if (!typed || !Number.isFinite(kg)) return empty('Escribe el peso en kg (por ejemplo 0.750)');
    r = sellByWeight(p, kg);
  } else if (choice.form === 'amount') {
    const cents = typed ? parsePEN(typed) : null;
    if (!typed) return empty('Escribe cuánto quiere gastar el cliente');
    if (cents == null || cents <= 0) return { sale: null, text: 'Monto inválido', error: true };
    r = sellByAmount(p, cents);
  } else {
    const count = typed ? Number(typed) : 1;
    if (!Number.isInteger(count) || count < 1) return { sale: null, text: 'Escribe cuántas porciones (1, 2, 3…)', error: true };
    r = sellByPortion(p, choice.portionId, count);
  }
  if ('error' in r) return { sale: null, text: r.error, error: true };
  return { sale: r, text: r.text, error: false, ...(scale?.enabled && r.form === 'amount' ? { weighHint: weighUpToText(r.grams) } : {}) };
}

// ── Lo último que se usó (se guarda en el navegador) ────────────────────────

export const BULK_LAST_KEY = 'pos-app/bulk-last';
const MAX_RECENT = 24;

export interface BulkLastUsed {
  recent: string[]; // ids de producto, el más reciente primero
  forms: Record<string, string>; // producto → clave de la última forma usada
}

export function parseLastUsed(raw: string | null): BulkLastUsed {
  const none: BulkLastUsed = { recent: [], forms: {} };
  if (!raw) return none;
  try {
    const d = JSON.parse(raw) as Partial<BulkLastUsed>;
    const recent = Array.isArray(d.recent) ? d.recent.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
    const forms: Record<string, string> = {};
    if (d.forms && typeof d.forms === 'object') for (const [k, v] of Object.entries(d.forms)) if (typeof v === 'string') forms[k] = v;
    return { recent, forms };
  } catch {
    return none;
  }
}

export function rememberUsed(last: BulkLastUsed, productId: string, key: string): BulkLastUsed {
  return { recent: [productId, ...last.recent.filter((x) => x !== productId)].slice(0, MAX_RECENT), forms: { ...last.forms, [productId]: key } };
}
