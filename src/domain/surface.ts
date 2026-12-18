import { contrastRatio, isDarkTheme, mix, normalizeHex, readableOn, type Theme } from './theme';
import { normalizeStyle, type Style } from './style';

/**
 * Base visual (bloque 179): profundidad, vidrio, degradados, foco y movimiento, todo derivado de los colores del tema
 * y del estilo (esquinas) con funciones puras, para que las pruebas lo verifiquen con cada tema listo.
 * styles.css solo usa estas variables (con respaldo si faltan); no hay colores fijos.
 */

/** "#rrggbb" + opacidad -> "rgba(r, g, b, a)". */
export function rgba(hex: string, alpha: number): string {
  const h = normalizeHex(hex) ?? '#000000';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

/** Opacidad del vidrio: alta a propósito, para que el texto se lea sea lo que sea que haya detrás. */
export const GLASS_ALPHA = 0.9;
export const GLASS_BLUR = '12px';

/** Duraciones cortas (150–250 ms). */
export const MOTION = { fast: '150ms', base: '200ms', slow: '250ms', ease: 'cubic-bezier(0.2, 0, 0, 1)' } as const;

/** Tono del vidrio y de las superficies elevadas: la cabecera sobre el fondo, mezcladas con el texto o con el fondo. */
export function glassHeader(t: Theme): string {
  return rgba(t.header, GLASS_ALPHA);
}

/** Peor caso detrás del vidrio de la cabecera: el fondo o el texto de la app (los extremos de la página). */
export function glassWorstCases(t: Theme): string[] {
  return [mix(t.header, t.background, 1 - GLASS_ALPHA), mix(t.header, t.text, 1 - GLASS_ALPHA)];
}

/** Texto sobre el vidrio de la cabecera: legible incluso en el peor caso. */
export function onGlass(t: Theme): string {
  const worst = glassWorstCases(t);
  const cands = ['#ffffff', '#0f172a', '#000000'];
  const ok = (c: string) => worst.every((w) => contrastRatio(c, w) >= 4.5);
  return (ok(readableOn(t.header)) ? readableOn(t.header) : cands.find(ok)) ?? readableOn(t.header);
}

/** Extremo de un degradado: se aleja del color del texto que lleva encima, así el contraste solo puede mejorar. */
function towardBackground(bg: string, amount: number): string {
  return mix(bg, readableOn(bg) === '#ffffff' ? '#000000' : '#ffffff', amount);
}

/** Variables de superficie, elevación, vidrio, degradados, foco y movimiento que dependen de los colores. */
export function themeSurfaceVars(t: Theme): Record<string, string> {
  const dark = isDarkTheme(t);
  // Sombra: negra, más densa en oscuro (donde casi no se nota); tintada con el texto en claro para que no se vea sucia.
  const tint = dark ? '#000000' : mix(t.text, '#000000', 0.5);
  const a = dark ? [0.4, 0.45, 0.5] : [0.07, 0.1, 0.14];
  const shadow1 = `0 1px 2px ${rgba(tint, a[0])}, 0 1px 3px ${rgba(tint, a[0] * 0.8)}`;
  const shadow2 = `0 2px 4px ${rgba(tint, a[1] * 0.7)}, 0 6px 14px ${rgba(tint, a[1])}`;
  const shadow3 = `0 4px 8px ${rgba(tint, a[2] * 0.6)}, 0 12px 28px ${rgba(tint, a[2])}, 0 24px 48px ${rgba(tint, a[2] * 0.5)}`;
  // Superficies: la tarjeta, una un poco elevada y otra más (hundida respecto al fondo: el fondo mismo).
  const lift = dark ? '#ffffff' : t.text;
  const surface2 = mix(t.surface, lift, dark ? 0.05 : 0.025);
  const surface3 = mix(t.surface, lift, dark ? 0.09 : 0.05);
  // Foco: el color principal si se distingue (≥ 3:1) de tarjetas y fondo; si no, el texto.
  const focus = contrastRatio(t.primary, t.surface) >= 3 && contrastRatio(t.primary, t.background) >= 3 ? t.primary : t.text;
  const btnFrom = towardBackground(t.button, 0.0);
  const btnTo = towardBackground(t.button, 0.14);
  const hdrTo = towardBackground(t.header, 0.08);
  return {
    '--surface-1': t.surface,
    '--surface-2': surface2,
    '--surface-3': surface3,
    '--shadow-1': shadow1,
    '--shadow-2': shadow2,
    '--shadow-3': shadow3,
    '--glass-header': glassHeader(t),
    '--on-glass': onGlass(t),
    '--glass-card': rgba(t.surface, GLASS_ALPHA),
    '--glass-border': rgba(mix(t.text, t.surface, 0.8), 0.7),
    '--glass-scrim': rgba(mix(t.text, '#000000', dark ? 0.9 : 0.6), dark ? 0.6 : 0.45),
    '--glass-blur': GLASS_BLUR,
    '--grad-btn': `linear-gradient(180deg, ${btnFrom}, ${btnTo})`,
    '--grad-header': `linear-gradient(180deg, ${t.header}, ${hdrTo})`,
    // Un lavado muy suave del color principal en el fondo de la página (≤ 6 %: el texto sigue ≥ 4.5:1).
    '--grad-page': `linear-gradient(180deg, ${mix(t.background, t.primary, 0.06)}, ${t.background} 240px)`,
    '--focus': focus,
    '--focus-ring': `0 0 0 2px ${t.surface}, 0 0 0 4px ${focus}`,
    '--dur-fast': MOTION.fast,
    '--dur': MOTION.base,
    '--dur-slow': MOTION.slow,
    '--ease': MOTION.ease,
  };
}

/** Radios y curvas que dependen del estilo de esquinas. */
export function styleSurfaceVars(s: Style): Record<string, string> {
  const c = normalizeStyle(s).corners;
  const r = { rectas: [0, 0, 0], suaves: [14, 18, 24], redondas: [22, 28, 36] }[c];
  return {
    '--radius-lg': `${r[0]}px`,
    '--radius-dialog': `${r[1]}px`,
    '--radius-sheet': `${r[2]}px`,
    // Altura de las curvas que separan secciones: sin curvas en el estilo «rectas».
    '--curve-height': c === 'rectas' ? '0px' : c === 'suaves' ? '22px' : '32px',
  };
}

/** Todo junto, para quien aplique ambos. */
export function surfaceToCssVars(t: Theme, s: Style): Record<string, string> {
  return { ...themeSurfaceVars(t), ...styleSurfaceVars(s) };
}
