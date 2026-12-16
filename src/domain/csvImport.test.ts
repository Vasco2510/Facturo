import { describe, expect, it } from 'vitest';
import { parseCsvRows, parseProductCsv } from './csvImport';

describe('importar productos desde CSV', () => {
  it('lee ; o , con comillas, BOM y fin de línea Windows', () => {
    expect(parseCsvRows('﻿a;b\r\n"x;y";"di ""hola"""\r\n\r\n')).toEqual([['a', 'b'], ['x;y', 'di "hola"']]);
    expect(parseCsvRows('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('arma filas válidas con columnas opcionales y en cualquier orden', () => {
    const r = parseProductCsv('Nombre;Código;Precio;Stock;Categoría;Mínimo\nPan;7750001;0,50;10;Panadería;5\n', new Set());
    if ('error' in r) throw new Error(r.error);
    expect(r.rows).toEqual([{ line: 2, barcode: '7750001', name: 'Pan', priceCents: 50, stock: 10, category: 'Panadería', minStock: 5, errors: [] }]);
  });

  it('marca errores por fila: repetido, ya existe, precio y stock inválidos', () => {
    const csv = 'codigo;nombre;precio;stock\n111;A;1.00;1\n111;B;2.00;0\n222;C;abc;-1\n333;;5;\n';
    const r = parseProductCsv(csv, new Set(['333']));
    if ('error' in r) throw new Error(r.error);
    expect(r.rows[0].errors).toEqual([]);
    expect(r.rows[1].errors).toEqual(['código repetido (fila 2)']);
    expect(r.rows[2].errors).toEqual(['precio inválido', 'stock inválido (entero desde 0)']);
    expect(r.rows[3].errors).toEqual(['falta el nombre', 'el código ya existe en Productos']);
    expect(r.rows[3].stock).toBe(0);
  });

  it('rechaza archivos sin encabezado correcto o vacíos', () => {
    expect(parseProductCsv('codigo;nombre\n1;A', new Set())).toMatchObject({ error: expect.stringContaining('Faltan columnas') });
    expect(parseProductCsv('codigo;nombre;precio;stock\n', new Set())).toMatchObject({ error: expect.stringContaining('vacío') });
  });
});
