/** Tipografía de la marca. Solo pilas de fuentes que ya vienen en los equipos: funciona sin internet. */
export type FontId = 'system' | 'serif' | 'rounded' | 'mono';
export type FontSizeId = 'small' | 'normal' | 'large';

export interface Typography {
  font: FontId;
  size: FontSizeId;
}

export const DEFAULT_TYPOGRAPHY: Typography = { font: 'system', size: 'normal' };

export const FONT_OPTIONS: { id: FontId; label: string; stack: string }[] = [
  { id: 'system', label: 'Sistema (la del equipo)', stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif" },
  { id: 'serif', label: 'Con serifa (clásica)', stack: "Georgia, Cambria, 'Times New Roman', 'Noto Serif', serif" },
  { id: 'rounded', label: 'Redondeada (amigable)', stack: "ui-rounded, 'SF Pro Rounded', 'Nunito', 'Varela Round', 'Arial Rounded MT Bold', system-ui, sans-serif" },
  { id: 'mono', label: 'Monoespaciada (técnica)', stack: "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace" },
];

export const SIZE_OPTIONS: { id: FontSizeId; label: string; px: number }[] = [
  { id: 'small', label: 'Pequeño', px: 14 },
  { id: 'normal', label: 'Normal', px: 16 },
  { id: 'large', label: 'Grande', px: 18 },
];

export function normalizeTypography(raw: unknown): Typography {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const font = FONT_OPTIONS.some((f) => f.id === r.font) ? (r.font as FontId) : DEFAULT_TYPOGRAPHY.font;
  const size = SIZE_OPTIONS.some((s) => s.id === r.size) ? (r.size as FontSizeId) : DEFAULT_TYPOGRAPHY.size;
  return { font, size };
}

export function fontStack(id: FontId): string {
  return (FONT_OPTIONS.find((f) => f.id === id) ?? FONT_OPTIONS[0]).stack;
}

export function typographyToCssVars(t: Typography): Record<string, string> {
  const px = (SIZE_OPTIONS.find((s) => s.id === t.size) ?? SIZE_OPTIONS[1]).px;
  return { '--font': fontStack(t.font), '--font-size': `${px}px` };
}
