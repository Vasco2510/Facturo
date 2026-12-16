import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  FONT_OPTIONS,
  HEADING_WEIGHT_OPTIONS,
  TOTAL_SIZE_OPTIONS,
  fontStack,
  googleFontsHref,
  normalizeTypography,
  sameTypography,
  typographyToCssVars,
  type FontOption,
} from './typography';

describe('tipografía', () => {
  it('rellena valores por defecto y rechaza opciones desconocidas', () => {
    expect(normalizeTypography(undefined)).toEqual(DEFAULT_TYPOGRAPHY);
    expect(normalizeTypography({ font: 'comic', size: 'huge', headingFont: 'x', headingWeight: 900, totalSize: 'gigante' })).toEqual(DEFAULT_TYPOGRAPHY);
    const full = { font: 'serif', size: 'large', headingFont: 'mono', headingWeight: 'black', totalSize: 'enorme' };
    expect(normalizeTypography(full)).toEqual(full);
  });

  it('migra datos de antes del bloque 143: los títulos usan la letra del texto y se ven igual', () => {
    expect(normalizeTypography({ font: 'serif', size: 'large' })).toEqual({ font: 'serif', size: 'large', headingFont: 'serif', headingWeight: 'bold', totalSize: 'normal' });
  });

  it('de fábrica se ve como antes: títulos en negrita (700) y total de 1.4rem', () => {
    const v = typographyToCssVars(DEFAULT_TYPOGRAPHY);
    expect(v['--font-size']).toBe('16px');
    expect(v['--heading-weight']).toBe('700');
    expect(v['--total-size']).toBe('1.4rem');
    expect(v['--font-heading']).toBe(v['--font']);
  });

  it('mapea opción → CSS', () => {
    expect(typographyToCssVars({ font: 'mono', size: 'small', headingFont: 'serif', headingWeight: 'semibold', totalSize: 'grande' })).toEqual({
      '--font': fontStack('mono'),
      '--font-size': '14px',
      '--font-heading': fontStack('serif'),
      '--heading-weight': '600',
      '--total-size': '1.8rem',
    });
    expect(fontStack('serif')).toMatch(/serif$/);
    for (const w of HEADING_WEIGHT_OPTIONS) expect(typographyToCssVars({ ...DEFAULT_TYPOGRAPHY, headingWeight: w.id })['--heading-weight']).toBe(String(w.weight));
    for (const t of TOTAL_SIZE_OPTIONS) expect(typographyToCssVars({ ...DEFAULT_TYPOGRAPHY, totalSize: t.id })['--total-size']).toBe(`${t.rem}rem`);
    // El total crece con cada opción.
    expect(TOTAL_SIZE_OPTIONS.map((t) => t.rem)).toEqual([...TOTAL_SIZE_OPTIONS.map((t) => t.rem)].sort((a, b) => a - b));
  });

  it('compara cada parte', () => {
    expect(sameTypography(DEFAULT_TYPOGRAPHY, { ...DEFAULT_TYPOGRAPHY })).toBe(true);
    for (const patch of [{ font: 'serif' }, { size: 'large' }, { headingFont: 'mono' }, { headingWeight: 'black' }, { totalSize: 'enorme' }] as const) {
      expect(sameTypography(DEFAULT_TYPOGRAPHY, { ...DEFAULT_TYPOGRAPHY, ...patch })).toBe(false);
    }
  });

  it('hoy todo es sin internet: no hay enlace de Google Fonts', () => {
    expect(FONT_OPTIONS.every((f) => f.source === 'local')).toBe(true);
    expect(googleFontsHref({ ...DEFAULT_TYPOGRAPHY, font: 'rounded', headingFont: 'serif' })).toBeNull();
  });

  it('lugar listo para Google Fonts: arma el enlace con las familias y grosores elegidos', () => {
    const options: FontOption[] = [
      ...FONT_OPTIONS.filter((f) => f.id !== 'rounded' && f.id !== 'serif'),
      { id: 'rounded', label: 'Nunito', source: 'google', family: 'Nunito', stack: "'Nunito', system-ui, sans-serif" },
      { id: 'serif', label: 'Playfair', source: 'google', family: 'Playfair Display', stack: "'Playfair Display', Georgia, serif" },
    ];
    const t = { ...DEFAULT_TYPOGRAPHY, font: 'rounded' as const, headingFont: 'serif' as const, headingWeight: 'black' as const };
    expect(googleFontsHref(t, options)).toBe('https://fonts.googleapis.com/css2?family=Nunito:wght@400;700&family=Playfair+Display:wght@800&display=swap');
    expect(googleFontsHref({ ...t, headingFont: 'rounded' }, options)).toBe('https://fonts.googleapis.com/css2?family=Nunito:wght@400;700;800&display=swap');
    expect(googleFontsHref({ ...t, font: 'system', headingFont: 'system' }, options)).toBeNull();
    expect(typographyToCssVars(t, options)['--font']).toContain('Nunito');
  });
});
