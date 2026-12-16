import { describe, expect, it } from 'vitest';
import { CART_KEY, loadCart, parseCart, refreshCart, saveCart, serializeCart, type KeyValueStore } from './cartStorage';
import type { CartLine, Product } from './types';

const line: CartLine = { productId: 'p1', barcode: '200', name: 'Leche', unitPriceCents: 450, quantity: 2, stock: 10 };
const product = (over: Partial<Product> = {}): Product => ({ id: 'p1', barcode: '200', name: 'Leche', priceCents: 450, stock: 10, unit: 'und', active: true, minStock: 0, ...over });

function memStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe('carrito persistente', () => {
  it('ida y vuelta', () => {
    expect(parseCart(serializeCart([line]))).toEqual([line]);
  });
  it('datos dañados → carrito vacío', () => {
    expect(parseCart(null)).toEqual([]);
    expect(parseCart('{no json')).toEqual([]);
    expect(parseCart(JSON.stringify({ v: 2, lines: [line] }))).toEqual([]);
    expect(parseCart(JSON.stringify({ v: 1, lines: [line, { productId: 'x', quantity: -1 }] }))).toEqual([line]);
  });
  it('guarda y borra la clave cuando el carrito queda vacío', () => {
    const s = memStore();
    saveCart(s, [line]);
    expect(loadCart(s)).toEqual([line]);
    saveCart(s, []);
    expect(s.data.has(CART_KEY)).toBe(false);
  });
  it('al restaurar, toma precios vigentes y quita productos inactivos', () => {
    const other: CartLine = { ...line, productId: 'p2', name: 'Pan' };
    const r = refreshCart([line, other], [product({ priceCents: 500, stock: 3 }), product({ id: 'p2', name: 'Pan', active: false })]);
    expect(r.lines).toEqual([{ ...line, unitPriceCents: 500, stock: 3 }]);
    expect(r.notes).toEqual(['Leche cambió de precio', 'Pan se quitó (ya no está a la venta)']);
  });
});
