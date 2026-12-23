/**
 * Pantalla Escanear (bloque 223, pedido de V45C0 el 2026-12-23): arriba una franja rectangular de cámara que no ocupa
 * más del 20 % del alto visible; debajo, en letra pequeña, lo que se va leyendo (nombre, precio, si está registrado).
 * Lectura continua como en una caja: leer, pitar, seguir. Lo puro: el alto de la franja y la lista de lecturas.
 */
import type { Cents } from './types';

/** La franja de cámara nunca pasa de esta fracción del alto visible. */
export const STRIP_MAX_FRACTION = 0.2;
/** Lecturas que se muestran (las más nuevas arriba). */
export const SCAN_LOG_MAX = 40;

/** Alto de la franja en px para una pantalla de `viewportHeight` px: el 20 %, redondeado hacia abajo. */
export function stripHeightPx(viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
  return Math.floor(viewportHeight * STRIP_MAX_FRACTION);
}

export type ScanLogStatus = 'registrado' | 'no-registrado' | 'consulta';

export interface ScanLogItem {
  /** Único en la lista (la misma lectura puede repetirse). */
  key: string;
  code: string;
  status: ScanLogStatus;
  name?: string;
  priceCents?: Cents;
  /** Unidades sumadas (o kg); no se muestra en una consulta. */
  quantity?: number;
  /** Ms en que se leyó. */
  at: number;
}

export const SCAN_STATUS_LABEL: Record<ScanLogStatus, string> = {
  registrado: 'agregado',
  'no-registrado': 'no registrado',
  consulta: 'consulta',
};

/** Agrega una lectura arriba y se queda con las últimas `max`. */
export function addScanLog(log: readonly ScanLogItem[], item: Omit<ScanLogItem, 'key'>, max = SCAN_LOG_MAX): ScanLogItem[] {
  const key = String((log[0] ? Number(log[0].key) || 0 : 0) + 1); // correlativo: único aunque se recorte la lista
  return [{ ...item, key }, ...log].slice(0, max);
}

/** Resumen de la lista: «5 leídos · 1 sin registrar». */
export function scanLogSummary(log: readonly ScanLogItem[]): string {
  if (!log.length) return 'Apunta la franja a un código';
  const missing = log.filter((i) => i.status === 'no-registrado').length;
  return `${log.length} leído${log.length === 1 ? '' : 's'}${missing ? ` · ${missing} sin registrar` : ''}`;
}
