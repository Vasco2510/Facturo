import { parsePEN } from './money';
import type { Sale } from './types';

/**
 * Buscar ventas (bloque 95), sobre todas las guardadas. Según lo escrito:
 * - "#123" o un número corto (hasta 6 cifras): el ticket con ese número; con 6 o más cifras, también documentos que empiezan así.
 * - un monto con decimales ("12.50", "S/ 12,5"): ventas con ese total.
 * - texto: nombre del cliente o de un producto (sin importar mayúsculas ni tildes) o un código de barras exacto.
 * Devuelve de la más nueva a la más vieja, hasta `limit`.
 */
export const SEARCH_LIMIT = 100;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export type SearchKind = 'ticket' | 'documento' | 'monto' | 'texto';

export function searchKind(query: string): SearchKind | null {
  const q = query.trim();
  if (!q) return null;
  if (/^#\d+$/.test(q)) return 'ticket';
  if (/^\d+$/.test(q)) return q.length >= 6 ? 'documento' : 'ticket';
  if (/^(s\/\s*)?\d+[.,]\d{1,2}$/i.test(q)) return 'monto';
  return 'texto';
}

export function searchSales(sales: Sale[], query: string, limit = SEARCH_LIMIT): Sale[] {
  const kind = searchKind(query);
  if (!kind) return [];
  const q = query.trim();
  let match: (s: Sale) => boolean;
  if (kind === 'ticket') {
    const n = Number(q.replace('#', ''));
    match = (s) => s.number === n || s.mergedFrom?.number === n;
  } else if (kind === 'documento') {
    // Un número largo puede ser un DNI/RUC o un código de barras.
    match = (s) => s.number === Number(q) || (s.customer?.docNumber.startsWith(q) ?? false) || s.lines.some((l) => l.barcode === q);
  } else if (kind === 'monto') {
    const cents = parsePEN(q.replace(/^s\/\s*/i, ''));
    match = (s) => cents != null && s.totalCents === cents;
  } else {
    const t = fold(q);
    match = (s) => fold(s.customer?.name ?? '').includes(t) || s.lines.some((l) => fold(l.name).includes(t) || l.barcode === q) || fold(s.cashier) === t;
  }
  return sales.filter(match).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
