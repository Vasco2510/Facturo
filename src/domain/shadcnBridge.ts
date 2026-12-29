import { contrastRatio, isDarkTheme, mix, mutedText, readableOn, type Theme } from './theme';

/**
 * Puente de tokens (bloque 200): los colores que esperan los componentes de shadcn/ui salen del tema del dueño, así
 * Vitrina › Apariencia sigue mandando también en las piezas nuevas.
 *
 * Se publican con prefijo `--sh-` (no `--primary`, `--muted`…) porque varios nombres de shadcn ya significan otra cosa
 * en styles.css: `--accent` es el color principal, `--muted` el texto secundario y `--radius-lg` el radio de las
 * tarjetas grandes. `src/tailwind.css` los conecta con `@theme inline` (`--color-primary: var(--sh-primary)`…), de modo
 * que `bg-primary` o `text-muted-foreground` usan el tema sin pisar ninguna variable de siempre.
 */
export const SHADCN_TOKENS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'success',
  'success-foreground',
  'warning',
  'warning-foreground',
  'border',
  'input',
  'ring',
] as const;
export type ShadcnToken = (typeof SHADCN_TOKENS)[number];

/** Parejas fondo / texto que deben leerse (≥ 4.5:1). */
export const SHADCN_TEXT_PAIRS: readonly [ShadcnToken, ShadcnToken][] = [
  ['background', 'foreground'],
  ['card', 'card-foreground'],
  ['popover', 'popover-foreground'],
  ['primary', 'primary-foreground'],
  ['secondary', 'secondary-foreground'],
  ['muted', 'muted-foreground'],
  ['card', 'muted-foreground'],
  ['accent', 'accent-foreground'],
  ['destructive', 'destructive-foreground'],
  ['success', 'success-foreground'],
  ['warning', 'warning-foreground'],
];

/** Los colores de shadcn calculados del tema (mismas mezclas que styles.css y surface.ts). */
export function shadcnColors(t: Theme): Record<ShadcnToken, string> {
  const dark = isDarkTheme(t);
  const lift = dark ? '#ffffff' : t.text;
  const surface2 = mix(t.surface, lift, dark ? 0.05 : 0.025); // = --surface-2 (hover)
  const surface3 = mix(t.surface, lift, dark ? 0.09 : 0.05); // = --surface-3 (relleno suave)
  const focus = contrastRatio(t.primary, t.surface) >= 3 && contrastRatio(t.primary, t.background) >= 3 ? t.primary : t.text;
  const border = mix(t.text, t.surface, 0.8); // = --border
  return {
    background: t.background,
    foreground: t.text,
    card: t.surface,
    'card-foreground': t.text,
    popover: t.surface,
    'popover-foreground': t.text,
    primary: t.button,
    'primary-foreground': readableOn(t.button),
    secondary: surface3,
    'secondary-foreground': t.text,
    muted: surface3,
    'muted-foreground': mutedText(t),
    accent: surface2,
    'accent-foreground': t.text,
    destructive: t.error,
    'destructive-foreground': readableOn(t.error),
    success: t.accent,
    'success-foreground': readableOn(t.accent),
    warning: t.warning,
    'warning-foreground': readableOn(t.warning),
    border,
    input: border,
    ring: focus,
  };
}

/** Variables CSS `--sh-*` que pone `applyTheme`. */
export function shadcnCssVars(t: Theme): Record<string, string> {
  const c = shadcnColors(t);
  return Object.fromEntries(SHADCN_TOKENS.map((k) => [`--sh-${k}`, c[k]]));
}
