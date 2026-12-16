import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';

describe('configuración del negocio', () => {
  it('completa valores por defecto y descarta basura', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    const s = normalizeSettings({ businessName: 'Bodega Rosita', ruc: 5, extra: 'x' });
    expect(s.businessName).toBe('Bodega Rosita');
    expect(s.ruc).toBe('');
    expect('extra' in s).toBe(false);
    expect(s.theme.primary).toBe('#0f766e');
    expect(s.typography).toEqual({ font: 'system', size: 'normal' });
    expect(s.logo).toBeNull();
  });
  it('los datos guardados antes del modo oscuro quedan en claro con los colores oscuros de fábrica (bloque 141)', () => {
    const viejo = normalizeSettings({ businessName: 'Bodega', theme: { primary: '#1d4ed8' } });
    expect(viejo.colorMode).toBe('claro');
    expect(viejo.theme.primary).toBe('#1d4ed8');
    expect(viejo.themeDark).toEqual(DEFAULT_SETTINGS.themeDark);
    const nuevo = normalizeSettings({ colorMode: 'auto', themeDark: { primary: '#93c5fd', text: 'x' } });
    expect(nuevo.colorMode).toBe('auto');
    expect(nuevo.themeDark).toEqual({ ...DEFAULT_SETTINGS.themeDark, primary: '#93c5fd' });
    expect(normalizeSettings({ colorMode: 'noche' }).colorMode).toBe('claro');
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
