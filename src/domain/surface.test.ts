import { describe, expect, it } from 'vitest';
import { CORNER_OPTIONS, DEFAULT_STYLE } from './style';
import { GLASS_ALPHA, MOTION, glassWorstCases, rgba, styleSurfaceVars, surfaceToCssVars, themeSurfaceVars } from './surface';
import { DEFAULT_DARK_THEME, DEFAULT_THEME, THEME_PRESETS, contrastRatio, isDarkTheme, mix, readableOn, type Theme } from './theme';

const all: { name: string; t: Theme }[] = THEME_PRESETS.flatMap((p) => [
  { name: `${p.id} claro`, t: p.light },
  { name: `${p.id} oscuro`, t: p.dark },
]);
const hexes = (s: string) => s.match(/#[0-9a-f]{6}/g) ?? [];

describe('base visual (bloque 179)', () => {
  it('rgba convierte hex y limita la opacidad', () => {
    expect(rgba('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(rgba('#000', 2)).toBe('rgba(0, 0, 0, 1)'); // hex de 3 dígitos no se acepta aquí: negro
  });

  it('cada tema listo (claro y oscuro) produce todos los tokens', () => {
    const keys = ['--surface-1', '--surface-2', '--surface-3', '--shadow-1', '--shadow-2', '--shadow-3', '--glass-header', '--on-glass', '--glass-card', '--glass-blur', '--grad-btn', '--grad-header', '--grad-page', '--focus', '--focus-ring', '--dur-fast', '--dur', '--dur-slow', '--ease'];
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      for (const k of keys) expect(v[k], `${name} ${k}`).toBeTruthy();
      expect(v['--surface-1']).toBe(t.surface);
    }
  });

  it('las sombras son suaves, en capas y más densas con el nivel', () => {
    const alpha = (s: string) => Math.max(...[...s.matchAll(/, ([0-9.]+)\)/g)].map((m) => Number(m[1])));
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      expect(v['--shadow-1'].split('), ').length, name).toBe(2);
      expect(v['--shadow-3'].split('), ').length, name).toBe(3);
      expect(alpha(v['--shadow-1']), name).toBeLessThan(alpha(v['--shadow-2']));
      expect(alpha(v['--shadow-2']), name).toBeLessThan(alpha(v['--shadow-3']));
      expect(alpha(v['--shadow-3']), name).toBeLessThanOrEqual(0.5);
    }
  });

  it('las superficies elevadas se separan de la tarjeta y el texto se lee encima', () => {
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      expect(v['--surface-2'], name).not.toBe(t.surface);
      expect(v['--surface-3'], name).not.toBe(v['--surface-2']);
      expect(contrastRatio(t.text, v['--surface-3']), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('el texto sobre el vidrio de la cabecera se lee ≥ 4.5:1 en el peor caso', () => {
    for (const { name, t } of all) {
      const on = themeSurfaceVars(t)['--on-glass'];
      for (const w of glassWorstCases(t)) expect(contrastRatio(on, w), name).toBeGreaterThanOrEqual(4.5);
    }
    expect(GLASS_ALPHA).toBeGreaterThanOrEqual(0.85);
  });

  it('el texto sobre el vidrio de los diálogos se lee ≥ 4.5:1 en el peor caso', () => {
    for (const { name, t } of all) {
      for (const behind of [t.background, t.text]) {
        expect(contrastRatio(t.text, mix(t.surface, behind, 1 - GLASS_ALPHA)), name).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('los degradados no le quitan contraste al texto de botón ni de página', () => {
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      for (const h of hexes(v['--grad-btn'])) expect(contrastRatio(readableOn(t.button), h), `${name} botón ${h}`).toBeGreaterThanOrEqual(4.5);
      for (const h of hexes(v['--grad-page'])) expect(contrastRatio(t.text, h), `${name} página ${h}`).toBeGreaterThanOrEqual(4.5);
      expect(v['--grad-header']).toContain(t.header);
    }
  });

  it('el foco se distingue ≥ 3:1 de las tarjetas y del fondo', () => {
    for (const { name, t } of all) {
      const f = themeSurfaceVars(t)['--focus'];
      expect(contrastRatio(f, t.surface), name).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(f, t.background), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('claro y oscuro dan sombras distintas', () => {
    expect(themeSurfaceVars(DEFAULT_THEME)['--shadow-2']).not.toBe(themeSurfaceVars(DEFAULT_DARK_THEME)['--shadow-2']);
    expect(isDarkTheme(DEFAULT_DARK_THEME)).toBe(true);
  });

  it('las duraciones son cortas (150–250 ms)', () => {
    for (const d of [MOTION.fast, MOTION.base, MOTION.slow]) {
      expect(parseInt(d, 10)).toBeGreaterThanOrEqual(150);
      expect(parseInt(d, 10)).toBeLessThanOrEqual(250);
    }
  });

  it('los radios y las curvas siguen el estilo de esquinas', () => {
    const r = styleSurfaceVars({ ...DEFAULT_STYLE, corners: 'rectas' });
    expect(r['--radius-lg']).toBe('0px');
    expect(r['--curve-height']).toBe('0px');
    expect(styleSurfaceVars({ ...DEFAULT_STYLE, corners: 'redondas' })['--radius-dialog']).toBe('28px');
    for (const c of CORNER_OPTIONS) expect(Object.keys(styleSurfaceVars({ ...DEFAULT_STYLE, corners: c.id })).length).toBe(4);
    expect(styleSurfaceVars({ corners: 'x' } as never)).toEqual(styleSurfaceVars(DEFAULT_STYLE));
  });

  it('surfaceToCssVars junta tema y estilo', () => {
    const v = surfaceToCssVars(DEFAULT_THEME, DEFAULT_STYLE);
    expect(v['--shadow-1']).toBeTruthy();
    expect(v['--radius-dialog']).toBeTruthy();
  });
});
