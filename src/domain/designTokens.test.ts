import { describe, expect, it } from 'vitest';
import {
  ELEVATION,
  MIN_BORDER_CONTRAST,
  MIN_TEXT_CONTRAST,
  MIN_TEXT_PX,
  RADII,
  SPACE_PX,
  STATE_HELP,
  STATE_NAMES,
  TYPE_SCALE,
  TYPE_STEPS,
  ensureContrast,
  stateColors,
  stateCssVars,
  typeSizeCss,
  typeSizePx,
} from './designTokens';
import { SIZE_OPTIONS } from './typography';
import { THEME_PRESETS, contrastRatio, deriveTheme, type Theme } from './theme';

const all: { name: string; t: Theme }[] = THEME_PRESETS.flatMap((p) => [
  { name: `${p.label} (claro)`, t: p.light },
  { name: `${p.label} (oscuro)`, t: p.dark },
]);

describe('tokens de estado (bloque 205)', () => {
  it.each(all)('$name: cada estado tiene texto ≥ 4.5:1 sobre su fondo y borde ≥ 3:1 contra tarjeta y página', ({ t }) => {
    const s = stateColors(t);
    expect(Object.keys(s).sort()).toEqual([...STATE_NAMES].sort());
    for (const name of STATE_NAMES) {
      const c = s[name];
      expect(contrastRatio(c.text, c.bg), `${name} texto`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      expect(contrastRatio(c.border, t.surface), `${name} borde/tarjeta`).toBeGreaterThanOrEqual(MIN_BORDER_CONTRAST);
      expect(contrastRatio(c.border, t.background), `${name} borde/página`).toBeGreaterThanOrEqual(MIN_BORDER_CONTRAST);
    }
    // Error, éxito y aviso también se leen como texto suelto en la tarjeta (mensajes bajo un campo).
    for (const name of ['error', 'exito', 'aviso'] as const) {
      expect(contrastRatio(s[name].text, t.surface), `${name} en la tarjeta`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });

  it.each(all)('$name: los estados se distinguen entre sí (activo ≠ hover ≠ deshabilitado)', ({ t }) => {
    const s = stateColors(t);
    expect(new Set([s.activo.bg, s.hover.bg, s.deshabilitado.bg]).size).toBe(3);
    expect(s.error.text).not.toBe(s.exito.text);
  });

  it('un tema del dueño con colores que no se leen se corrige solo lo necesario', () => {
    // Error amarillo claro sobre blanco: ~1.1:1. Se oscurece hacia el texto hasta ≥ 4.5:1.
    const t = deriveTheme({ primary: '#f5e663', accent: '#c6f6d5', background: '#ffffff', surface: '#ffffff', text: '#111827' });
    const bad: Theme = { ...t, error: '#fde68a', warning: '#fef3c7' };
    const s = stateColors(bad);
    for (const name of STATE_NAMES) expect(contrastRatio(s[name].text, s[name].bg), name).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrastRatio(s.foco.border, bad.surface)).toBeGreaterThanOrEqual(MIN_BORDER_CONTRAST);
    // Un color que ya alcanza no se toca: la marca del dueño se respeta.
    expect(ensureContrast('#7f1d1d', ['#ffffff'], 4.5, '#000000')).toBe('#7f1d1d');
  });

  it('variables --st-<estado>-bg|text|border para Tailwind y applyTheme', () => {
    const v = stateCssVars(THEME_PRESETS[0].light);
    expect(Object.keys(v)).toHaveLength(STATE_NAMES.length * 3);
    for (const n of STATE_NAMES) for (const p of ['bg', 'text', 'border']) expect(v[`--st-${n}-${p}`], `${n}-${p}`).toMatch(/^#[0-9a-f]{6}$/i);
    for (const n of STATE_NAMES) expect(STATE_HELP[n].length).toBeGreaterThan(10);
  });
});

describe('escala de letra, espacio, radios y elevación (bloque 205)', () => {
  it('con 16 px da la escala de siempre de Tailwind; con otros tamaños crece junto y nunca baja de 12 px', () => {
    expect(TYPE_STEPS.map((s) => typeSizePx(s, 16))).toEqual([12, 14, 16, 18, 20, 24, 30]);
    for (const { px } of SIZE_OPTIONS) {
      const sizes = TYPE_STEPS.map((s) => typeSizePx(s, px));
      for (const v of sizes) expect(v).toBeGreaterThanOrEqual(MIN_TEXT_PX);
      for (let i = 1; i < sizes.length; i++) expect(sizes[i], `${px}px paso ${TYPE_STEPS[i]}`).toBeGreaterThan(sizes[i - 1]);
    }
    for (const s of TYPE_STEPS) expect(TYPE_SCALE[s].leading).toBeGreaterThanOrEqual(1.2);
  });

  it('tailwind.css escribe la misma escala (fórmula y altura de línea) y conecta los colores de estado', async () => {
    const fs = (await import('node:fs' as string)) as { readFileSync(p: string, e: string): string };
    const css = fs.readFileSync('src/tailwind.css', 'utf8');
    for (const s of TYPE_STEPS) {
      expect(css, s).toContain(`--text-${s}: ${typeSizeCss(s)};`);
      expect(css, `${s} leading`).toContain(`--text-${s}--line-height: ${TYPE_SCALE[s].leading};`);
    }
    for (const n of STATE_NAMES) for (const p of ['bg', 'text', 'border']) expect(css, `${n}-${p}`).toContain(`--color-st-${n}-${p}: var(--st-${n}-${p});`);
  });

  it('applyTheme pone los estados', async () => {
    const fs = (await import('node:fs' as string)) as { readFileSync(p: string, e: string): string };
    expect(fs.readFileSync('src/settings/applyTheme.ts', 'utf8')).toContain('stateCssVars(theme)');
  });

  it('espacios en múltiplos de 4; radios y elevación con nombre', () => {
    for (const px of SPACE_PX) expect(px % 4).toBe(0);
    expect([...SPACE_PX]).toEqual([...SPACE_PX].sort((a, b) => a - b));
    expect(RADII.card).toBe('var(--radius-card)');
    expect(ELEVATION).toHaveLength(4);
    expect(ELEVATION[0]).toBe('none');
  });
});
