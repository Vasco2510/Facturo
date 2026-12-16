import { formatPEN } from './money';
import type { Cents } from './types';

/** Billetes y monedas en circulación en Perú, de mayor a menor (bloque 55). */
export const DENOMINATIONS: { cents: Cents; kind: 'billete' | 'moneda' }[] = [
  { cents: 20000, kind: 'billete' },
  { cents: 10000, kind: 'billete' },
  { cents: 5000, kind: 'billete' },
  { cents: 2000, kind: 'billete' },
  { cents: 1000, kind: 'billete' },
  { cents: 500, kind: 'moneda' },
  { cents: 200, kind: 'moneda' },
  { cents: 100, kind: 'moneda' },
  { cents: 50, kind: 'moneda' },
  { cents: 20, kind: 'moneda' },
  { cents: 10, kind: 'moneda' },
];

/** Cuántos hay de cada denominación. La clave es el valor en céntimos ("20000" = billete de 200). */
export type CashCount = Record<string, number>;

const MAX_PIECES = 99999;

/** Valida y limpia un conteo: solo denominaciones conocidas, cantidades enteras, sin ceros. */
export function cleanCount(count: CashCount): { error: string } | { count: CashCount } {
  const known = new Set(DENOMINATIONS.map((d) => String(d.cents)));
  const out: CashCount = {};
  for (const [k, n] of Object.entries(count)) {
    if (!known.has(k)) return { error: `Denominación desconocida: ${k}` };
    if (!Number.isInteger(n) || n < 0 || n > MAX_PIECES) return { error: `Cantidad inválida de ${denominationLabel(Number(k))}` };
    if (n > 0) out[k] = n;
  }
  return { count: out };
}

export function countTotal(count: CashCount): Cents {
  return Object.entries(count).reduce((s, [k, n]) => s + Number(k) * n, 0);
}

export function denominationLabel(cents: Cents): string {
  const d = DENOMINATIONS.find((x) => x.cents === cents);
  return `${d?.kind === 'moneda' ? 'Moneda' : 'Billete'} de ${formatPEN(cents)}`;
}

/** Lee lo escrito en el formulario: vacío es 0; lo que no sea un entero queda como error. */
export function parseCount(text: Record<string, string>): { error: string } | { count: CashCount } {
  const count: CashCount = {};
  for (const [k, v] of Object.entries(text)) {
    const t = v.trim();
    if (!t) continue;
    if (!/^\d+$/.test(t)) return { error: `Escribe cuántos hay de ${denominationLabel(Number(k)).toLowerCase()} (un número entero)` };
    count[k] = Number(t);
  }
  return cleanCount(count);
}

/** "2 × S/ 100.00 · 3 × S/ 10.00 · 4 × S/ 0.50", de mayor a menor. */
export function countSummary(count: CashCount | undefined): string {
  return DENOMINATIONS.filter((d) => (count?.[String(d.cents)] ?? 0) > 0)
    .map((d) => `${count![String(d.cents)]} × ${formatPEN(d.cents)}`)
    .join(' · ');
}
