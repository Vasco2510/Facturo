import { describe, expect, it } from 'vitest';
import { FACTURO_BRAND, facturoMarkSvg } from './brand';
import { contrastRatio } from './theme';

const nodeFs = 'node:fs';

describe('identidad de Facturo (bloque 206)', () => {
  it('los colores de la marca se leen: texto ≥ 4.5:1 y la «F» se distingue del comprobante', () => {
    expect(contrastRatio(FACTURO_BRAND.blanco, FACTURO_BRAND.vino)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(FACTURO_BRAND.marino, FACTURO_BRAND.blanco)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(FACTURO_BRAND.plomo, FACTURO_BRAND.blanco)).toBeGreaterThanOrEqual(4.5);
    // El comprobante blanco resalta sobre el vino (≥ 3:1, objeto gráfico).
    expect(contrastRatio(FACTURO_BRAND.blanco, FACTURO_BRAND.vino)).toBeGreaterThanOrEqual(3);
  });

  it('public/icon.svg es el isotipo de la marca', async () => {
    const fs: { readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const svg = facturoMarkSvg();
    expect(svg).toContain(FACTURO_BRAND.vino);
    expect(fs.readFileSync(new URL('../../public/icon.svg', import.meta.url), 'utf8').trim()).toBe(svg);
  });
});
