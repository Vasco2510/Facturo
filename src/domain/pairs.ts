import { localDayKey } from './closing';
import { BOM, csvRow } from './csv';
import type { Sale } from './types';

/**
 * Productos que se venden juntos (bloque 87): pares de productos distintos en el mismo ticket,
 * en un rango de días locales [from, to]. Solo ventas vigentes; un combo cuenta como un producto.
 * Un producto repetido en un ticket cuenta una sola vez. Sirve para ubicar productos cerca o armar combos.
 */
export interface PairRow {
  a: { productId: string; name: string };
  b: { productId: string; name: string };
  count: number; // tickets con los dos
  pct: number; // % de los tickets del período con más de un producto (1 decimal)
}

export interface PairsReport {
  tickets: number; // ventas vigentes del período
  multiTickets: number; // de ellas, con 2 o más productos distintos
  rows: PairRow[];
}

export const DEFAULT_PAIR_LIMIT = 20;

export function productPairs(sales: Sale[], from: string, to: string, opts: { limit?: number; minCount?: number } = {}, dayOf = localDayKey): PairsReport {
  const limit = opts.limit ?? DEFAULT_PAIR_LIMIT;
  const minCount = opts.minCount ?? 2;
  const names = new Map<string, string>();
  const counts = new Map<string, number>();
  let tickets = 0;
  let multiTickets = 0;
  // Más nuevas primero, así el nombre que queda es el más reciente.
  const inRange = sales.filter((s) => s.status !== 'voided' && dayOf(s.createdAt) >= from && dayOf(s.createdAt) <= to).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  for (const s of inRange) {
    tickets++;
    const ids = [...new Set(s.lines.map((l) => l.productId))].sort();
    for (const l of s.lines) if (!names.has(l.productId)) names.set(l.productId, l.name);
    if (ids.length < 2) continue;
    multiTickets++;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = ids[i] + '\u0000' + ids[j];
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const rows: PairRow[] = [];
  for (const [k, count] of counts) {
    if (count < minCount) continue;
    const [ia, ib] = k.split('\u0000');
    let a = { productId: ia, name: names.get(ia) ?? ia };
    let b = { productId: ib, name: names.get(ib) ?? ib };
    if (b.name.localeCompare(a.name, 'es') < 0) [a, b] = [b, a];
    rows.push({ a, b, count, pct: Math.round((count / multiTickets) * 1000) / 10 });
  }
  rows.sort((x, y) => y.count - x.count || x.a.name.localeCompare(y.a.name, 'es') || x.b.name.localeCompare(y.b.name, 'es'));
  return { tickets, multiTickets, rows: rows.slice(0, limit) };
}

export const PAIRS_HEADER = ['producto_a', 'producto_b', 'tickets_juntos', 'pct_tickets'];

export function pairsToCsv(r: PairsReport): string {
  return BOM + [csvRow(PAIRS_HEADER), ...r.rows.map((p) => csvRow([p.a.name, p.b.name, p.count, p.pct]))].join('\r\n') + '\r\n';
}
