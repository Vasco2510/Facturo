import { describe, expect, it } from 'vitest';
import { parseCsvRows, parseProductCsv, parseProductTable } from './csvImport';

describe('importar productos desde CSV', () => {
  it('lee ; o , con comillas, BOM y fin de línea Windows', () => {
    expect(parseCsvRows('﻿a;b\r\n"x;y";"di ""hola"""\r\n\r\n')).toEqual([['a', 'b'], ['x;y', 'di "hola"']]);
    expect(parseCsvRows('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('arma filas válidas con columnas opcionales y en cualquier orden', () => {
    const r = parseProductCsv('Nombre;Código;Precio;Stock;Categoría;Mínimo\nPan;7750001;0,50;10;Panadería;5\n');
    if ('error' in r) throw new Error(r.error);
    expect(r.rows).toEqual([{ line: 2, barcode: '7750001', name: 'Pan', priceCents: 50, stock: 10, category: 'Panadería', minStock: 5, errors: [] }]);
  });

  it('marca errores de formato por fila; la celda vacía queda sin valor (no cambia)', () => {
    const csv = 'codigo;nombre;precio;stock\n111;A;1.00;1\n111;B;2.00;0\n222;C;abc;-1\n333;;;\n444;D;1;2,5\n';
    const r = parseProductCsv(csv);
    if ('error' in r) throw new Error(r.error);
    expect(r.rows[0].errors).toEqual([]);
    expect(r.rows[1].errors).toEqual(['código repetido (fila 2)']);
    expect(r.rows[2].errors).toEqual(['precio inválido', 'stock inválido (número desde 0)']);
    expect(r.rows[3]).toEqual({ line: 5, barcode: '333', errors: [] });
    expect(r.rows[4].stock).toBe(2.5);
  });

  it('pide la columna codigo y al menos otra; rechaza archivos vacíos', () => {
    expect(parseProductCsv('nombre;precio\nA;1')).toMatchObject({ error: expect.stringContaining('codigo') });
    expect(parseProductCsv('codigo;color\n1;rojo')).toMatchObject({ error: expect.stringContaining('Además del código') });
    expect(parseProductCsv('codigo;nombre;precio;stock\n')).toMatchObject({ error: expect.stringContaining('vacío') });
    const r = parseProductCsv('codigo;precio\n111;2.50');
    expect(r).toEqual({ rows: [{ line: 2, barcode: '111', priceCents: 250, errors: [] }] });
  });

  it('lee una tabla ya armada (la usará el lector de Excel) igual que el CSV', () => {
    const csv = parseProductCsv('codigo;nombre;precio\n111;Azúcar;3.20\n');
    const table = parseProductTable([['Código', 'Nombre', 'Precio'], ['111', 'Azúcar', '3.20'], ['', '', '']]);
    expect(table).toEqual(csv);
  });
});
