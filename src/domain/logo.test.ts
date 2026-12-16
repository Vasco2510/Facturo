import { describe, expect, it } from 'vitest';
import { fitWithin, logoFileProblem, normalizeLogo } from './logo';

describe('logo', () => {
  it('valida tipo y tamaño del archivo', () => {
    expect(logoFileProblem({ type: 'image/png', size: 2000 })).toBeNull();
    expect(logoFileProblem({ type: 'image/svg+xml', size: 2000 })).toBeNull();
    expect(logoFileProblem({ type: 'image/gif', size: 2000 })).toMatch(/Formato/);
    expect(logoFileProblem({ type: 'image/jpeg', size: 2 * 1024 * 1024 })).toMatch(/1 MB/);
    expect(logoFileProblem({ type: 'image/png', size: 0 })).toMatch(/vacío/);
  });
  it('reduce manteniendo la proporción y no agranda', () => {
    expect(fitWithin(1024, 512)).toEqual({ width: 256, height: 128 });
    expect(fitWithin(100, 300)).toEqual({ width: 85, height: 256 });
    expect(fitWithin(64, 32)).toEqual({ width: 64, height: 32 });
    expect(fitWithin(0, 0)).toEqual({ width: 256, height: 256 });
  });
  it('solo acepta PNG en base64 como logo guardado', () => {
    expect(normalizeLogo('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(normalizeLogo('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(normalizeLogo('javascript:alert(1)')).toBeNull();
    expect(normalizeLogo(null)).toBeNull();
    expect(normalizeLogo('data:image/png;base64,' + 'A'.repeat(500_000))).toBeNull();
  });
});
