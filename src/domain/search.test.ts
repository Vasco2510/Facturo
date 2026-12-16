import { describe, expect, it } from 'vitest';
import { foldText, searchProducts } from './search';
import type { Product } from './types';

const p = (id: string, name: string, over: Partial<Product> = {}): Product => ({ id, barcode: `200${id}`, name, priceCents: 100, stock: 1, unit: 'und', active: true, minStock: 0, ...over });
const list = [p('1', 'Azúcar rubia 1 kg'), p('2', 'Leche evaporada', { category: 'Lácteos' }), p('3', 'Pan de molde'), p('4', 'Mantequilla con sal', { category: 'Lácteos' }), p('5', 'Café molido', { active: false }), p('6', 'Piña en almíbar')];

describe('búsqueda por nombre', () => {
  it('ignora tildes y mayúsculas pero no confunde ñ con n', () => {
    expect(foldText('  AZÚCAR ')).toBe('azucar');
    expect(foldText('Piña')).toBe('piña');
    expect(searchProducts(list, 'azucar').map((x) => x.id)).toEqual(['1']);
    expect(searchProducts(list, 'PINA')).toEqual([]);
    expect(searchProducts(list, 'piña').map((x) => x.id)).toEqual(['6']);
  });
  it('todas las palabras, cualquier orden; también por categoría y código', () => {
    expect(searchProducts(list, 'sal mantequilla').map((x) => x.id)).toEqual(['4']);
    expect(searchProducts(list, 'lacteos').map((x) => x.id)).toEqual(['2', '4']);
    expect(searchProducts(list, '2003').map((x) => x.id)).toEqual(['3']);
  });
  it('prioriza los que empiezan con la búsqueda y excluye inactivos', () => {
    expect(searchProducts(list, 'mol').map((x) => x.id)).toEqual(['3']);
    expect(searchProducts(list, 'le').map((x) => x.id)[0]).toBe('2');
    expect(searchProducts(list, '')).toEqual([]);
  });
});
