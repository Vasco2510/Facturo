import { describe, expect, it } from 'vitest';
import { CASH_BUTTON_OPTIONS, CORNER_OPTIONS, DEFAULT_STYLE, DENSITY_OPTIONS, normalizeStyle, sameStyle, styleToCssVars } from './style';

describe('estilo de la app (bloque 142)', () => {
  it('lo de fábrica da los mismos valores que tenía styles.css', () => {
    expect(styleToCssVars(DEFAULT_STYLE)).toEqual({
      '--radius': '8px',
      '--radius-btn': '8px',
      '--radius-card': '10px',
      '--pad-y': '0.6rem',
      '--pad-x': '0.8rem',
      '--gap': '0.5rem',
      '--card-pad': '1rem',
      '--tap': '44px',
      '--cash-btn-height': '44px',
      '--cash-btn-font': '1rem',
    });
  });

  it('cada opción cambia sus variables', () => {
    expect(styleToCssVars({ ...DEFAULT_STYLE, corners: 'rectas' })['--radius-btn']).toBe('0px');
    expect(styleToCssVars({ ...DEFAULT_STYLE, corners: 'redondas' })['--radius-btn']).toBe('999px');
    expect(styleToCssVars({ ...DEFAULT_STYLE, density: 'compacta' })['--tap']).toBe('40px');
    expect(styleToCssVars({ ...DEFAULT_STYLE, density: 'amplia' })['--card-pad']).toBe('1.25rem');
    expect(styleToCssVars({ ...DEFAULT_STYLE, cashButtons: 'enorme' })['--cash-btn-height']).toBe('72px');
  });

  it('todas las opciones dan el mismo juego de variables, con alturas táctiles de al menos 40 px', () => {
    for (const opts of [CORNER_OPTIONS, DENSITY_OPTIONS, CASH_BUTTON_OPTIONS]) {
      const keys = Object.keys(opts[0].vars).sort();
      expect(new Set(opts.map((o) => o.id)).size).toBe(3);
      for (const o of opts) expect(Object.keys(o.vars).sort()).toEqual(keys);
    }
    for (const o of [...DENSITY_OPTIONS.map((d) => d.vars['--tap']), ...CASH_BUTTON_OPTIONS.map((c) => c.vars['--cash-btn-height'])]) {
      expect(parseInt(o, 10)).toBeGreaterThanOrEqual(40);
    }
    // Los botones de la Caja crecen de una opción a la siguiente.
    const heights = CASH_BUTTON_OPTIONS.map((c) => parseInt(c.vars['--cash-btn-height'], 10));
    expect([...heights].sort((a, b) => a - b)).toEqual(heights);
  });

  it('normaliza datos viejos o raros', () => {
    expect(normalizeStyle(undefined)).toEqual(DEFAULT_STYLE);
    expect(normalizeStyle({ corners: 'redondas', density: 'gigante', cashButtons: 3 })).toEqual({ ...DEFAULT_STYLE, corners: 'redondas' });
    expect(styleToCssVars({ corners: 'x', density: 'y', cashButtons: 'z' } as never)).toEqual(styleToCssVars(DEFAULT_STYLE));
    expect(sameStyle(DEFAULT_STYLE, { ...DEFAULT_STYLE })).toBe(true);
    expect(sameStyle(DEFAULT_STYLE, { ...DEFAULT_STYLE, density: 'amplia' })).toBe(false);
  });
});
