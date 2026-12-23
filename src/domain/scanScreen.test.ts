import { describe, expect, it } from 'vitest';
import { addScanLog, SCAN_LOG_MAX, scanLogSummary, stripHeightPx } from './scanScreen';

describe('franja de cámara', () => {
  it('nunca pasa del 20 % del alto visible', () => {
    for (const h of [568, 640, 740, 844, 915, 1080]) {
      expect(stripHeightPx(h)).toBeLessThanOrEqual(h * 0.2);
      expect(stripHeightPx(h)).toBeGreaterThan(h * 0.2 - 1);
    }
    expect(stripHeightPx(844)).toBe(168);
    expect(stripHeightPx(0)).toBe(0);
    expect(stripHeightPx(Number.NaN)).toBe(0);
  });
});

describe('lista de lecturas', () => {
  it('la más nueva arriba, con clave única aunque se repita el código', () => {
    let log = addScanLog([], { code: 'a', status: 'registrado', name: 'Arroz', priceCents: 480, quantity: 1, at: 1 });
    log = addScanLog(log, { code: 'a', status: 'registrado', name: 'Arroz', priceCents: 480, quantity: 1, at: 1 });
    log = addScanLog(log, { code: 'x', status: 'no-registrado', at: 2 });
    expect(log.map((i) => i.code)).toEqual(['x', 'a', 'a']);
    expect(new Set(log.map((i) => i.key)).size).toBe(3);
    expect(scanLogSummary(log)).toBe('3 leídos · 1 sin registrar');
  });

  it('se queda con las últimas lecturas', () => {
    let log = addScanLog([], { code: '0', status: 'consulta', at: 0 });
    for (let i = 1; i < SCAN_LOG_MAX + 10; i++) log = addScanLog(log, { code: String(i), status: 'consulta', at: i });
    expect(log).toHaveLength(SCAN_LOG_MAX);
    expect(log[0].code).toBe(String(SCAN_LOG_MAX + 9));
    expect(scanLogSummary([])).toBe('Apunta la franja a un código');
    expect(scanLogSummary(log.slice(0, 1))).toBe('1 leído');
  });
});
