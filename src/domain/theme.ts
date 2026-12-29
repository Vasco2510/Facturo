/** Los cinco colores base de la marca (bloques 6 y 141). */
export interface BaseTheme {
  primary: string; // pestaña activa, opciones elegidas, barras
  accent: string; // éxito: venta registrada, vuelto, avisos buenos
  background: string; // fondo de la app
  surface: string; // tarjetas, tablas, diálogos
  text: string;
}

/**
 * Colores de la marca, editables desde Vitrina › Apariencia. El bloque 142 suma cabecera, botones, alerta y error;
 * el texto encima de la cabecera, los botones y los errores no se elige: se calcula para que se lea (`readableOn`).
 */
export interface Theme extends BaseTheme {
  header: string; // fondo de la cabecera
  button: string; // botones principales (Cobrar, Guardar)
  warning: string; // alertas (stock bajo, sin guardar): se usa como texto y, aclarado, como fondo
  error: string; // errores y acciones peligrosas
}

export const MIN_CONTRAST = 4.5; // WCAG AA para texto normal

const EXTRA_KEYS = ['header', 'button', 'warning', 'error'] as const;

/**
 * Los colores nuevos a partir de los cinco de siempre: así los datos guardados antes del bloque 142 se ven igual
 * (botones del color principal, errores rojos legibles) y los temas listos siguen reconociéndose.
 */
export function deriveTheme(b: BaseTheme): Theme {
  const darkBg = luminance(b.background) < luminance(b.text);
  return {
    primary: b.primary,
    accent: b.accent,
    background: b.background,
    surface: b.surface,
    text: b.text,
    header: b.surface,
    button: b.primary,
    warning: darkBg ? '#fbbf24' : '#b45309',
    error: contrastRatio('#b91c1c', b.surface) >= MIN_CONTRAST ? '#b91c1c' : '#fca5a5',
  };
}

/**
 * Tema de fábrica desde el bloque 224 (pedido de V45C0): blanco y vino (granate) tendiendo a oscuros, con plomos y azul
 * marino. Fondo plomo muy claro, tarjetas blancas, texto azul marino casi negro, cabecera azul marino y botones vino. El
 * verde queda solo para «éxito» (venta registrada): es un significado, no decoración. Los datos ya guardados con otro
 * tema no cambian (normalizeSettings conserva lo guardado).
 */
export const DEFAULT_THEME: Theme = {
  primary: '#6d1a36',
  accent: '#1f7a55',
  background: '#f2f3f5',
  surface: '#ffffff',
  text: '#1b2333',
  header: '#16213e',
  button: '#6d1a36',
  warning: '#9a5b13',
  error: '#b42318',
};

/** El verde de fábrica hasta el bloque 223: queda como tema listo «Verde fresco». */
export const GREEN_THEME: Theme = deriveTheme({
  primary: '#0f766e',
  accent: '#047857',
  background: '#f8fafc',
  surface: '#ffffff',
  text: '#0f172a',
});

export const THEME_LABELS: Record<keyof Theme, string> = {
  primary: 'Color principal',
  accent: 'Éxito (venta registrada)',
  background: 'Fondo',
  surface: 'Tarjetas',
  text: 'Texto',
  header: 'Cabecera',
  button: 'Botones principales',
  warning: 'Alertas',
  error: 'Errores',
};

/** "#ABC" o "#aabbcc" -> "#aabbcc"; null si no es un color hex válido. */
export function normalizeHex(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const v = input.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('');
  return null;
}

/**
 * Completa con `fallback` los colores base que falten o no sean válidos. Los colores del bloque 142 que falten
 * (datos guardados antes) se derivan de los colores base con `deriveTheme`, para que nada cambie al migrar.
 */
export function normalizeTheme(raw: unknown, fallback: Theme = DEFAULT_THEME): Theme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const base: BaseTheme = { ...fallback };
  for (const k of ['primary', 'accent', 'background', 'surface', 'text'] as const) base[k] = normalizeHex(r[k]) ?? fallback[k];
  // Extras que faltan: si la base es la del tema de respaldo, sus propios extras (el tema de fábrica tiene cabecera azul
  // marino propia, bloque 224); si no, se calculan desde la base como siempre (los datos viejos se ven igual).
  const sameBase = (['primary', 'accent', 'background', 'surface', 'text'] as const).every((k) => base[k] === fallback[k]);
  const out = sameBase ? { ...fallback } : deriveTheme(base);
  for (const k of EXTRA_KEYS) out[k] = normalizeHex(r[k]) ?? out[k];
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

/**
 * El texto que va encima de un color (botones, cabecera, errores), elegido solo para que se lea: blanco o el
 * oscuro de la marca (el que se lea mejor), y si ninguno llega a 4.5:1, blanco o negro puro. Con blanco o negro siempre se llega (peor caso ≈ 4.6:1).
 */
export function readableOn(bg: string): string {
  const white = contrastRatio('#ffffff', bg);
  const dark = contrastRatio('#0f172a', bg);
  if (Math.max(white, dark) >= MIN_CONTRAST) return white >= dark ? '#ffffff' : '#0f172a';
  return contrastRatio('#000000', bg) > white ? '#000000' : '#ffffff';
}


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
  check(readableOn(t.button), t.button, 'Texto de los botones');
  check(readableOn(t.header), t.header, 'Texto de la cabecera');
  check(t.accent, t.surface, 'Color de éxito sobre las tarjetas');
  check(t.warning, t.surface, 'Color de alerta sobre las tarjetas');
  check(t.text, warnBg(t), 'Texto sobre el fondo de las alertas');
  check(t.error, t.surface, 'Color de error sobre las tarjetas');
  return w;
}

/** Fondo suave de las alertas: el color de alerta muy mezclado con las tarjetas. */
function warnBg(t: Theme): string {
  return mix(t.warning, t.surface, 0.82);
}

/** Verde de acción positiva (bloque 236): con texto blanco da 5:1 de contraste. */
export const GO_GREEN = '#15803d';
/** Bloque 258: amarillo mostaza del lápiz «editar la sugerencia de la IA». Fijo, como el verde de «seguir». */
export const EDIT_MUSTARD = '#d4a017';

/**
 * Texto secundario (bloque 244): la mezcla de siempre (45 % hacia la tarjeta) se oscurece/aclara hacia el texto hasta
 * llegar a 4.6:1 contra la tarjeta, el fondo y la superficie más elevada (axe pedía 4.5:1 y el gris anterior daba 3.6:1).
 */
export function mutedText(t: Theme): string {
  const lift = isDarkTheme(t) ? '#ffffff' : t.text;
  const backs = [t.surface, t.background, mix(t.surface, lift, isDarkTheme(t) ? 0.09 : 0.05)];
  for (let k = 0.45; k > 0; k -= 0.01) {
    const c = mix(t.text, t.surface, k);
    if (backs.every((b) => contrastRatio(c, b) >= 4.6)) return c;
  }
  return t.text;
}

/**
 * Variables CSS que usa styles.css. Se derivan bordes, texto secundario y fondos suaves para que todo combine;
 * cada `--on-*` es el texto legible sobre ese color.
 */
export function themeToCssVars(t: Theme): Record<string, string> {
  return {
    '--accent': t.primary,
    '--on-accent': readableOn(t.primary),
    '--btn': t.button,
    '--on-btn': readableOn(t.button),
    '--header': t.header,
    '--on-header': readableOn(t.header),
    '--ok': t.accent,
    '--ok-bg': mix(t.accent, t.surface, 0.85),
    // Bloque 236: verde de «seguir / completar» (botón «Completar ficha»). Fijo, como el destello de lectura.
    '--go': GO_GREEN,
    '--on-go': readableOn(GO_GREEN),
    '--edit': EDIT_MUSTARD,
    '--on-edit': readableOn(EDIT_MUSTARD),
    '--bg': t.background,
    '--card': t.surface,
    '--text': t.text,
    '--muted': mutedText(t),
    '--border': mix(t.text, t.surface, 0.8),
    '--border-soft': mix(t.text, t.surface, 0.88),
    // Alertas: `--warn` es el fondo suave (cajas de aviso) y `--warn-strong` el color para texto e insignias.
    '--warn': warnBg(t),
    '--warn-strong': t.warning,
    '--err': t.error,
    '--on-err': readableOn(t.error),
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
  primary: '#d0708c',
  accent: '#4fbf8b',
  background: '#0e1424',
  surface: '#182036',
  text: '#e7e9ee',
  header: '#0a0f1c',
  button: '#9b2c4f',
  warning: '#f5b748',
  error: '#ff8a80',
};

export const GREEN_DARK_THEME: Theme = deriveTheme({
  primary: '#2dd4bf',
  accent: '#34d399',
  background: '#0f172a',
  surface: '#1e293b',
  text: '#e2e8f0',
});

/** Seis temas de partida, cada uno con su versión clara y oscura; todos pasan WCAG AA (probado). */
export const THEME_PRESETS: readonly ThemePreset[] = [
  { id: 'facturo', label: 'Vino y azul marino', help: 'El de Facturo: blanco, vino, plomos y azul marino. Elegante y serio.', light: DEFAULT_THEME, dark: DEFAULT_DARK_THEME },
  { id: 'verde', label: 'Verde fresco', help: 'Sobrio y fresco (el de fábrica hasta diciembre 2026).', light: GREEN_THEME, dark: GREEN_DARK_THEME },
  {
    id: 'oceano',
    label: 'Azul océano',
    help: 'Confianza: farmacias, librerías, ferreterías.',
    light: deriveTheme({ primary: '#1d4ed8', accent: '#047857', background: '#f8fafc', surface: '#ffffff', text: '#0f172a' }),
    dark: deriveTheme({ primary: '#60a5fa', accent: '#4ade80', background: '#0b1220', surface: '#172033', text: '#e5e7eb' }),
  },
  {
    id: 'bodega',
    label: 'Rojo bodega',
    help: 'Llamativo: bodegas, minimarkets, carnes.',
    light: deriveTheme({ primary: '#b91c1c', accent: '#15803d', background: '#fffbf5', surface: '#ffffff', text: '#1c1917' }),
    dark: deriveTheme({ primary: '#f87171', accent: '#4ade80', background: '#1c1917', surface: '#292524', text: '#f5f5f4' }),
  },
  {
    id: 'mandarina',
    label: 'Naranja mandarina',
    help: 'Alegre: panaderías, juguerías, snacks.',
    light: deriveTheme({ primary: '#c2410c', accent: '#047857', background: '#fffbeb', surface: '#ffffff', text: '#1c1917' }),
    dark: deriveTheme({ primary: '#fb923c', accent: '#34d399', background: '#18120b', surface: '#27201a', text: '#fafaf9' }),
  },
  {
    id: 'uva',
    label: 'Morado uva',
    help: 'Moderno: boutiques, regalos, cosméticos.',
    light: deriveTheme({ primary: '#6d28d9', accent: '#047857', background: '#faf5ff', surface: '#ffffff', text: '#1e1b4b' }),
    dark: deriveTheme({ primary: '#a78bfa', accent: '#34d399', background: '#13111c', surface: '#1f1b2e', text: '#ede9fe' }),
  },
  {
    id: 'grafito',
    label: 'Grafito',
    help: 'Neutro: tecnología, repuestos, oficinas.',
    light: deriveTheme({ primary: '#334155', accent: '#047857', background: '#f1f5f9', surface: '#ffffff', text: '#0f172a' }),
    dark: deriveTheme({ primary: '#cbd5e1', accent: '#4ade80', background: '#0a0a0a', surface: '#171717', text: '#f5f5f5' }),
  },
];

export function sameTheme(a: Theme, b: Theme): boolean {
  return (Object.keys(THEME_LABELS) as (keyof Theme)[]).every((k) => a[k] === b[k]);
}

/** El tema listo que coincide con estos colores, o null si se ajustaron a mano. */
export function presetOf(light: Theme, dark: Theme): ThemePreset | null {
  return THEME_PRESETS.find((p) => sameTheme(p.light, light) && sameTheme(p.dark, dark)) ?? null;
}
