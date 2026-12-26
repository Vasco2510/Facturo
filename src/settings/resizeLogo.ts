import { fitWithin, logoFileProblem, normalizeLogo } from '../domain/logo';
import { fitPhoto, normalizePhoto, photoFileProblem } from '../domain/productPhoto';
import { AI_IMAGE_MAX_PX, AI_IMAGE_QUALITY, PURCHASE_PHOTO_MAX_PX, needsAiShrink, normalizePurchasePhoto } from '../domain/purchaseDocs';

interface ResizeOptions {
  problem: (file: File) => string | null;
  fit: (width: number, height: number) => { width: number; height: number };
  /** Formato de salida del canvas. */
  mime: 'image/png' | 'image/jpeg';
  quality?: number;
  /** Fondo antes de dibujar (el JPG no tiene transparencia). */
  background?: string;
  normalize: (dataUrl: string) => string | null;
}

/** Lee la imagen elegida, la reduce y la devuelve como data URL ya revisado. */
async function resizeImage(file: File, o: ResizeOptions): Promise<string> {
  const problem = o.problem(file);
  if (problem) throw new Error(problem);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const { width, height } = o.fit(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen');
    if (o.background) {
      ctx.fillStyle = o.background;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    const out = o.normalize(canvas.toDataURL(o.mime, o.quality));
    if (!out) throw new Error('La imagen quedó demasiado pesada; prueba con una más simple');
    return out;
  } catch (e) {
    throw e instanceof Error && e.message ? e : new Error('No se pudo leer la imagen');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Lee la imagen elegida, la reduce a máx. 256 px y la devuelve como PNG en data URL. */
export function resizeLogo(file: File): Promise<string> {
  return resizeImage(file, { problem: logoFileProblem, fit: fitWithin, mime: 'image/png', normalize: normalizeLogo });
}

/** Foto de producto (bloque 112): máx. 512 px, en JPG sobre fondo blanco para que pese poco. */
export function resizeProductPhoto(file: File): Promise<string> {
  return resizeImage(file, { problem: photoFileProblem, fit: fitPhoto, mime: 'image/jpeg', quality: 0.82, background: '#ffffff', normalize: normalizePhoto });
}

/**
 * Bloque 257: copia de la foto (data URL) para la IA, a 1280 px en JPG al 80 %. Si ya es chica, o algo falla (sin
 * canvas), devuelve la misma: achicar ahorra tokens, pero nunca impide leer la factura.
 */
export async function shrinkForAi(dataUrl: string): Promise<string> {
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? '';
    if (!needsAiShrink(img.naturalWidth, img.naturalHeight, mime)) return dataUrl;
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, AI_IMAGE_MAX_PX);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', AI_IMAGE_QUALITY);
  } catch {
    return dataUrl;
  }
}

/** Foto de un comprobante de compra (bloque 124): máx. 1600 px para poder leer las letras, en JPG. */
export function resizePurchasePhoto(file: File): Promise<string> {
  return resizeImage(file, {
    problem: photoFileProblem,
    fit: (w, h) => fitWithin(w, h, PURCHASE_PHOTO_MAX_PX),
    mime: 'image/jpeg',
    quality: 0.85,
    background: '#ffffff',
    normalize: normalizePurchasePhoto,
  });
}

/** Usa el logo como ícono de la pestaña; sin logo vuelve al ícono de la app. */
export function applyFavicon(logo: string | null) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = logo ? 'image/png' : 'image/svg+xml';
  link.href = logo ?? '/icon.svg';
}
