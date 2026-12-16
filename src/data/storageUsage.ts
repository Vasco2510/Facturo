/**
 * Espacio del navegador. `localStorage` guarda texto y cada navegador lo limita a unos 5 MB por sitio
 * (se cuenta en caracteres: clave + valor). Medido en el bloque 40: una venta de 5 líneas con sus
 * movimientos ocupa unos 2 200 caracteres, así que caben del orden de 2 000 ventas. Para más,
 * hace falta la base en la nube (bloque 27); desde el bloque 44 los datos van en IndexedDB.
 */
export const STORAGE_LIMIT_CHARS = 5_000_000;
export const WARN_RATIO = 0.8;
export const TYPICAL_SALE_CHARS = 2_200;

export interface StorageLike {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
}

/** Caracteres usados por las claves de la app (las que empiezan con el prefijo). */
export function usedChars(storage: StorageLike, prefix = 'pos-app/'): { total: number; byKey: Record<string, number> } {
  const byKey: Record<string, number> = {};
  let total = 0;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    const n = k.length + (storage.getItem(k)?.length ?? 0);
    byKey[k] = n;
    total += n;
  }
  return { total, byKey };
}

export type UsageLevel = 'ok' | 'warn' | 'full';

export interface StorageUsage {
  usedChars: number;
  limitChars: number;
  ratio: number; // 0..1+
  level: UsageLevel;
  salesLeft: number; // estimación con el tamaño promedio de las ventas guardadas
}

/** `stateChars` y `salesCount` sirven para estimar cuánto ocupa una venta en este negocio. */
export function storageUsage(used: number, stateChars: number, salesCount: number, limit = STORAGE_LIMIT_CHARS): StorageUsage {
  const ratio = used / limit;
  // El estado vacío (catálogo y configuración) pesa poco; con pocas ventas el promedio no sirve.
  const perSale = salesCount >= 20 ? Math.max(500, Math.round(stateChars / salesCount)) : TYPICAL_SALE_CHARS;
  return {
    usedChars: used,
    limitChars: limit,
    ratio,
    level: ratio >= 0.95 ? 'full' : ratio >= WARN_RATIO ? 'warn' : 'ok',
    salesLeft: Math.max(0, Math.floor((limit - used) / perSale)),
  };
}

/** "2,1 MB" (aprox.: un carácter ≈ un byte para el texto de la app). */
export function formatMB(chars: number): string {
  if (chars >= 1_000_000_000) return `${(chars / 1_000_000_000).toLocaleString('es-PE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`;
  return `${(chars / 1_000_000).toLocaleString('es-PE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`;
}

export function usageText(u: StorageUsage): string | null {
  if (u.level === 'ok') return null;
  const pct = Math.round(u.ratio * 100);
  return u.level === 'full'
    ? `El espacio del navegador está casi lleno (${pct} %). Descarga un respaldo ahora: si se llena, las ventas nuevas no se podrán guardar.`
    : `Los datos ya ocupan el ${pct} % del espacio del navegador (quedan unas ${u.salesLeft.toLocaleString('es-PE')} ventas). Descarga un respaldo.`;
}

/** ¿Este error es "no hay espacio"? (los navegadores usan nombres y códigos distintos). */
export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const x = e as { name?: string; code?: number };
  return x.name === 'QuotaExceededError' || x.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x.code === 22 || x.code === 1014;
}
