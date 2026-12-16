import { describe, expect, it } from 'vitest';
import { MAX_QUICK_KEYS, moveQuickKey, normalizeQuickKeys, quickButtons, quickKeysProblem } from './quickKeys';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem, trimSettings } from './settings';
import { settingsChangeText } from './activity';
import type { Product } from './types';

const p = (id: string, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: `b-${id}`, name: `Producto ${id}`, priceCents: 100, unit: 'und', stock: 0, active: true, minStock: 0, ...extra }) as Product;

describe('teclas rápidas', () => {
  it('normaliza lo guardado: sin repetidos, texto corto y como máximo 24', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ productId: `p${i}` }));
    expect(normalizeQuickKeys(many)).toHaveLength(MAX_QUICK_KEYS);
    expect(normalizeQuickKeys([{ productId: 'a', label: '  Pan francés con mantequilla ' }, { productId: 'a' }, { productId: '' }, 'x', null])).toEqual([
      { productId: 'a', label: 'Pan francés co' },
    ]);
    expect(normalizeQuickKeys('nada')).toEqual([]);
    expect(normalizeSettings({}).quickKeys).toEqual([]);
  });

  it('valida, ordena y arma los botones solo con productos activos', () => {
    expect(quickKeysProblem([{ productId: 'a' }, { productId: 'a' }])).toMatch(/dos veces/);
    expect(quickKeysProblem([{ productId: 'a', label: 'x'.repeat(15) }])).toMatch(/hasta 14/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, quickKeys: [{ productId: '' }] })).toMatch(/Elige el producto/);
    expect(trimSettings({ ...DEFAULT_SETTINGS, quickKeys: [{ productId: 'a', label: ' Pan ' }, { productId: 'b', label: '  ' }] }).quickKeys).toEqual([
      { productId: 'a', label: 'Pan' },
      { productId: 'b' },
    ]);
    const keys = [{ productId: 'a', label: 'Pan' }, { productId: 'gone' }, { productId: 'b' }, { productId: 'c' }];
    const buttons = quickButtons(keys, [p('a', { unit: 'kg', priceCents: 1200 }), p('b'), p('c', { active: false })]);
    expect(buttons).toEqual([
      { productId: 'a', barcode: 'b-a', text: 'Pan', priceCents: 1200, unit: 'kg' },
      { productId: 'b', barcode: 'b-b', text: 'Producto b', priceCents: 100, unit: 'und' },
    ]);
    expect(moveQuickKey(keys, 0, 1).map((k) => k.productId)).toEqual(['gone', 'a', 'b', 'c']);
    expect(moveQuickKey(keys, 0, -1)).toBe(keys);
    expect(settingsChangeText(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, quickKeys: [{ productId: 'a' }] })).toBe('Cambió: teclas rápidas');
  });
});
