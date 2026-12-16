import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, contrastRatio, mix, normalizeHex, normalizeTheme, readableOn, themeToCssVars, themeWarnings } from './theme';

describe('colores de la marca', () => {
  it('normaliza hex', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' #0F766E ')).toBe('#0f766e');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex(12)).toBeNull();
  });
  it('rellena el tema con valores por defecto', () => {
    expect(normalizeTheme(undefined)).toEqual(DEFAULT_THEME);
    expect(normalizeTheme({ primary: '#f00', text: 'nope' })).toEqual({ ...DEFAULT_THEME, primary: '#ff0000' });
  });
  it('calcula contraste WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('elige el texto legible sobre un color', () => {
    expect(readableOn('#0f766e')).toBe('#ffffff');
    expect(readableOn('#fde047')).toBe('#0f172a');
  });
  it('avisa cuando el texto no se lee', () => {
    expect(themeWarnings(DEFAULT_THEME)).toEqual([]);
    expect(themeWarnings({ ...DEFAULT_THEME, text: '#dddddd' }).length).toBeGreaterThan(0);
  });
  it('mezcla y genera variables CSS', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    const v = themeToCssVars(DEFAULT_THEME);
    expect(v['--accent']).toBe(DEFAULT_THEME.primary);
    expect(v['--on-accent']).toBe('#ffffff');
    expect(Object.values(v).every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });
});
