import { fitWithin, logoFileProblem, normalizeLogo } from '../domain/logo';

/** Lee la imagen elegida, la reduce a máx. 256 px y la devuelve como PNG en data URL. */
export async function resizeLogo(file: File): Promise<string> {
  const problem = logoFileProblem(file);
  if (problem) throw new Error(problem);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen');
    ctx.drawImage(img, 0, 0, width, height);
    const out = normalizeLogo(canvas.toDataURL('image/png'));
    if (!out) throw new Error('La imagen quedó demasiado pesada; prueba con una más simple');
    return out;
  } catch (e) {
    throw e instanceof Error && e.message ? e : new Error('No se pudo leer la imagen');
  } finally {
    URL.revokeObjectURL(url);
  }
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
