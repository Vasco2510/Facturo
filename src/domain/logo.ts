/** Reglas del logo del negocio (Admin › Configuración › Apariencia). */
export const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
export const MAX_LOGO_UPLOAD_BYTES = 1024 * 1024; // 1 MB antes de reducir
export const LOGO_MAX_PX = 256;
/** Tope del data URL guardado (un PNG de 256 px suele pesar mucho menos). */
export const MAX_LOGO_DATA_URL_CHARS = 400_000;

export function logoFileProblem(file: { type: string; size: number }): string | null {
  if (!(ALLOWED_LOGO_TYPES as readonly string[]).includes(file.type)) return 'Formato no admitido: usa PNG, JPG, WebP o SVG';
  if (file.size > MAX_LOGO_UPLOAD_BYTES) return 'La imagen pesa más de 1 MB';
  if (file.size === 0) return 'El archivo está vacío';
  return null;
}

/** Tamaño final manteniendo la proporción, sin agrandar imágenes pequeñas. */
export function fitWithin(width: number, height: number, max = LOGO_MAX_PX): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: max, height: max };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Solo se guardan PNG ya reducidos por la app (también los SVG se pasan a PNG). */
export function normalizeLogo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(raw)) return null;
  if (raw.length > MAX_LOGO_DATA_URL_CHARS) return null;
  return raw;
}
