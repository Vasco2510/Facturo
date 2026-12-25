/**
 * Cantidad rápida del último producto leído (bloque 222, pedido de V45C0 el 2026-12-23).
 * Si el cliente lleva 5 iguales, se lee el código UNA vez y se sube la cantidad con ▲ (o el atajo «5»), en vez de
 * pasar 5 veces el producto (la cámara además ignora el mismo código mientras sigue a la vista: domain/stackScan.ts).
 * Pocas opciones a la vista para no saturar: ▲ ▼ siempre; los atajos 5 y 10 plegados.
 * No aplica a granel (kg o venta por monto/porción): ahí la cantidad es un peso.
 */
import type { CartLine } from './types';

export const QUICK_AMOUNTS = [5, 10] as const;
export const MAX_QTY = 9999;

/** Suma o resta de a uno, sin bajar de 1 (para quitar el producto está «Quitar») ni pasar el tope. */
export function stepQty(current: number, delta: 1 | -1): number {
  const base = Number.isFinite(current) ? Math.round(current) : 1;
  return Math.min(MAX_QTY, Math.max(1, base + delta));
}

/** Se cuenta por unidades enteras: ni a granel ni con un cobro exacto de granel. */
export function countsByUnit(line: Pick<CartLine, 'unit' | 'bulk'>): boolean {
  return line.unit !== 'kg' && !line.bulk;
}

/** El último producto leído (la Caja pone arriba lo último escaneado), si se cuenta por unidades. */
export function lastCountedLine(lines: readonly CartLine[]): CartLine | null {
  const last = lines[0];
  return last && countsByUnit(last) ? last : null;
}

/** Texto para lectores de pantalla y para el aviso: «5 × Arroz extra 1 kg». */
export function qtyLabel(name: string, qty: number): string {
  return `${qty} × ${name}`;
}
