import { describe, expect, it } from 'vitest';
import { cleanYape, cleanYapePhone, DEFAULT_YAPE, formatYapePhone, normalizeYape, yapePanel, yapeProblem, yapeReady } from './yapeQr';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';

describe('cobro con Yape (bloque 266)', () => {
  it('los datos de antes quedan sin Yape', () => {
    expect(normalizeYape(undefined)).toEqual(DEFAULT_YAPE);
    expect(normalizeYape({ qrText: 5, phone: '987654321' })).toEqual({ qrText: '', phone: '987654321', holder: '' });
    expect(normalizeSettings({}).yape).toEqual(DEFAULT_YAPE);
    expect(yapeReady(DEFAULT_YAPE)).toBe(false);
  });

  it('el número se limpia y se muestra en grupos de 3', () => {
    expect(cleanYapePhone('+51 987-654-321')).toBe('987654321');
    expect(cleanYapePhone('987 654 321')).toBe('987654321');
    expect(formatYapePhone('987654321')).toBe('987 654 321');
    expect(cleanYape({ qrText: ' 0002010102 ', phone: '987 654 321', holder: '  Víctor   E. P. ' })).toEqual({ qrText: '0002010102', phone: '987654321', holder: 'Víctor E. P.' });
  });

  it('reglas: celular de 9 dígitos que empieza en 9, QR sin caracteres de control y con tope', () => {
    expect(yapeProblem({ qrText: '0002010102113944', phone: '987654321', holder: 'Víctor E. P.' })).toBeNull();
    expect(yapeProblem(DEFAULT_YAPE)).toBeNull();
    expect(yapeProblem({ ...DEFAULT_YAPE, phone: '887654321' })).toMatch(/9 dígitos/);
    expect(yapeProblem({ ...DEFAULT_YAPE, phone: '98765432' })).toMatch(/9 dígitos/);
    expect(yapeProblem({ ...DEFAULT_YAPE, qrText: 'a\nb' })).toMatch(/caracteres/);
    expect(yapeProblem({ ...DEFAULT_YAPE, qrText: 'x'.repeat(1201) })).toMatch(/largo/);
    expect(yapeProblem({ ...DEFAULT_YAPE, holder: 'x'.repeat(61) })).toMatch(/60/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, yape: { ...DEFAULT_YAPE, phone: '12' } })).toMatch(/Yape/);
  });

  it('el panel del cobro con QR o solo con número', () => {
    const conQr = yapePanel({ qrText: 'abc', phone: '987654321', holder: 'Víctor E. P.' }, 'S/ 12.50');
    expect(conQr.title).toBe('Yapea S/ 12.50');
    expect(conQr.phone).toBe('987 654 321');
    expect(conQr.steps[0]).toMatch(/Escanear QR/);
    const soloNumero = yapePanel({ qrText: '', phone: '987654321', holder: '' }, 'S/ 3.00');
    expect(soloNumero.steps[0]).toBe('Yapea S/ 3.00 al número de arriba.');
    expect(yapeReady({ qrText: '', phone: '987654321', holder: '' })).toBe(true);
  });
});
