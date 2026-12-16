import { describe, expect, it } from 'vitest';
import { DEFAULT_TYPOGRAPHY, fontStack, normalizeTypography, typographyToCssVars } from './typography';

describe('tipografía', () => {
  it('rellena valores por defecto y rechaza opciones desconocidas', () => {
    expect(normalizeTypography(undefined)).toEqual(DEFAULT_TYPOGRAPHY);
    expect(normalizeTypography({ font: 'comic', size: 'huge' })).toEqual(DEFAULT_TYPOGRAPHY);
    expect(normalizeTypography({ font: 'serif', size: 'large' })).toEqual({ font: 'serif', size: 'large' });
  });
  it('mapea opción → CSS', () => {
    expect(typographyToCssVars({ font: 'mono', size: 'small' })).toEqual({ '--font': fontStack('mono'), '--font-size': '14px' });
    expect(typographyToCssVars(DEFAULT_TYPOGRAPHY)['--font-size']).toBe('16px');
    expect(fontStack('serif')).toMatch(/serif$/);
  });
});
