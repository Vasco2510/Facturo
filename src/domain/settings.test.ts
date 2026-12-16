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
  it('valida nombre, RUC y teléfono', () => {
    expect(settingsProblem(DEFAULT_SETTINGS)).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, businessName: '  ' })).toMatch(/obligatorio/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, ruc: '20100070971' })).toMatch(/RUC/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, ruc: '20100070970' })).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, phone: 'abc' })).toMatch(/Teléfono/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, phone: '+51 987 654 321' })).toBeNull();
  });
});
