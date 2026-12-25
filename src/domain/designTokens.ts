import { contrastRatio, isDarkTheme, mix, mutedText, readableOn, type Theme } from './theme';

/**
 * Tokens del sistema de diseño (bloque 205). Están en un solo lugar para que cada pantalla use la misma escala de
 * letra, espacio, radio, elevación y estados, y para que cada estado se lea en CADA tema del dueño.
 * - Texto ≥ 4.5:1 sobre su fondo y bordes ≥ 3:1 (WCAG 1.4.3 y 1.4.11), probado en `designTokens.test.ts` para cada
 *   tema de `THEME_PRESETS`.
 * - Tailwind los lee en `src/tailwind.css` (`@theme inline`): la escala de letra va escrita allí con las mismas
 *   fórmulas (la prueba compara), los colores de estado llegan como variables `--st-*` que pone `applyTheme`.
 * Guía con ejemplos: `docs/DISENO.md`.
 */

// ---------------------------------------------------------------------------------------------------------------
// Letra

/**
 * Escala tipográfica relativa al tamaño que eligió el dueño (Apariencia › Letras: 14, 16 o 18 px = `--font-size`).
 * Con 16 px da los mismos tamaños que Tailwind trae (12, 14, 16, 18, 20, 24, 30 px), así no cambia nada hoy; con
 * «Grande» todo crece junto. Ningún paso baja de `MIN_TEXT_PX`.
 */
export const TYPE_SCALE = {
  xs: { factor: 0.75, leading: 1.4 },
  sm: { factor: 0.875, leading: 1.45 },
  base: { factor: 1, leading: 1.5 },
  lg: { factor: 1.125, leading: 1.45 },
  xl: { factor: 1.25, leading: 1.4 },
  '2xl': { factor: 1.5, leading: 1.3 },
  '3xl': { factor: 1.875, leading: 1.2 },
} as const;
export type TypeStep = keyof typeof TYPE_SCALE;
export const TYPE_STEPS = Object.keys(TYPE_SCALE) as TypeStep[];

/** Nada se escribe más chico que esto, aunque el dueño elija letra «Pequeña» (14 px × 0.75 = 10.5 → 12). */
export const MIN_TEXT_PX = 12;

/** Tamaño en px de un paso para una letra base (para pruebas y para quien calcule fuera de CSS). */
export function typeSizePx(step: TypeStep, basePx: number): number {
  return Math.max(MIN_TEXT_PX, Math.round(basePx * TYPE_SCALE[step].factor * 100) / 100);
}

/** La misma regla escrita en CSS; es lo que va en `tailwind.css` como `--text-<paso>`. */
export function typeSizeCss(step: TypeStep): string {
  return `max(${MIN_TEXT_PX}px, calc(var(--font-size, 16px) * ${TYPE_SCALE[step].factor}))`;
}

// ---------------------------------------------------------------------------------------------------------------
// Espacio, radios y elevación

/** Espacios: múltiplos de 4 px (= la unidad `--spacing` de Tailwind: `gap-2` = 8 px, `p-4` = 16 px). */
export const SPACE_UNIT_PX = 4;
export const SPACE_STEPS = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16] as const;
export const SPACE_PX: readonly number[] = SPACE_STEPS.map((s) => s * SPACE_UNIT_PX);

/** Uso de cada espacio (lo que repite `docs/DISENO.md`). */
export const SPACE_USE: Record<number, string> = {
  1: 'entre ícono y texto',
  2: 'entre etiqueta, campo y ayuda',
  3: 'entre botones de una fila',
  4: 'relleno de tarjetas y entre campos',
  6: 'entre secciones de una pantalla',
  8: 'entre bloques grandes (cabecera de pantalla → contenido)',
};

/**
 * Radios por nivel. Los valores salen del estilo de esquinas del dueño (Apariencia › Estilo, `styleToCssVars` y
 * `styleSurfaceVars`); aquí solo se nombra qué variable usa cada cosa.
 */
export const RADII = {
  control: 'var(--radius)', // campos, botones chicos
  button: 'var(--radius-btn)',
  card: 'var(--radius-card)',
  dialog: 'var(--radius-dialog)',
  sheet: 'var(--radius-sheet)',
  pill: '999px', // insignias de estado
} as const;

/** Elevación: 0 = plano (listas largas, Caja), 1 = tarjeta, 2 = menú o tarjeta al pasar, 3 = diálogo. */
export const ELEVATION = ['none', 'var(--shadow-1)', 'var(--shadow-2)', 'var(--shadow-3)'] as const;

// ---------------------------------------------------------------------------------------------------------------
// Estados

export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_BORDER_CONTRAST = 3;

export type StateName = 'hover' | 'activo' | 'foco' | 'deshabilitado' | 'cargando' | 'error' | 'exito' | 'aviso' | 'vacio';
export const STATE_NAMES: readonly StateName[] = ['hover', 'activo', 'foco', 'deshabilitado', 'cargando', 'error', 'exito', 'aviso', 'vacio'];

export interface StateColors {
  /** Fondo del elemento en ese estado. */
  bg: string;
  /** Texto encima de `bg` (≥ 4.5:1). */
  text: string;
  /** Borde, anillo o barra que marca el estado (≥ 3:1 contra la tarjeta y contra el fondo de la página). */
  border: string;
}

/** Qué significa cada estado y cómo se ve (la tabla de `docs/DISENO.md`). */
export const STATE_HELP: Record<StateName, string> = {
  hover: 'El puntero está encima: fondo un poco más marcado. En el celular no existe; nunca es la única señal.',
  activo: 'Elegido o presionado (pestaña, opción, filtro): fondo del color principal.',
  foco: 'Llegó con el teclado: anillo del color de foco por fuera, nunca se quita.',
  deshabilitado: 'No se puede usar ahora: fondo apagado y borde punteado; el texto sigue legible y cerca dice por qué.',
  cargando: 'Esperando: texto «Guardando…» y una barra; el botón no se puede tocar dos veces.',
  error: 'Algo salió mal o falta: borde y texto del color de error, con qué hacer.',
  exito: 'Salió bien: texto del color de éxito que dice qué pasó.',
  aviso: 'Atención sin ser error (stock bajo, sin guardar).',
  vacio: 'No hay nada que mostrar: borde punteado, qué pasa y qué hacer.',
};

/**
 * El color `fg` movido hacia `toward` (el texto del tema) lo justo para leerse sobre todos los `backs`. Si el color
 * del dueño ya alcanza, queda tal cual: así se respeta su marca y solo se corrige cuando haría falta.
 */
export function ensureContrast(fg: string, backs: readonly string[], min: number, toward: string): string {
  for (let k = 0; k <= 1.0001; k += 0.02) {
    const c = mix(fg, toward, k);
    if (backs.every((b) => contrastRatio(c, b) >= min)) return c;
  }
  return toward;
}

/** Color fuerte de un estado (error, éxito, aviso) y su fondo suave, legibles en la tarjeta y en la página. */
function toneState(t: Theme, color: string, dark: boolean): StateColors {
  const bg = mix(t.surface, color, dark ? 0.18 : 0.1);
  const text = ensureContrast(color, [t.surface, t.background, bg], MIN_TEXT_CONTRAST, t.text);
  const border = ensureContrast(color, [t.surface, t.background], MIN_BORDER_CONTRAST, t.text);
  return { bg, text, border };
}

/** Los colores de cada estado para un tema. */
export function stateColors(t: Theme): Record<StateName, StateColors> {
  const dark = isDarkTheme(t);
  const lift = dark ? '#ffffff' : t.text;
  const surface2 = mix(t.surface, lift, dark ? 0.05 : 0.025);
  const surface3 = mix(t.surface, lift, dark ? 0.09 : 0.05);
  const strongBorder = ensureContrast(mix(t.text, t.surface, 0.55), [t.surface, t.background], MIN_BORDER_CONTRAST, t.text);
  const muted = mutedText(t);
  const disabledText = ensureContrast(muted, [surface3], MIN_TEXT_CONTRAST, t.text);
  const focus = ensureContrast(t.primary, [t.surface, t.background], MIN_BORDER_CONTRAST, t.text);
  const active = t.primary;
  return {
    hover: { bg: surface2, text: t.text, border: strongBorder },
    activo: { bg: active, text: readableOn(active), border: ensureContrast(active, [t.surface, t.background], MIN_BORDER_CONTRAST, t.text) },
    foco: { bg: t.surface, text: t.text, border: focus },
    deshabilitado: { bg: surface3, text: disabledText, border: strongBorder },
    cargando: { bg: surface2, text: ensureContrast(muted, [surface2], MIN_TEXT_CONTRAST, t.text), border: focus },
    error: toneState(t, t.error, dark),
    exito: toneState(t, t.accent, dark),
    aviso: toneState(t, t.warning, dark),
    vacio: { bg: t.surface, text: muted, border: strongBorder },
  };
}

/** Variables `--st-<estado>-bg|text|border` que pone `applyTheme` y que Tailwind usa (`bg-st-error`, `border-st-foco`…). */
export function stateCssVars(t: Theme): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, c] of Object.entries(stateColors(t))) {
    out[`--st-${name}-bg`] = c.bg;
    out[`--st-${name}-text`] = c.text;
    out[`--st-${name}-border`] = c.border;
  }
  return out;
}
