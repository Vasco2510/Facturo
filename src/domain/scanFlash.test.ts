import { describe, expect, it } from 'vitest';
import { contrastRatio } from './theme';
import { NO_FLASH, SCAN_FLASH_BLUR_PX, SCAN_FLASH_COLOR, SCAN_FLASH_MS, flashOn, flashVisible, scanFlashVars } from './scanFlash';

describe('destello verde al leer (bloque 231)', () => {
  it('dura menos de medio segundo y difumina entre 2 y 3 px', () => {
    expect(SCAN_FLASH_MS).toBeLessThan(500);
    expect(SCAN_FLASH_MS).toBeGreaterThanOrEqual(200);
    expect(SCAN_FLASH_BLUR_PX).toBeGreaterThanOrEqual(2);
    expect(SCAN_FLASH_BLUR_PX).toBeLessThanOrEqual(3);
  });

  it('el verde se distingue sobre un video oscuro (al menos 3:1)', () => {
    expect(contrastRatio(SCAN_FLASH_COLOR, '#000000')).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(SCAN_FLASH_COLOR, '#1f2937')).toBeGreaterThanOrEqual(3);
  });

  it('cada lectura lo enciende de nuevo y se apaga solo', () => {
    const a = flashOn(NO_FLASH, 1000);
    expect(flashVisible(NO_FLASH, 1000)).toBe(false);
    expect(flashVisible(a, 1000)).toBe(true);
    expect(flashVisible(a, 1000 + SCAN_FLASH_MS)).toBe(false);
    const b = flashOn(a, 1100);
    expect(b.n).toBe(2);
    expect(flashVisible(b, 1100 + SCAN_FLASH_MS - 1)).toBe(true);
  });

  it('las variables CSS llevan el color, la duración y la sombra', () => {
    const v = scanFlashVars();
    expect(v['--scan-flash']).toBe(SCAN_FLASH_COLOR);
    expect(v['--scan-flash-ms']).toBe(`${SCAN_FLASH_MS}ms`);
    expect(v['--scan-flash-shadow']).toContain(`${SCAN_FLASH_BLUR_PX}px`);
  });
});
