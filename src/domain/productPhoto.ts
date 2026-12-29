/**
 * Fotos de productos (bloque 112). Se suben o se toman con la cámara, se reducen a máx. 512 px y se guardan
 * aparte del estado (una clave por producto), así cada venta o cambio no vuelve a escribir todas las fotos.
 */
import { fitWithin } from './logo';

export const ALLOWED_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** Antes de reducir: las fotos de un celular suelen pesar entre 2 y 6 MB. */
export const MAX_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024;
export const PHOTO_MAX_PX = 512;
/** Tope del data URL guardado (un JPG de 512 px suele quedar entre 30 y 80 mil caracteres). */
export const MAX_PHOTO_DATA_URL_CHARS = 300_000;
/** Clave de la foto de un producto: `pos-app/photos/<id>`. */
export const PHOTO_PREFIX = 'pos-app/photos/';
export const photoKey = (productId: string) => PHOTO_PREFIX + productId;

export function photoFileProblem(file: { type: string; size: number }): string | null {
  if (!(ALLOWED_PHOTO_TYPES as readonly string[]).includes(file.type)) return 'Formato no admitido: usa una foto JPG, PNG o WebP';
  if (file.size === 0) return 'El archivo está vacío';
  if (file.size > MAX_PHOTO_UPLOAD_BYTES) return 'La foto pesa más de 10 MB';
  return null;
}

/** Tamaño final de la foto: máx. 512 px por lado, sin agrandar. */
export const fitPhoto = (width: number, height: number) => fitWithin(width, height, PHOTO_MAX_PX);

/** Solo se guardan imágenes ya reducidas por la app, en base64 y bajo el tope. */
export function normalizePhoto(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length > MAX_PHOTO_DATA_URL_CHARS) return null;
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(raw)) return null;
  return raw;
}

/**
 * Fotos que vienen en un respaldo: solo las válidas y de productos que existen en ese respaldo.
 * Lo demás se descarta sin romper la restauración.
 */
export function cleanBackupPhotos(raw: unknown, productIds: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const ids = new Set(productIds);
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const photo = normalizePhoto(v);
    if (photo && ids.has(id)) out[id] = photo;
  }
  return out;
}
