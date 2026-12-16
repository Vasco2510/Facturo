import { describe, expect, it } from 'vitest';
import { priceList, priceListCount, priceListTitle } from './priceList';
import { NO_CATEGORY } from './reports';
import type { Product } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: '775' + id, name, priceCents: 450, stock: 0, minStock: 0, unit: 'und', active: true, ...extra }) as Product;

const products = [
  prod('1', 'Leche entera', { category: 'Lácteos' }),
  prod('2', 'arroz extra', { category: 'Abarrotes', wholesale: [{ minQty: 12, priceCents: 420 }, { minQty: 24, priceCents: 400 }] }),
  prod('3', 'Azúcar', { category: 'Abarrotes', active: false }),
  prod('4', 'Bolsa', {}),
  prod('5', 'Queso fresco', { category: ' Lácteos ', unit: 'kg', priceCents: 2890 }),
  prod('6', 'Aceite', { category: 'Abarrotes' }),
];

describe('lista de precios', () => {
  it('agrupa por categoría en orden, deja "Sin categoría" al final y ordena por nombre', () => {
    const list = priceList(products);
    expect(list.map((s) => s.category)).toEqual(['Abarrotes', 'Lácteos', NO_CATEGORY]);
    expect(list[0].items.map((i) => i.name)).toEqual(['Aceite', 'arroz extra']);
    expect(list[1].items.map((i) => i.name)).toEqual(['Leche entera', 'Queso fresco']);
    expect(priceListCount(list)).toBe(5);
  });

  it('trae código, precio, unidad y por mayor', () => {
    const arroz = priceList(products)[0].items[1];
    expect(arroz).toMatchObject({ code: '7752', unit: 'c/u' });
    expect(arroz.price).toMatch(/^S\/\s4\.50$/);
    expect(arroz.wholesale).toMatch(/^x12: S\/\s4\.20 · x24: S\/\s4\.00$/);
    const queso = priceList(products)[1].items[1];
    expect(queso.unit).toBe('el kg');
    expect(queso.wholesale).toBe('');
  });

  it('filtra por categoría e incluye inactivos solo si se pide', () => {
    expect(priceList(products, { category: 'Abarrotes' }).map((s) => s.items.length)).toEqual([2]);
    expect(priceList(products, { category: 'Abarrotes', includeInactive: true })[0].items.map((i) => i.name)).toEqual(['Aceite', 'arroz extra', 'Azúcar']);
    expect(priceList(products, { category: NO_CATEGORY })[0].items.map((i) => i.name)).toEqual(['Bolsa']);
    expect(priceList(products, { category: 'Bebidas' })).toEqual([]);
  });

  it('arma el título con la categoría y la fecha', () => {
    expect(priceListTitle('', '2026-12-16')).toBe('Lista de precios · 16/12/2026');
    expect(priceListTitle('Lácteos', '2026-12-16')).toBe('Lista de precios · Lácteos · 16/12/2026');
  });
});
