import { APP_ICON_SIZES, buildAppManifest, letterIconSpec, logoPlacement, type AppIconSize } from '../domain/appIcon';
import type { Theme } from '../domain/theme';

/**
 * Parte del navegador del ícono de la app (bloque 145): dibuja los PNG de 192 y 512 px con canvas y cambia el
 * manifest por uno propio (blob) con la marca del negocio. Todo se arma en el equipo: funciona sin internet.
 * Lo puro (qué dibujar, el manifest) está en `src/domain/appIcon.ts` y tiene pruebas.
 */

const LETTER_FONT = "700 {px}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  return img.decode().then(() => img);
}

/** Dibuja un ícono cuadrado: el logo centrado sobre el fondo, o la inicial sobre el color principal. */
async function drawIcon(size: AppIconSize, o: { logo: string | null; name: string; theme: Theme }): Promise<string | null> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (o.logo) {
    const img = await loadImage(o.logo);
    ctx.fillStyle = o.theme.background;
    ctx.fillRect(0, 0, size, size);
    const p = logoPlacement(img.naturalWidth, img.naturalHeight, size);
    ctx.drawImage(img, p.x, p.y, p.width, p.height);
  } else {
    const spec = letterIconSpec(o.name, o.theme, size);
    ctx.fillStyle = spec.background;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = spec.foreground;
    ctx.font = LETTER_FONT.replace('{px}', String(spec.fontSize));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spec.letter, spec.center, spec.center);
  }
  return canvas.toDataURL('image/png');
}

/** Los íconos de 192 y 512 px como PNG en data URL (los que no se puedan dibujar quedan fuera). */
export async function renderAppIcons(o: { logo: string | null; name: string; theme: Theme }): Promise<Partial<Record<AppIconSize, string>>> {
  const out: Partial<Record<AppIconSize, string>> = {};
  for (const size of APP_ICON_SIZES) {
    try {
      const url = await drawIcon(size, o);
      if (url) out[size] = url;
    } catch {
      // Si el logo no se puede leer, se intenta con la inicial.
      const url = await drawIcon(size, { ...o, logo: null }).catch(() => null);
      if (url) out[size] = url;
    }
  }
  return out;
}

let manifestUrl: string | null = null;

function linkTag(rel: string): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!link) {
    link = document.createElement('link');
    link.rel = rel;
    document.head.appendChild(link);
  }
  return link;
}

/**
 * Pone el manifest propio y el ícono para iPhone (apple-touch-icon). Si algo falla queda el manifest estático
 * (`public/manifest.webmanifest`), que el service worker guarda para abrir sin internet.
 */
export async function applyAppIcon(o: { logo: string | null; businessName: string; shortName: string; theme: Theme }): Promise<void> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  try {
    const icons = await renderAppIcons({ logo: o.logo, name: o.businessName, theme: o.theme });
    const manifest = buildAppManifest({
      businessName: o.businessName,
      shortName: o.shortName,
      theme: o.theme,
      origin: window.location.origin,
      base: import.meta.env.BASE_URL,
      icons,
    });
    const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
    const url = URL.createObjectURL(blob);
    linkTag('manifest').href = url;
    if (manifestUrl) URL.revokeObjectURL(manifestUrl);
    manifestUrl = url;
    if (icons[192]) linkTag('apple-touch-icon').href = icons[192];
  } catch {
    // Sin canvas o sin memoria: se queda el manifest de siempre.
  }
}
