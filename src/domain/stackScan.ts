/**
 * Cámara con productos apilados (bloque 120): reglas puras del escaneo continuo.
 *
 * - `scanGate`: evita la doble lectura. La cámara ve el mismo código muchas veces por segundo mientras el
 *   producto sigue delante; si llega el mismo código antes de 1.5 s desde la última vez que se vio, no se suma.
 *   La ventana se corre con cada lectura (mientras el código siga a la vista, sigue ignorado). Lecturas a menos
 *   de `SAME_SIGHTING_MS` de la anterior son el mismo producto aún delante: `ignore` sin preguntar. Si el código
 *   dejó de verse un momento y vuelve dentro de la ventana (¿pasaron otro igual?), la primera vez devuelve
 *   `repeat` (para preguntar «¿lleva otro igual?») y luego `ignore`. Un código distinto, o el mismo pasado el
 *   tiempo, se acepta.
 * - Si el vendedor confirma la repetición («Sumar otro»), la Caja suma el código; la cámara sigue ignorándolo
 *   mientras siga a la vista, sin volver a preguntar.
 * - `undoLastScan`: «deshacer el último» quita lo que sumó la última lectura (no toca lo que se cambió a mano
 *   después, salvo dejarlo en cero). Si ese producto ya no está en el carrito, pasa al anterior.
 */
import { roundQty } from './scale';
import type { CartLine } from './types';

/** Tiempo (ms) en que el mismo código seguido no se vuelve a sumar sin confirmar. */
export const REPEAT_WINDOW_MS = 1500;
/** Lecturas del mismo código más juntas que esto son el mismo producto que sigue delante de la cámara. */
export const SAME_SIGHTING_MS = 500;

export interface ScanGateState {
  /** Último código visto (aceptado o no). */
  code: string;
  /** Cuándo se vio por última vez (ms). */
  at: number;
  /** Ya se avisó de la repetición de este código en esta racha. */
  warned: boolean;
}

export const EMPTY_GATE: ScanGateState = { code: '', at: -Infinity, warned: false };

export type ScanVerdict = 'accept' | 'repeat' | 'ignore';

export function scanGate(
  state: ScanGateState,
  code: string,
  now: number,
  windowMs: number = REPEAT_WINDOW_MS,
  sightingMs: number = SAME_SIGHTING_MS,
): { verdict: ScanVerdict; state: ScanGateState } {
  const c = code.trim();
  if (!c) return { verdict: 'ignore', state };
  const gap = now - state.at;
  if (c === state.code && gap < windowMs) {
    if (gap < sightingMs || state.warned) return { verdict: 'ignore', state: { ...state, at: now } };
    return { verdict: 'repeat', state: { code: c, at: now, warned: true } };
  }
  return { verdict: 'accept', state: { code: c, at: now, warned: false } };
}

/** Lo que sumó una lectura de la cámara (para poder deshacerla). */
export interface ScanEntry {
  productId: string;
  name: string;
  quantity: number;
}

/** Guarda la lectura (la más nueva al final). Se quedan las últimas `max`. */
export function pushScan(stack: readonly ScanEntry[], entry: ScanEntry, max = 50): ScanEntry[] {
  if (!(entry.quantity > 0)) return [...stack];
  return [...stack, entry].slice(-max);
}

/**
 * Deshace la última lectura que todavía tiene su producto en el carrito: le resta la cantidad que sumó
 * (si queda en cero o menos, quita la línea). Devuelve el carrito nuevo, la pila sin esa lectura y cuál fue.
 */
export function undoLastScan(
  lines: readonly CartLine[],
  stack: readonly ScanEntry[],
): { lines: CartLine[]; stack: ScanEntry[]; undone: ScanEntry | null } {
  const rest = [...stack];
  while (rest.length) {
    const entry = rest.pop()!;
    const i = lines.findIndex((l) => l.productId === entry.productId);
    if (i < 0) continue; // ya no está (se quitó a mano o se cobró): pasa al anterior
    const left = roundQty(lines[i].quantity - entry.quantity);
    const next = left > 0 ? lines.map((l, j) => (j === i ? { ...l, quantity: left } : l)) : lines.filter((_, j) => j !== i);
    return { lines: next, stack: rest, undone: entry };
  }
  return { lines: [...lines], stack: [], undone: null };
}

/** «3 lecturas» en esta cámara. */
export function scanCountLabel(stack: readonly ScanEntry[]): string {
  const n = stack.length;
  return n === 0 ? 'Apunta a un código' : `${n} ${n === 1 ? 'lectura' : 'lecturas'}`;
}
