import { describe, expect, it } from 'vitest';
import { canDecrease, lineTitle, removeQuestion, repeatedScan, shortName } from './cartRules';
import { HAPTICS, haptic } from './haptics';
import type { CartLine } from './types';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  productId: 'p1',
  barcode: '7750670011457',
  name: 'Gaseosa Inca Kola Botella 500 ml',
  unitPriceCents: 300,
  quantity: 1,
  stock: 10,
  ...over,
});

describe('un código, una vez por venta', () => {
  it('un producto por unidad que ya está en la lista no se vuelve a sumar', () => {
    expect(repeatedScan([], { id: 'p1' }, '7750670011457')).toBeNull();
    expect(repeatedScan([line()], { id: 'p1' }, '7750670011457')).toBe('Gaseosa Inca Kola Botella… ya está en la lista. Para llevar otro, toca +1.');
    expect(repeatedScan([line()], { id: 'p2' }, '7751111111111')).toBeNull();
  });

  it('a granel: otra pesada sí; la misma etiqueta de balanza dos veces, no', () => {
    const kg = line({ productId: 'q', name: 'Queso fresco', unit: 'kg', quantity: 0.25 });
    expect(repeatedScan([kg], { id: 'q', unit: 'kg' }, '2100010002505', new Set())).toBeNull();
    expect(repeatedScan([kg], { id: 'q', unit: 'kg' }, '2100010002505', new Set(['2100010002505']))).toBe('Esa etiqueta de Queso fresco ya se leyó.');
  });
});

describe('botones de la línea', () => {
  it('−1 solo con 2 o más unidades; nunca en kg', () => {
    expect(canDecrease(line({ quantity: 1 }))).toBe(false);
    expect(canDecrease(line({ quantity: 2 }))).toBe(true);
    expect(canDecrease(line({ quantity: 3, unit: 'kg' }))).toBe(false);
  });

  it('nombre abreviado en una palabra, código solo sin nombre', () => {
    expect(shortName('Leche')).toBe('Leche');
    expect(shortName('Chocograjeas LA IBÉRICA Almendra caja 100 g', 24)).toBe('Chocograjeas LA IBÉRICA…');
    expect(shortName('Supercalifragilisticoespialidoso', 10)).toBe('Supercali…');
    expect(lineTitle(line())).toBe('Gaseosa Inca Kola Botella 500 ml');
    expect(lineTitle(line({ name: '  ' }))).toBe('Código 7750670011457');
  });

  it('la pregunta de la papelera dice cuántas unidades se van', () => {
    expect(removeQuestion(line())).toBe('¿Quitar Gaseosa Inca Kola Botella… de la venta?');
    expect(removeQuestion(line({ name: 'Leche', quantity: 3 }))).toBe('¿Quitar Leche (3 unidades) de la venta?');
  });
});

describe('vibración', () => {
  it('cada caso tiene su patrón; sin vibración no falla', () => {
    const got: unknown[] = [];
    haptic('aviso', { vibrate: (p) => (got.push(p), true) });
    expect(got).toEqual([[...HAPTICS.aviso]]);
    expect(() => haptic('error', undefined)).not.toThrow();
    expect(() => haptic('toque', { vibrate: () => { throw new Error('no'); } })).not.toThrow();
    expect(HAPTICS.leido).toBeGreaterThan(HAPTICS.toque as number);
  });
});
