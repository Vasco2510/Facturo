import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';
import { deriveTheme } from './theme';

describe('configuración del negocio', () => {
  it('completa valores por defecto y descarta basura', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    const s = normalizeSettings({ businessName: 'Bodega Rosita', ruc: 5, extra: 'x' });
    expect(s.businessName).toBe('Bodega Rosita');
    expect(s.ruc).toBe('');
    expect('extra' in s).toBe(false);
    expect(s.theme.primary).toBe('#6d1a36'); // vino de fábrica desde el bloque 224
    expect(s.typography).toEqual({ font: 'system', size: 'normal', headingFont: 'system', headingWeight: 'bold', totalSize: 'normal' });
    // Bloque 143: lo guardado antes (solo letra y tamaño) pone la misma letra en los títulos.
    expect(normalizeSettings({ typography: { font: 'rounded', size: 'large' } }).typography).toEqual({ font: 'rounded', size: 'large', headingFont: 'rounded', headingWeight: 'bold', totalSize: 'normal' });
    expect(s.logo).toBeNull();
  });
  it('los datos guardados antes del modo oscuro quedan en claro con los colores oscuros de fábrica (bloque 141)', () => {
    const viejo = normalizeSettings({ businessName: 'Bodega', theme: { primary: '#1d4ed8' } });
    expect(viejo.colorMode).toBe('claro');
    expect(viejo.theme.primary).toBe('#1d4ed8');
    expect(viejo.themeDark).toEqual(DEFAULT_SETTINGS.themeDark);
    const nuevo = normalizeSettings({ colorMode: 'auto', themeDark: { primary: '#93c5fd', text: 'x' } });
    expect(nuevo.colorMode).toBe('auto');
    // Los botones siguen al color principal si no tenían color propio (bloque 142).
    expect(nuevo.themeDark).toEqual(deriveTheme({ ...DEFAULT_SETTINGS.themeDark, primary: '#93c5fd' }));
    expect(normalizeSettings({ colorMode: 'noche' }).colorMode).toBe('claro');
  });
  it('los datos de antes del bloque 142 ganan colores derivados y el estilo de fábrica', () => {
    const viejo = normalizeSettings({ theme: { primary: '#1d4ed8', accent: '#047857', background: '#f8fafc', surface: '#ffffff', text: '#0f172a' }, themeDark: { primary: '#60a5fa', accent: '#4ade80', background: '#0b1220', surface: '#172033', text: '#e5e7eb' } });
    expect(viejo.style).toEqual({ corners: 'suaves', density: 'normal', cashButtons: 'normal', cartList: 'auto' });
    expect(viejo.theme).toMatchObject({ header: '#ffffff', button: '#1d4ed8', warning: '#b45309', error: '#b91c1c' });
    expect(viejo.themeDark).toMatchObject({ header: '#172033', button: '#60a5fa', warning: '#fbbf24', error: '#fca5a5' });
    const nuevo = normalizeSettings({ style: { corners: 'rectas', density: 'x', cashButtons: 'grande' }, theme: { header: '#123456', error: 'rojo' } });
    expect(nuevo.style).toEqual({ corners: 'rectas', density: 'normal', cashButtons: 'grande', cartList: 'auto' });
    expect(nuevo.theme.header).toBe('#123456');
    expect(nuevo.theme.error).toBe(DEFAULT_SETTINGS.theme.error); // error inválido: el de fábrica
  });
  it('valida nombre, RUC y teléfono', () => {
    expect(settingsProblem(DEFAULT_SETTINGS)).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, businessName: '  ' })).toMatch(/obligatorio/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, ruc: '20100070971' })).toMatch(/RUC/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, ruc: '20100070970' })).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, phone: 'abc' })).toMatch(/Teléfono/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, phone: '+51 987 654 321' })).toBeNull();
  });
});
