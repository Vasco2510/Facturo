import { describe, expect, it } from 'vitest';
import { REGISTER_WAYS, registerWaysFor } from './registerWays';

describe('registerWaysFor', () => {
  it('el formulario siempre está (es esta misma pantalla); el resto según las pantallas permitidas', () => {
    expect(registerWaysFor([]).map((w) => w.id)).toEqual(['formulario']);
    expect(registerWaysFor(['registrar', 'importar']).map((w) => w.id)).toEqual(['voz', 'formulario', 'importar']);
    expect(registerWaysFor(['registrar', 'plantilla', 'importar', 'comprobantes', 'vender'])).toHaveLength(REGISTER_WAYS.length);
  });

  it('cada vía dice cuándo conviene, cómo se hace y tiene adónde ir', () => {
    for (const w of REGISTER_WAYS) {
      expect(w.when.length).toBeGreaterThan(20);
      expect(w.how.length).toBeGreaterThan(20);
      expect(w.here || w.section).toBeTruthy();
      expect(w.action).toMatch(/^Ir /);
    }
    expect(new Set(REGISTER_WAYS.map((w) => w.id)).size).toBe(REGISTER_WAYS.length);
  });
});
