import { readableOn, type Theme } from './theme';

/**
 * Ícono de la app (bloque 145): al instalar Facturo en el celular se ve la marca del negocio.
 * Con logo se usa el logo; sin logo, un ícono con la inicial del negocio sobre el color principal.
 * Aquí solo lo puro (qué dibujar y el manifest); el canvas vive en `src/settings/appIcon.ts`.
 */

/** Tamaños que piden Android y Chrome para instalar la app. */
export const APP_ICON_SIZES = [192, 512] as const;
export type AppIconSize = (typeof APP_ICON_SIZES)[number];

/** Zona segura de los íconos «maskable»: el celular puede recortar en círculo, así que el dibujo va al 80 %. */
export const ICON_SAFE_ZONE = 0.8;

export type AppIconSource = 'logo' | 'inicial';

/** Qué se usa como ícono: el logo si hay uno, si no la inicial. */
export function appIconSource(logo: string | null): AppIconSource {
  return logo ? 'logo' : 'inicial';
}

/** Primera letra o número del nombre, en mayúscula (sin tildes raras: «Ñ» se queda); «F» de Facturo si no hay. */
export function iconInitial(name: string): string {
  const m = name.trim().match(/[\p{L}\p{N}]/u);
  return m ? m[0].toLocaleUpperCase('es') : 'F';
}

export interface LetterIconSpec {
  size: number;
  letter: string;
  /** Fondo: el color principal. */
  background: string;
  /** Letra: blanco u oscuro, el que se lea mejor sobre el fondo. */
  foreground: string;
  /** Tamaño de la letra en px (dentro de la zona segura). */
  fontSize: number;
  /** Centro donde se dibuja la letra. */
  center: number;
}

/** Datos para dibujar el ícono con la inicial en un canvas cuadrado de `size` px. */
export function letterIconSpec(name: string, theme: Pick<Theme, 'primary'>, size: number): LetterIconSpec {
  return {
    size,
    letter: iconInitial(name),
    background: theme.primary,
    foreground: readableOn(theme.primary),
    fontSize: Math.round(size * ICON_SAFE_ZONE * 0.62),
    center: Math.round(size / 2),
  };
}

/** Dónde va el logo dentro del ícono: centrado, sin deformar y dentro de la zona segura. */
export function logoPlacement(logoWidth: number, logoHeight: number, size: number): { x: number; y: number; width: number; height: number } {
  const box = size * ICON_SAFE_ZONE;
  const w = logoWidth > 0 ? logoWidth : 1;
  const h = logoHeight > 0 ? logoHeight : 1;
  const scale = box / Math.max(w, h);
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  return { x: Math.round((size - width) / 2), y: Math.round((size - height) / 2), width, height };
}

export interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

export interface AppManifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  lang: 'es';
  icons: ManifestIcon[];
}

export interface ManifestInput {
  businessName: string;
  /** Nombre corto (el de la cabecera); si falta, el del negocio. */
  shortName?: string;
  theme: Pick<Theme, 'primary' | 'background'>;
  /** Origen de la página (p. ej. `https://mi-tienda.app`): el manifest propio se carga como blob, así que las rutas van completas. */
  origin: string;
  /** Base del build de Vite (`/` por defecto). */
  base?: string;
  /** Íconos ya dibujados (PNG en data URL) por tamaño. */
  icons: Partial<Record<AppIconSize, string>>;
}

/** Largo máximo recomendado del nombre corto (lo que se ve bajo el ícono en el celular). */
export const SHORT_NAME_MAX = 12;

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : t.slice(0, max).trimEnd();
}

/** Arma el manifest propio con el nombre, los colores y los íconos del negocio. */
export function buildAppManifest(input: ManifestInput): AppManifest {
  const name = clip(input.businessName, 60) || 'Facturo';
  const shortName = clip(input.shortName?.trim() || name, SHORT_NAME_MAX) || 'Facturo';
  const base = '/' + (input.base ?? '/').replace(/^\/+|\/+$/g, '');
  const root = input.origin.replace(/\/+$/, '') + (base === '/' ? '/' : base + '/');
  const icons: ManifestIcon[] = [];
  for (const size of APP_ICON_SIZES) {
    const src = input.icons[size];
    if (src) icons.push({ src, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' });
  }
  // Sin íconos dibujados queda el de siempre, para no instalar una app sin ícono.
  if (icons.length === 0) icons.push({ src: root + 'icon.svg', sizes: 'any', type: 'image/svg+xml' });
  return {
    name,
    short_name: shortName,
    start_url: root,
    scope: root,
    display: 'standalone',
    background_color: input.theme.background,
    theme_color: input.theme.primary,
    lang: 'es',
    icons,
  };
}
