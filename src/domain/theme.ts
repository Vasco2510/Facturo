/** Colores de la marca, editables desde Admin › Configuración › Apariencia. */
export interface Theme {
  primary: string; // botones principales y pestaña activa
  accent: string; // mensajes de éxito y avisos de venta registrada
  background: string; // fondo de la app
  surface: string; // tarjetas, tablas, diálogos
  text: string;
}

export const DEFAULT_THEME: Theme = {
  primary: '#0f766e',
  accent: '#047857',
  background: '#f8fafc',
  surface: '#ffffff',
  text: '#0f172a',
};

export const THEME_LABELS: Record<keyof Theme, string> = {
  primary: 'Color principal',
  accent: 'Color de acento',
  background: 'Fondo',
  surface: 'Tarjetas',
  text: 'Texto',
};

/** "#ABC" o "#aabbcc" -> "#aabbcc"; null si no es un color hex válido. */
export function normalizeHex(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const v = input.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('');
  return null;
}

export function normalizeTheme(raw: unknown): Theme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_THEME };
  for (const k of Object.keys(DEFAULT_THEME) as (keyof Theme)[]) out[k] = normalizeHex(r[k]) ?? DEFAULT_THEME[k];
  return out;
}

function rgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex) ?? '#000000';
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function toHex([r, g, b]: number[]): string {
  return '#' + [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');
}

/** Mezcla: t = 0 devuelve a, t = 1 devuelve b. */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return toHex(x.map((c, i) => c + (y[i] - c) * t));
}

/** Luminancia relativa WCAG 2.x. */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Texto blanco u oscuro, el que se lea mejor sobre ese color. */
export function readableOn(bg: string): string {
  return contrastRatio('#ffffff', bg) >= contrastRatio('#0f172a', bg) ? '#ffffff' : '#0f172a';
}

export const MIN_CONTRAST = 4.5; // WCAG AA para texto normal

/** Avisos de legibilidad (no bloquean el guardado). */
export function themeWarnings(t: Theme): string[] {
  const w: string[] = [];
  const check = (a: string, b: string, what: string) => {
    const r = contrastRatio(a, b);
    if (r < MIN_CONTRAST) w.push(`${what}: contraste ${r.toFixed(1)}:1, se recomienda al menos 4.5:1`);
  };
  check(t.text, t.background, 'Texto sobre el fondo');
  check(t.text, t.surface, 'Texto sobre las tarjetas');
  check(readableOn(t.primary), t.primary, 'Texto de los botones principales');
  check(t.accent, t.surface, 'Color de acento sobre las tarjetas');
  return w;
}

/** Variables CSS que usa styles.css. Se derivan bordes y texto secundario para que todo combine. */
export function themeToCssVars(t: Theme): Record<string, string> {
  return {
    '--accent': t.primary,
    '--on-accent': readableOn(t.primary),
    '--ok': t.accent,
    '--ok-bg': mix(t.accent, t.surface, 0.85),
    '--bg': t.background,
    '--card': t.surface,
    '--text': t.text,
    '--muted': mix(t.text, t.surface, 0.45),
    '--border': mix(t.text, t.surface, 0.8),
    '--border-soft': mix(t.text, t.surface, 0.88),
  };
}
