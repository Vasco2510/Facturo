import { describe, expect, it } from 'vitest';
import { SHADCN_TEXT_PAIRS, SHADCN_TOKENS, shadcnColors, shadcnCssVars } from './shadcnBridge';
import { contrastRatio, MIN_CONTRAST, THEME_PRESETS, themeToCssVars, DEFAULT_THEME } from './theme';
import { themeSurfaceVars } from './surface';
import { cn } from '../lib/utils';

// Igual que seedSql.test.ts: no hay @types/node, se carga fs a mano.
const fs = (await import('node:fs' as string)) as { readFileSync(p: string, enc: string): string };

describe('puente de tokens shadcn (bloque 200)', () => {
  for (const preset of THEME_PRESETS) {
    for (const [modo, theme] of [
      ['claro', preset.light],
      ['oscuro', preset.dark],
    ] as const) {
      it(`${preset.label} (${modo}): cada texto se lee ≥ 4.5:1 y el foco ≥ 3:1`, () => {
        const c = shadcnColors(theme);
        for (const [bg, fg] of SHADCN_TEXT_PAIRS) {
          expect(contrastRatio(c[bg], c[fg]), `${bg} / ${fg}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
        expect(contrastRatio(c.ring, c.card)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(c.ring, c.background)).toBeGreaterThanOrEqual(3);
      });
    }
  }

  it('sale de las variables de siempre: el tema del dueño manda', () => {
    const c = shadcnColors(DEFAULT_THEME);
    const base = themeToCssVars(DEFAULT_THEME);
    const surf = themeSurfaceVars(DEFAULT_THEME);
    expect(c.background).toBe(base['--bg']);
    expect(c.card).toBe(base['--card']);
    expect(c.foreground).toBe(base['--text']);
    expect(c.primary).toBe(base['--btn']);
    expect(c['primary-foreground']).toBe(base['--on-btn']);
    expect(c['muted-foreground']).toBe(base['--muted']);
    expect(c.border).toBe(base['--border']);
    expect(c.destructive).toBe(base['--err']);
    expect(c.accent).toBe(surf['--surface-2']);
    expect(c.muted).toBe(surf['--surface-3']);
    expect(c.ring).toBe(surf['--focus']);
  });

  it('solo publica --sh-*: no pisa ninguna variable de styles.css', () => {
    const vars = shadcnCssVars(DEFAULT_THEME);
    expect(Object.keys(vars)).toHaveLength(SHADCN_TOKENS.length);
    const own = { ...themeToCssVars(DEFAULT_THEME), ...themeSurfaceVars(DEFAULT_THEME) };
    for (const k of Object.keys(vars)) {
      expect(k.startsWith('--sh-')).toBe(true);
      expect(own[k]).toBeUndefined();
    }
  });

  it('tailwind.css conecta cada token, sin preflight', () => {
    const css = fs.readFileSync('src/tailwind.css', 'utf8');
    for (const t of SHADCN_TOKENS) expect(css).toContain(`--color-${t}: var(--sh-${t});`);
    expect(css).toContain('@theme inline');
    expect(css).not.toMatch(/@import\s+['"]tailwindcss['"]/); // el import completo trae preflight
    expect(css).not.toMatch(/@import[^;]*preflight/);
    // No escanea todo src: los nombres de clase de siempre (`table`, `hidden`…) no deben volverse utilidades.
    expect(css).toMatch(/utilities\.css'[^;]*source\(none\)/);
    expect(css).not.toMatch(/@source\s+'\.'/);
  });

  it('cn junta clases y resuelve conflictos de Tailwind', () => {
    expect(cn('px-2 py-1', false, 'px-4')).toBe('py-1 px-4');
    expect(cn('bg-primary', ['text-primary-foreground'])).toBe('bg-primary text-primary-foreground');
  });
});
