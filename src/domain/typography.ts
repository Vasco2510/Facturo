/**
 * Tipografía de la marca. Hoy solo pilas de fuentes que ya vienen en los equipos: funciona sin internet.
 * Letras por parte (bloque 143): una fuente para el texto, otra para los títulos, el grosor de los títulos
 * y el tamaño del total en la Caja.
 *
 * Lugar para Google Fonts (bloque 32): cada opción dice de dónde sale (`source`). Las de `google` traen su
 * `family` y `googleFontsHref` arma el enlace de la hoja de estilos; si no hay internet, la pila sigue con las
 * fuentes del equipo. Mientras el bloque 32 no llegue, la lista solo tiene fuentes locales y el enlace es `null`.
 */
export type FontId = 'system' | 'serif' | 'rounded' | 'mono';
export type FontSizeId = 'small' | 'normal' | 'large';
export type HeadingWeightId = 'normal' | 'semibold' | 'bold' | 'black';
export type TotalSizeId = 'normal' | 'grande' | 'enorme';

export interface Typography {
  /** Fuente del texto. */
  font: FontId;
  /** Tamaño base del texto. */
  size: FontSizeId;
  /** Fuente de los títulos. */
  headingFont: FontId;
  /** Grosor de los títulos. */
  headingWeight: HeadingWeightId;
  /** Tamaño del total en la Caja. */
  totalSize: TotalSizeId;
}

/** De fábrica = como se veía antes del bloque 143 (títulos en negrita, total de 1.4rem). */
export const DEFAULT_TYPOGRAPHY: Typography = { font: 'system', size: 'normal', headingFont: 'system', headingWeight: 'bold', totalSize: 'normal' };

export type FontSource = 'local' | 'google';

export interface FontOption {
  id: FontId;
  label: string;
  stack: string;
  source: FontSource;
  /** Solo para `google`: nombre de la familia en Google Fonts (p. ej. «Nunito»). */
  family?: string;
}

export const FONT_OPTIONS: FontOption[] = [
  { id: 'system', label: 'Sistema (la del equipo)', source: 'local', stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif" },
  { id: 'serif', label: 'Con serifa (clásica)', source: 'local', stack: "Georgia, Cambria, 'Times New Roman', 'Noto Serif', serif" },
  { id: 'rounded', label: 'Redondeada (amigable)', source: 'local', stack: "ui-rounded, 'SF Pro Rounded', 'Nunito', 'Varela Round', 'Arial Rounded MT Bold', system-ui, sans-serif" },
  { id: 'mono', label: 'Monoespaciada (técnica)', source: 'local', stack: "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace" },
];

export const SIZE_OPTIONS: { id: FontSizeId; label: string; px: number }[] = [
  { id: 'small', label: 'Pequeño', px: 14 },
  { id: 'normal', label: 'Normal', px: 16 },
  { id: 'large', label: 'Grande', px: 18 },
];

export const HEADING_WEIGHT_OPTIONS: { id: HeadingWeightId; label: string; weight: number }[] = [
  { id: 'normal', label: 'Normal', weight: 400 },
  { id: 'semibold', label: 'Seminegrita', weight: 600 },
  { id: 'bold', label: 'Negrita', weight: 700 },
  { id: 'black', label: 'Extra negrita', weight: 800 },
];

export const TOTAL_SIZE_OPTIONS: { id: TotalSizeId; label: string; help: string; rem: number }[] = [
  { id: 'normal', label: 'Normal', help: 'Como el resto de la Caja.', rem: 1.4 },
  { id: 'grande', label: 'Grande', help: 'Se lee a un brazo de distancia.', rem: 1.8 },
  { id: 'enorme', label: 'Enorme', help: 'Para que el cliente lo vea desde el mostrador.', rem: 2.4 },
];

function pick<T extends string>(options: { id: T }[], value: unknown, fallback: T): T {
  return options.some((o) => o.id === value) ? (value as T) : fallback;
}

/** Limpia lo guardado. Datos de antes del bloque 143 (solo `font` y `size`): los títulos usan la misma fuente del texto. */
export function normalizeTypography(raw: unknown): Typography {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const font = pick(FONT_OPTIONS, r.font, DEFAULT_TYPOGRAPHY.font);
  return {
    font,
    size: pick(SIZE_OPTIONS, r.size, DEFAULT_TYPOGRAPHY.size),
    headingFont: pick(FONT_OPTIONS, r.headingFont, font),
    headingWeight: pick(HEADING_WEIGHT_OPTIONS, r.headingWeight, DEFAULT_TYPOGRAPHY.headingWeight),
    totalSize: pick(TOTAL_SIZE_OPTIONS, r.totalSize, DEFAULT_TYPOGRAPHY.totalSize),
  };
}

export function sameTypography(a: Typography, b: Typography): boolean {
  return a.font === b.font && a.size === b.size && a.headingFont === b.headingFont && a.headingWeight === b.headingWeight && a.totalSize === b.totalSize;
}

export function fontOption(id: FontId, options: FontOption[] = FONT_OPTIONS): FontOption {
  return options.find((f) => f.id === id) ?? options[0];
}

export function fontStack(id: FontId, options: FontOption[] = FONT_OPTIONS): string {
  return fontOption(id, options).stack;
}

export function typographyToCssVars(t: Typography, options: FontOption[] = FONT_OPTIONS): Record<string, string> {
  const px = (SIZE_OPTIONS.find((s) => s.id === t.size) ?? SIZE_OPTIONS[1]).px;
  const weight = (HEADING_WEIGHT_OPTIONS.find((w) => w.id === t.headingWeight) ?? HEADING_WEIGHT_OPTIONS[2]).weight;
  const total = (TOTAL_SIZE_OPTIONS.find((s) => s.id === t.totalSize) ?? TOTAL_SIZE_OPTIONS[0]).rem;
  return {
    '--font': fontStack(t.font, options),
    '--font-size': `${px}px`,
    '--font-heading': fontStack(t.headingFont, options),
    '--heading-weight': String(weight),
    '--total-size': `${total}rem`,
  };
}

/**
 * Enlace de Google Fonts para las fuentes elegidas que salen de Google, o `null` si todas son del equipo.
 * Pide los grosores 400 y el de los títulos, con `display=swap` para que el texto se vea mientras carga.
 */
export function googleFontsHref(t: Typography, options: FontOption[] = FONT_OPTIONS): string | null {
  const weight = (HEADING_WEIGHT_OPTIONS.find((w) => w.id === t.headingWeight) ?? HEADING_WEIGHT_OPTIONS[2]).weight;
  const wanted = new Map<string, Set<number>>();
  const add = (id: FontId, w: number) => {
    const o = fontOption(id, options);
    if (o.source !== 'google' || !o.family) return;
    const set = wanted.get(o.family) ?? new Set<number>();
    set.add(w);
    wanted.set(o.family, set);
  };
  add(t.font, 400);
  add(t.font, 700);
  add(t.headingFont, weight);
  if (wanted.size === 0) return null;
  const families = [...wanted.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([family, ws]) => `family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@${[...ws].sort((a, b) => a - b).join(';')}`);
  return `https://fonts.googleapis.com/css2?${families.join('&')}&display=swap`;
}
