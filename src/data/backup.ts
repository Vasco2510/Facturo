import type { User } from '../domain/users';
import { cleanBackupPhotos } from '../domain/productPhoto';
import { cleanBackupPurchasePhotos } from '../domain/purchaseDocs';
import { SCHEMA_VERSION, migrateState, type State } from './localRepository';

/** Archivo de respaldo: todo el estado local menos los PIN (el de Admin y los de los usuarios no viajan en el archivo). */
export interface BackupFile {
  app: 'pos-app';
  kind: 'backup';
  exportedAt: string;
  state: Omit<State, 'adminPinHash'>;
  /** Fotos de productos por id (bloque 112). Viven aparte del estado; los respaldos viejos no las traen. */
  photos?: Record<string, string>;
  /** Fotos de comprobantes de compra por id (bloque 124). También viven aparte; los respaldos viejos no las traen. */
  purchasePhotos?: Record<string, string>;
}

export function makeBackup(state: State, now = new Date(), photos: Record<string, string> = {}, purchasePhotos: Record<string, string> = {}): BackupFile {
  const { adminPinHash: _pin, ...rest } = state;
  const users = (rest.users ?? []).map((u) => ({ ...u, pinHash: null }));
  const file: BackupFile = { app: 'pos-app', kind: 'backup', exportedAt: now.toISOString(), state: { ...rest, users } };
  if (Object.keys(photos).length) file.photos = photos;
  if (Object.keys(purchasePhotos).length) file.purchasePhotos = purchasePhotos;
  return file;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const arr = (x: unknown) => Array.isArray(x);

/**
 * Revisa la forma del archivo antes de reemplazar nada. Devuelve el estado listo (migrado a la versión
 * actual) con el PIN que ya tiene este equipo, o un mensaje de error. Los usuarios del respaldo recuperan
 * el PIN que tienen en este equipo (mismo id); los demás quedan sin PIN y lo ponen al entrar.
 */
export function readBackup(text: string, currentPinHash: string | null, currentUsers: readonly User[] = []): { state: State; photos: Record<string, string>; purchasePhotos: Record<string, string>; summary: string } | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'El archivo no es un respaldo válido (no es JSON).' };
  }
  if (!isObj(data) || data.app !== 'pos-app' || data.kind !== 'backup' || !isObj(data.state)) return { error: 'El archivo no es un respaldo de esta app.' };
  const s = data.state;
  if (typeof s.version !== 'number' || s.version < 1) return { error: 'El respaldo no tiene versión.' };
  if (s.version > SCHEMA_VERSION) return { error: 'El respaldo viene de una versión más nueva de la app. Actualiza la app primero.' };
  for (const k of ['products', 'customers', 'sales', 'movements'] as const) if (!arr(s[k])) return { error: `Al respaldo le falta la lista "${k}".` };
  if (typeof s.nextSaleNumber !== 'number') return { error: 'Al respaldo le falta el correlativo de ventas.' };
  for (const p of s.products as unknown[]) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.barcode !== 'string' || typeof p.name !== 'string' || !Number.isInteger(p.priceCents) || typeof p.stock !== 'number') {
      return { error: 'Hay un producto dañado en el respaldo.' };
    }
  }
  for (const v of s.sales as unknown[]) {
    if (!isObj(v) || typeof v.id !== 'string' || typeof v.number !== 'number' || !arr(v.lines) || !arr(v.payments)) return { error: 'Hay una venta dañada en el respaldo.' };
  }
  const state = migrateState({ ...s, adminPinHash: currentPinHash });
  const pins = new Map(currentUsers.map((u) => [u.id, u.pinHash]));
  state.users = state.users.map((u) => ({ ...u, pinHash: pins.get(u.id) ?? null }));
  const photos = cleanBackupPhotos(data.photos, state.products.map((p) => p.id));
  const purchasePhotos = cleanBackupPurchasePhotos(data.purchasePhotos, state.purchaseDocs.map((d) => d.id));
  const nPhotos = Object.keys(photos).length;
  const nDocPhotos = Object.keys(purchasePhotos).length;
  const summary =
    `${state.products.length} productos, ${state.sales.length} ventas, ${state.movements.length} movimientos` +
    (nPhotos ? `, ${nPhotos === 1 ? '1 foto' : `${nPhotos} fotos`}` : '') +
    (state.purchaseDocs.length ? `, ${state.purchaseDocs.length === 1 ? '1 comprobante de compra' : `${state.purchaseDocs.length} comprobantes de compra`}` : '') +
    (nDocPhotos ? ` (${nDocPhotos === 1 ? '1 con foto' : `${nDocPhotos} con foto`})` : '') +
    (typeof data.exportedAt === 'string' ? `, respaldo del ${data.exportedAt.slice(0, 10)}` : '');
  return { state, photos, purchasePhotos, summary };
}
