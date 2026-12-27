/**
 * Lista de la venta compacta (bloque 265, pedido de V45C0):
 *
 * - Cada producto se ve con su **nombre corto**: las 2 primeras palabras del nombre + el tamaño («Gaseosa Inca 3 L»).
 *   Las palabras de enlace («de», «con»…) acompañan pero no cuentan. El nombre completo queda en el `title`.
 * - **Hasta 3 productos** la lista usa el tamaño normal; **desde 4** la letra y el espacio se achican para que entren
 *   unos 10 por pantalla (cada fila ≤ 10vh). En Vitrina › Apariencia › Estilo se elige «Automática» (lo de fábrica),
 *   «Siempre normal» o «Siempre compacta».
 */

export type CartListId = 'auto' | 'normal' | 'compacta';

/** Desde cuántos productos la lista «Automática» se compacta. */
export const CART_COMPACT_FROM = 4;

/** Cuántas filas deben entrar en la pantalla con la lista compacta (cada fila ≤ 100vh / 10). */
export const CART_ROWS_PER_SCREEN = 10;

export const CART_LIST_OPTIONS: readonly { id: CartListId; label: string; help: string }[] = [
  { id: 'auto', label: 'Automática', help: `Normal hasta ${CART_COMPACT_FROM - 1} productos; desde ${CART_COMPACT_FROM}, más chica para que entren ${CART_ROWS_PER_SCREEN}.` },
  { id: 'normal', label: 'Siempre normal', help: 'Letra y espacio de siempre, con cualquier cantidad.' },
  { id: 'compacta', label: 'Siempre compacta', help: `Filas bajas desde el primer producto (${CART_ROWS_PER_SCREEN} por pantalla).` },
];

/** ¿La lista va compacta con `count` productos? */
export function cartIsCompact(count: number, mode: CartListId = 'auto'): boolean {
  if (mode === 'normal') return false;
  if (mode === 'compacta') return true;
  return count >= CART_COMPACT_FROM;
}

/** Palabras de enlace: se muestran si van entre las dos primeras, pero no cuentan como palabra. */
const LINK_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'sin', 'en', 'y', 'para', 'al', 'a']);

const UNIT = '(?:ml|cc|cl|l|lt|lts|litros?|g|gr|grs?|gramos?|kg|kilos?|oz|un|und|unid|unidades)';
/** Tamaño: «500 ml», «3L», «1.5 Lt», «2 x 400 g», «x12», «6 un». */
const SIZE_RE = new RegExp(`(?:\\d+\\s*x\\s*)?\\d+(?:[.,]\\d+)?\\s*${UNIT}\\b\\.?|\\bx\\s*\\d+\\b`, 'gi');

function prettyUnit(u: string): string {
  const k = u.toLowerCase().replace(/\.$/, '');
  if (/^(l|lt|lts|litros?)$/.test(k)) return 'L';
  if (/^(g|gr|grs?|gramos?)$/.test(k)) return 'g';
  if (/^(kg|kilos?)$/.test(k)) return 'kg';
  if (/^(un|und|unid|unidades)$/.test(k)) return 'un';
  return k;
}

/** «1,5lt» → «1.5 L»; «x12» → «x12»; «2x400g» → «2 x 400 g». */
function prettySize(raw: string): string {
  const s = raw.trim().replace(/\.$/, '');
  const pack = /^x\s*(\d+)$/i.exec(s);
  if (pack) return `x${pack[1]}`;
  const m = new RegExp(`^(?:(\\d+)\\s*x\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})$`, 'i').exec(s);
  if (!m) return s;
  const n = m[2].replace(',', '.');
  return `${m[1] ? `${m[1]} x ` : ''}${n} ${prettyUnit(m[3])}`;
}

/**
 * Nombre corto para la lista de la venta: 2 primeras palabras + tamaño. Sin nombre → «Código …». Si el nombre ya es
 * corto (2 palabras o menos, sin contar el tamaño) queda igual.
 */
export function cartShortName(name: string, barcode = ''): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!clean) return barcode ? `Código ${barcode}` : '';
  const sizes = clean.match(SIZE_RE) ?? [];
  const rest = clean.replace(SIZE_RE, ' ').replace(/[·,;()]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = rest.split(' ').filter(Boolean);
  const picked: string[] = [];
  let counted = 0;
  for (const w of words) {
    const link = LINK_WORDS.has(w.toLowerCase());
    if (counted >= 2) break;
    if (link && picked.length === 0) continue;
    picked.push(w);
    if (!link) counted += 1;
  }
  while (picked.length && LINK_WORDS.has((picked[picked.length - 1] ?? '').toLowerCase())) picked.pop();
  const size = sizes[0] ? prettySize(sizes[0]) : '';
  const out = [picked.join(' '), size].filter(Boolean).join(' ');
  return out || clean;
}
