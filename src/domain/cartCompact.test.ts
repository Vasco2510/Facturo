import { describe, expect, it } from 'vitest';
import { CART_COMPACT_FROM, CART_LIST_OPTIONS, cartIsCompact, cartShortName } from './cartCompact';

describe('lista de la venta compacta (bloque 265)', () => {
  it('nombre corto = 2 primeras palabras + tamaño', () => {
    expect(cartShortName('Gaseosa Inca Kola sabor original 3 L')).toBe('Gaseosa Inca 3 L');
    expect(cartShortName('Ron Cartavio Black 750ml')).toBe('Ron Cartavio 750 ml');
    expect(cartShortName('Cerveza Pilsen Callao lata 355 ml x6')).toBe('Cerveza Pilsen 355 ml');
    expect(cartShortName('Aceite Primor Premium 1,5lt')).toBe('Aceite Primor 1.5 L');
    expect(cartShortName('Galletas Soda Field 6x34g')).toBe('Galletas Soda 6 x 34 g');
    expect(cartShortName('Arroz Costeño Extra 5 Kg')).toBe('Arroz Costeño 5 kg');
  });

  it('las palabras de enlace acompañan pero no cuentan', () => {
    expect(cartShortName('Leche de vaca Gloria 400 g')).toBe('Leche de vaca 400 g');
    expect(cartShortName('Pan con pasas del día')).toBe('Pan con pasas');
    expect(cartShortName('Agua sin gas San Luis 625 ml')).toBe('Agua sin gas 625 ml');
  });

  it('nombres cortos, sin tamaño o vacíos', () => {
    expect(cartShortName('Huevos')).toBe('Huevos');
    expect(cartShortName('  Pan   francés ')).toBe('Pan francés');
    expect(cartShortName('Queso fresco por kilo')).toBe('Queso fresco');
    expect(cartShortName('', '7750182001234')).toBe('Código 7750182001234');
    expect(cartShortName('500 ml')).toBe('500 ml');
  });

  it('automática: normal hasta 3 productos, compacta desde 4; o fija', () => {
    expect(CART_COMPACT_FROM).toBe(4);
    expect([0, 1, 2, 3].map((n) => cartIsCompact(n))).toEqual([false, false, false, false]);
    expect(cartIsCompact(4)).toBe(true);
    expect(cartIsCompact(25, 'auto')).toBe(true);
    expect(cartIsCompact(25, 'normal')).toBe(false);
    expect(cartIsCompact(1, 'compacta')).toBe(true);
    expect(CART_LIST_OPTIONS.map((o) => o.id)).toEqual(['auto', 'normal', 'compacta']);
  });
});
