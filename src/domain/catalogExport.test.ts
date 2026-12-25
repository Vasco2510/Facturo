import { describe, expect, it } from 'vitest';
import { CATALOG_HEADER, catalogFileName, catalogToCsv } from './catalogExport';
import { parseProductCsv } from './csvImport';
import type { Product } from './types';

const p = (id: string, extra: Partial<Product>): Product => ({ id, barcode: 'c' + id, name: 'P' + id, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });

describe('exportar catálogo', () => {
  const products = [
    p('1', { name: 'Zanahoria', category: 'Verduras', priceCents: 250, costCents: 200, stock: 3.5, unit: 'kg', plu: '12' }),
    p('2', { name: 'Arroz', category: 'Abarrotes', priceCents: 480, costCents: 390, stock: 20, minStock: 5, supplierId: 's1', altBarcodes: ['111', '222'] }),
    p('3', { name: 'Vela', priceCents: 50, active: false }),
    p('4', { name: '=Combo', category: 'Abarrotes', priceCents: 900, combo: [{ productId: '2', quantity: 2 }] }),
  ];
  const csv = catalogToCsv(products, [{ id: 's1', name: 'Mayorista; Lima' }]);
  const lines = csv.replace(/^﻿/, '').trimEnd().split('\r\n');

  it('pone el encabezado de la importación primero', () => {
    expect(lines[0]).toBe(CATALOG_HEADER.join(';'));
    expect(lines[0].startsWith('codigo;nombre;precio;stock;categoria;costo;minimo;')).toBe(true);
  });

  it('ordena por categoría y nombre, sin categoría al final, y escapa celdas', () => {
    expect(lines.slice(1)).toEqual([
      "c4;'=Combo;9.00;0;Abarrotes;7.80;0;und;si;;;;si;13.3;;;;gravado;no;;;;;NIU;",
      'c2;Arroz;4.80;20;Abarrotes;3.90;5;und;si;"Mayorista; Lima";111 222;;no;18.8;;;;gravado;no;;;;;NIU;',
      'c1;Zanahoria;2.50;3.5;Verduras;2.00;0;kg;si;;;12;no;20;;;;gravado;no;;;;;KGM;',
      'c3;Vela;0.50;0;;;0;und;no;;;;no;;;;;gravado;no;;;;;NIU;',
    ]);
  });

  it('se puede volver a importar en una tienda vacía', () => {
    const r = parseProductCsv(catalogToCsv([products[1], products[2]], []));
    if ('error' in r) throw new Error(r.error);
    expect(r.rows.map((x) => [x.barcode, x.priceCents, x.stock, x.errors.length])).toEqual([
      ['c2', 480, 20, 0],
      ['c3', 50, 0, 0],
    ]);
  });

  it('nombra el archivo con la fecha', () => expect(catalogFileName('2026-12-16')).toBe('catalogo_2026-12-16.csv'));
});
