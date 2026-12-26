import { describe, expect, it } from 'vitest';
import { parseCashInput, showsResults } from './cashSearch';
import { holdSale, parseHeld, renameHeld, type HeldSale } from './heldSales';
import { CURRENT_SALE, NEW_CUSTOMER_LABEL, openSales, saleChips, saleLabels, showOpenSales, type OpenSale } from './openSales';
import { foldSizes, foldText, searchProducts } from './search';
import type { CartLine, Product } from './types';

const line = (productId: string, name: string, unitPriceCents: number, quantity = 1): CartLine => ({ productId, barcode: `775${productId}`, name, unitPriceCents, quantity, stock: 50 });
const sale = (id: string, lines: CartLine[], openedAt: string, note = ''): OpenSale => ({ id, note, lines, openedAt });

describe('bloque 259: varias ventas a la vez', () => {
  it('cada cliente se nombra por el producto que solo él lleva (a igualdad, el más caro)', () => {
    const pan = line('pan', 'Pan francés', 20, 6);
    const labels = saleLabels([
      sale('a', [pan, line('aceite', 'Aceite Primor 1 L', 1190)], '2026-12-26T10:00:00Z'),
      sale('b', [pan, line('leche', 'Leche Gloria 400 g', 420), line('huevo', 'Huevos', 60, 6)], '2026-12-26T10:01:00Z'),
      sale('c', [pan], '2026-12-26T10:02:00Z'),
      sale('d', [], '2026-12-26T10:03:00Z'),
      sale('e', [line('x', 'Gaseosa', 300)], '2026-12-26T10:04:00Z', 'señora de rojo'),
    ]);
    expect(labels.get('a')).toEqual({ label: 'Aceite Primor 1 L', byProduct: true });
    expect(labels.get('b')?.label).toBe('Leche Gloria 400 g');
    // Lleva solo lo que otro también lleva: igual se nombra por su producto.
    expect(labels.get('c')?.label).toBe('Pan francés');
    expect(labels.get('d')).toEqual({ label: NEW_CUSTOMER_LABEL, byProduct: false });
    expect(labels.get('e')).toEqual({ label: 'señora de rojo', byProduct: false });
  });

  it('dos clientes con la misma lista se numeran y los nombres largos se acortan', () => {
    const arroz = line('arroz', 'Arroz Costeño extra graneado bolsa 5 kg', 2290);
    const labels = saleLabels([sale('a', [arroz], '1'), sale('b', [arroz], '2')]);
    expect(labels.get('a')?.label).toBe('Arroz Costeño extra granead…');
    expect(labels.get('b')?.label).toBe('Arroz Costeño extra granead… (2)');
  });

  it('la barrita tiene un orden fijo de llegada: atender a otro no la reordena', () => {
    const r1 = holdSale([], [line('aceite', 'Aceite', 1190)], { cashier: 'Ana', now: new Date('2026-12-26T10:05:00Z'), id: 'h1', openedAt: '2026-12-26T10:00:00Z' });
    if ('error' in r1) throw new Error(r1.error);
    const r2 = holdSale(r1.held, [line('leche', 'Leche', 420, 2)], { cashier: 'Ana', now: new Date('2026-12-26T10:06:00Z'), id: 'h2' });
    if ('error' in r2) throw new Error(r2.error);
    expect(showOpenSales([])).toBe(false);
    expect(showOpenSales(r2.held)).toBe(true);
    const all = openSales({ lines: [line('pan', 'Pan', 20, 3)], note: '', openedAt: '2026-12-26T10:03:00Z' }, r2.held);
    expect(all.map((s) => s.id)).toEqual(['h1', CURRENT_SALE, 'h2']);
    const chips = saleChips(all);
    expect(chips.map((c) => [c.label, c.items, c.totalCents, c.active])).toEqual([
      ['Aceite', 1, 1190, false],
      ['Pan', 3, 60, true],
      ['Leche', 2, 840, false],
    ]);
    // openedAt sobrevive a la recarga; una venta antigua sin él usa `at`.
    const saved = parseHeld(JSON.stringify({ v: 1, held: r2.held }));
    expect(saved.find((h) => h.id === 'h1')?.openedAt).toBe('2026-12-26T10:00:00Z');
    expect(saved.find((h) => h.id === 'h2')?.openedAt).toBeUndefined();
    const renamed: HeldSale[] = renameHeld(saved, 'h2', '  joven de la gorra ');
    expect(saleChips(openSales({ lines: [], note: '', openedAt: '2026-12-26T10:10:00Z' }, renamed)).map((c) => c.label)).toEqual(['Aceite', 'joven de la gorra', NEW_CUSTOMER_LABEL]);
  });
});

describe('bloque 259: un solo campo para el código y la búsqueda', () => {
  it('el lector manda dígitos (o un enlace) y Enter; con letras es una búsqueda', () => {
    expect(parseCashInput('7750243000134')).toEqual({ kind: 'codigo', code: '7750243000134' });
    expect(parseCashInput('3*7750243000134')).toEqual({ kind: 'codigo', code: '7750243000134', qty: 3 });
    expect(parseCashInput('https://id.gs1.org/01/07750243000134')).toEqual({ kind: 'codigo', code: 'https://id.gs1.org/01/07750243000134' });
    expect(parseCashInput('leche 1 litro')).toEqual({ kind: 'texto', query: 'leche 1 litro' });
    expect(parseCashInput('2x arroz')).toEqual({ kind: 'texto', query: 'arroz', qty: 2 });
    expect(parseCashInput('   ')).toBeNull();
    expect(showsResults('77502')).toBe(false);
    expect(showsResults('gall')).toBe(true);
  });

  it('busca por nombre, categoría o presentación escrita de cualquier forma', () => {
    expect(foldSizes(foldText('Leche 1 Litro, Agua 625ml, Fideo 500 GR, Azúcar 1 kilo, Aceite 0,9 L'))).toBe('leche 1l, agua 625ml, fideo 500g, azucar 1kg, aceite 0.9l');
    const p = (id: string, name: string, extra: Partial<Product> = {}): Product => ({ id, barcode: `775000000${id}`, name, priceCents: 100, stock: 1, unit: 'und', active: true, minStock: 0, ...extra });
    const list = [
      p('1', 'Leche Gloria', { content: '1 L', category: 'Lácteos' }),
      p('2', 'Leche Gloria', { content: '400 g', category: 'Lácteos' }),
      p('3', 'Gaseosa Inca Kola 1Lt', { category: 'Bebidas' }),
      p('4', 'Galletas Soda', { content: '500 gr', category: 'Galletas' }),
      p('5', 'Lata de atún', { category: 'Conservas' }),
    ];
    const ids = (q: string) => searchProducts(list, q).map((x) => x.id).sort();
    expect(ids('leche 1 litro')).toEqual(['1']);
    expect(ids('leche 400gr')).toEqual(['2']);
    expect(ids('1l')).toEqual(['1', '3']);
    expect(ids('litro')).toEqual(['1', '3']);
    expect(ids('500 gramos')).toEqual(['4']);
    expect(ids('lacteos')).toEqual(['1', '2']);
    expect(ids('lata')).toEqual(['5']);
  });
});
