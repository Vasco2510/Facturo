/** Colores de la marca, editables desde Vitrina › Apariencia. */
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

/** Completa con `fallback` lo que falte o no sea un color válido. */
export function normalizeTheme(raw: unknown, fallback: Theme = DEFAULT_THEME): Theme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...fallback };
  for (const k of Object.keys(DEFAULT_THEME) as (keyof Theme)[]) out[k] = normalizeHex(r[k]) ?? fallback[k];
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

/** Variables CSS que usa styles.css. Se derivan bordes, texto secundario y avisos para que todo combine. */
export function themeToCssVars(t: Theme): Record<string, string> {
  const dark = isDarkTheme(t);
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
    // Avisos y errores: en un tema oscuro se aclaran o se oscurecen para que se lean sobre las tarjetas.
    '--warn': mix('#f59e0b', t.surface, dark ? 0.75 : 0.8),
    '--err': contrastRatio('#b91c1c', t.surface) >= MIN_CONTRAST ? '#b91c1c' : '#fca5a5',
  };
}

/** Un tema es oscuro si su fondo es más oscuro que su texto. */
export function isDarkTheme(t: Theme): boolean {
  return luminance(t.background) < luminance(t.text);
}

// ---- Modo claro / oscuro y temas listos (bloque 141) ----

/** Claro, oscuro o automático (sigue lo que tenga elegido el celular o la computadora). */
export type ColorMode = 'claro' | 'oscuro' | 'auto';

export const COLOR_MODES: readonly { id: ColorMode; label: string; help: string }[] = [
  { id: 'claro', label: 'Claro', help: 'Siempre los colores claros.' },
  { id: 'oscuro', label: 'Oscuro', help: 'Siempre los colores oscuros: cansa menos la vista de noche.' },
  { id: 'auto', label: 'Automático', help: 'Claro u oscuro según lo que tenga elegido el celular.' },
];

export function normalizeColorMode(raw: unknown): ColorMode {
  return raw === 'oscuro' || raw === 'auto' ? raw : 'claro';
}

/** Qué colores van ahora: en «auto» manda la preferencia del equipo (`prefers-color-scheme: dark`). */
export function resolveColorMode(mode: ColorMode, prefersDark: boolean): 'claro' | 'oscuro' {
  if (mode === 'auto') return prefersDark ? 'oscuro' : 'claro';
  return mode;
}

/** El tema que se aplica según el modo y la preferencia del equipo. */
export function activeTheme(c: { theme: Theme; themeDark: Theme; colorMode: ColorMode }, prefersDark: boolean): Theme {
  return resolveColorMode(c.colorMode, prefersDark) === 'oscuro' ? c.themeDark : c.theme;
}

export interface ThemePreset {
  id: string;
  label: string;
  /** Para qué negocio queda bien, en pocas palabras. */
  help: string;
  light: Theme;
  dark: Theme;
}

/** Los colores oscuros de fábrica (acompañan a DEFAULT_THEME). */
export const DEFAULT_DARK_THEME: Theme = {
  primary: '#2dd4bf',
  accent: '#34d399',
  background: '#0f172a',
  surface: '#1e293b',
  text: '#e2e8f0',
};

/** Seis temas de partida, cada uno con su versión clara y oscura; todos pasan WCAG AA (probado). */
export const THEME_PRESETS: readonly ThemePreset[] = [
  { id: 'facturo', label: 'Verde Facturo', help: 'El de fábrica: sobrio y fresco.', light: DEFAULT_THEME, dark: DEFAULT_DARK_THEME },
  {
    id: 'oceano',
    label: 'Azul océano',
    help: 'Confianza: farmacias, librerías, ferreterías.',
    light: { primary: '#1d4ed8', accent: '#047857', background: '#f8fafc', surface: '#ffffff', text: '#0f172a' },
    dark: { primary: '#60a5fa', accent: '#4ade80', background: '#0b1220', surface: '#172033', text: '#e5e7eb' },
  },
  {
    id: 'bodega',
    label: 'Rojo bodega',
    help: 'Llamativo: bodegas, minimarkets, carnes.',
    light: { primary: '#b91c1c', accent: '#15803d', background: '#fffbf5', surface: '#ffffff', text: '#1c1917' },
    dark: { primary: '#f87171', accent: '#4ade80', background: '#1c1917', surface: '#292524', text: '#f5f5f4' },
  },
  {
    id: 'mandarina',
    label: 'Naranja mandarina',
    help: 'Alegre: panaderías, juguerías, snacks.',
    light: { primary: '#c2410c', accent: '#047857', background: '#fffbeb', surface: '#ffffff', text: '#1c1917' },
    dark: { primary: '#fb923c', accent: '#34d399', background: '#18120b', surface: '#27201a', text: '#fafaf9' },
  },
  {
    id: 'uva',
    label: 'Morado uva',
    help: 'Moderno: boutiques, regalos, cosméticos.',
    light: { primary: '#6d28d9', accent: '#047857', background: '#faf5ff', surface: '#ffffff', text: '#1e1b4b' },
    dark: { primary: '#a78bfa', accent: '#34d399', background: '#13111c', surface: '#1f1b2e', text: '#ede9fe' },
  },
  {
    id: 'grafito',
    label: 'Grafito',
    help: 'Neutro: tecnología, repuestos, oficinas.',
    light: { primary: '#334155', accent: '#047857', background: '#f1f5f9', surface: '#ffffff', text: '#0f172a' },
    dark: { primary: '#cbd5e1', accent: '#4ade80', background: '#0a0a0a', surface: '#171717', text: '#f5f5f5' },
  },
];

export function sameTheme(a: Theme, b: Theme): boolean {
  return (Object.keys(DEFAULT_THEME) as (keyof Theme)[]).every((k) => a[k] === b[k]);
}

/** El tema listo que coincide con estos colores, o null si se ajustaron a mano. */
export function presetOf(light: Theme, dark: Theme): ThemePreset | null {
  return THEME_PRESETS.find((p) => sameTheme(p.light, light) && sameTheme(p.dark, dark)) ?? null;
}
