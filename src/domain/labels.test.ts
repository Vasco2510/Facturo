import { describe, expect, it } from 'vitest';
import { changedSince, shelfLabel } from './labels';
import { formatPEN } from './money';
import type { PriceChange, Product } from './types';

const prod = (id: string, barcode: string, extra: Partial<Product> = {}): Product => ({
  id, barcode, name: 'P' + id, priceCents: 450, stock: 1, unit: 'und', active: true, minStock: 0, ...extra,
});
const change = (productId: string, createdAt: string, o = 400, n = 450): PriceChange => ({ id: productId + createdAt, productId, oldPriceCents: o, newPriceCents: n, user: 'a', createdAt });
const day = (iso: string) => iso.slice(0, 10);

describe('etiquetas de góndola', () => {
  it('arma la etiqueta con precio, unidad y EAN-13 cuando se puede', () => {
    expect(shelfLabel(prod('1', '7750182002363'))).toMatchObject({ price: formatPEN(450), unit: 'c/u', ean13: '7750182002363' });
    expect(shelfLabel(prod('2', '012345678905', { unit: 'kg' }))).toMatchObject({ unit: 'el kg', ean13: '0012345678905' });
    expect(shelfLabel(prod('3', 'PAN-01')).ean13).toBeNull();
  });

  it('elige los productos activos con precio cambiado desde la fecha', () => {
    const products = [prod('1', 'a'), prod('2', 'b'), prod('3', 'c', { active: false }), prod('4', 'd')];
    const changes = [change('1', '2026-12-10T10:00:00Z'), change('2', '2026-12-15T10:00:00Z'), change('3', '2026-12-16T10:00:00Z'), change('4', '2026-12-16T10:00:00Z', 450, 450)];
    expect(changedSince(products, changes, '2026-12-14', day).map((p) => p.id)).toEqual(['2']);
    expect(changedSince(products, changes, '2026-12-01', day).map((p) => p.id)).toEqual(['1', '2']);
  });
});
