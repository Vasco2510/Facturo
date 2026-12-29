import { describe, expect, it } from 'vitest';
import type { ImportRow } from './csvImport';
import { importPlanProblem, importSummaryText, planImport, type ImportAccess } from './importPlan';
import { formatPEN } from './money';
import type { Product } from './types';

const p = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: 'c' + id, name: 'P' + id, priceCents: 100, stock: 10, unit: 'und', active: true, minStock: 0, ...extra });
const row = (line: number, barcode: string, extra: Partial<ImportRow> = {}): ImportRow => ({ line, barcode, errors: [], ...extra });
const ALL: ImportAccess = { prices: true, stock: true, receive: true };

describe('importar: cálculo de diferencias', () => {
  const products = [
    p('1', { name: 'Arroz', priceCents: 480, stock: 20, category: 'Abarrotes', costCents: 390, minStock: 5, altBarcodes: ['alt1'] }),
    p('2', { name: 'Queso', unit: 'kg', stock: 1.5 }),
    p('3', { name: 'Pack', stock: 0, combo: [{ productId: '1', quantity: 2 }] }),
    p('4', { name: 'Vela', active: false }),
    p('5', { name: 'Mayor', priceCents: 300, wholesale: [{ minQty: 6, priceCents: 250 }] }),
  ];

  it('nuevo, cambia (qué campo, antes → después) e igual', () => {
    const plan = planImport([
      row(2, 'nuevo1', { name: 'Fideo', priceCents: 250, stock: 4, category: 'Abarrotes' }),
      row(3, 'c1', { name: 'Arroz', priceCents: 500, stock: 18, category: 'Granos', costCents: 390, minStock: 6 }),
      row(4, 'c2', { name: 'Queso', stock: 1.5 }),
    ], products, 'conteo', ALL);
    expect(plan.lines.map((l) => l.status)).toEqual(['nuevo', 'cambia', 'igual']);
    expect(plan.lines[0].create).toEqual({ barcode: 'nuevo1', name: 'Fideo', priceCents: 250, stock: 4, category: 'Abarrotes' });
    expect(plan.lines[1].changes).toEqual([
      { field: 'price', before: formatPEN(480), after: formatPEN(500) },
      { field: 'category', before: 'Abarrotes', after: 'Granos' },
      { field: 'min', before: '5', after: '6' },
      { field: 'stock', before: '20', after: '18' },
    ]);
    expect(plan.lines[1].update).toEqual({ productId: '1', priceCents: 500, category: 'Granos', minStock: 6, movement: { type: 'adjustment', quantity: -2 } });
    expect(plan.counts).toEqual({ nuevo: 1, cambia: 1, igual: 1, error: 0 });
    expect(plan.canApply).toBe(true);
    expect(importPlanProblem(plan)).toBeNull();
    expect(importSummaryText(plan, 'conteo')).toBe('Importó productos: 1 nuevo, 1 actualizado, 1 igual · stock: es lo que hay (ajuste)');
  });

  it('el stock de uno que existe: «es lo que hay» ajusta la diferencia y «llegó» suma como ingreso', () => {
    const rows = [row(2, 'c1', { stock: 25 }), row(3, 'c2', { stock: 0.25 })];
    const conteo = planImport(rows, products, 'conteo', ALL);
    expect(conteo.lines.map((l) => l.update?.movement)).toEqual([{ type: 'adjustment', quantity: 5 }, { type: 'adjustment', quantity: -1.25 }]);
    const llegada = planImport(rows, products, 'llegada', ALL);
    expect(llegada.lines.map((l) => l.update?.movement)).toEqual([{ type: 'purchase', quantity: 25 }, { type: 'purchase', quantity: 0.25 }]);
    expect(llegada.lines[0].changes).toEqual([{ field: 'stock', before: '20', after: '45' }]);
    // Llegó 0: nada que hacer.
    expect(planImport([row(2, 'c1', { stock: 0 })], products, 'llegada', ALL).lines[0].status).toBe('igual');
  });

  it('una celda vacía no cambia nada y el código extra encuentra al producto', () => {
    const plan = planImport([row(2, 'alt1', { priceCents: 480 })], products, 'conteo', ALL);
    expect(plan.lines[0]).toMatchObject({ status: 'igual', name: 'Arroz', changes: [] });
    expect(plan.canApply).toBe(false);
    expect(importPlanProblem(plan)).toContain('todo está igual');
  });

  it('errores: falta nombre o precio al crear, permisos, combo, desactivado, decimales en und, precio por mayor y el mismo producto dos veces', () => {
    const plan = planImport([
      row(2, 'n1', { priceCents: 100 }),
      row(3, 'n2', { name: 'Sin precio', stock: 1.5 }),
      row(4, 'c1', { priceCents: 999 }),
      row(5, 'c3', { stock: 4 }),
      row(6, 'c4', { name: 'Vela 2' }),
      row(7, 'c2', { stock: 3 }),
      row(8, 'c5', { priceCents: 200 }),
      row(9, 'alt1', { name: 'Arroz' }),
      row(10, 'x', { errors: ['precio inválido'] }),
    ], products, 'conteo', { prices: false, stock: true, receive: true });
    expect(plan.lines.map((l) => [l.line, l.status, l.errors])).toEqual([
      [2, 'error', ['falta el nombre (producto nuevo)']],
      [3, 'error', ['falta el precio (producto nuevo)', 'stock inicial entero (el producto nuevo se vende por unidad)']],
      [4, 'error', ['no tienes permiso para cambiar precios']],
      [5, 'error', ['un combo no tiene stock propio: ajusta sus partes']],
      [6, 'error', ['«Vela» está desactivado: actívalo en Productos antes de importarlo']],
      [7, 'cambia', []],
      [8, 'error', ['no tienes permiso para cambiar precios', expect.stringContaining('dejaría de ser menor')]],
      [9, 'error', ['es el mismo producto de la fila 4']],
      [10, 'error', ['precio inválido', 'falta el nombre (producto nuevo)', 'falta el precio (producto nuevo)']],
    ]);
    expect(plan.canApply).toBe(false);
    expect(importPlanProblem(plan)).toContain('8 filas con error');
    const und = planImport([row(2, 'c1', { stock: 2.5 })], products, 'conteo', ALL);
    expect(und.lines[0].errors).toEqual(['stock entero (se vende por unidad)']);
  });

  it('sin permiso de stock no ajusta; sin permiso de ingresos no suma lo que llegó', () => {
    const rows = [row(2, 'c1', { stock: 30 })];
    expect(planImport(rows, products, 'conteo', { ...ALL, stock: false }).lines[0].errors).toEqual(['no tienes permiso para ajustar stock']);
    expect(planImport(rows, products, 'llegada', { ...ALL, receive: false }).lines[0].errors).toEqual(['no tienes permiso para registrar ingresos']);
    // El mismo stock que hay no es un cambio: no pide permiso.
    expect(planImport([row(2, 'c1', { stock: 20 })], products, 'conteo', { prices: false, stock: false, receive: false }).lines[0].status).toBe('igual');
  });
});
