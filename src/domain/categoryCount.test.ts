import { describe, expect, it } from 'vitest';
import { categoryCountNote, categoryCountPlan, categoryCountProblem, categoryProducts, countCategories } from './categoryCount';
import type { Product } from './types';

const p = (id: string, stock: number, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: id, name: id, priceCents: 100, unit: 'und', stock, active: true, minStock: 0, category: 'Bebidas', ...extra }) as Product;

const products = [
  p('Gaseosa', 10, { costCents: 300 }),
  p('Agua', 5, { category: 'bebidas ', costCents: 100 }),
  p('Jugo', 4),
  p('Queso', 2.5, { unit: 'kg', category: 'Lácteos', costCents: 2000 }),
  p('Viejo', 3, { active: false }),
  p('Combo', 0, { combo: [{ productId: 'Gaseosa', quantity: 1 }] }),
  p('Suelto', 1, { category: '' }),
];

describe('conteo por categoría', () => {
  it('lista las categorías y sus productos activos sin combos, sin distinguir mayúsculas', () => {
    expect(countCategories(products)).toEqual(['Bebidas', 'Lácteos', 'Sin categoría']);
    expect(categoryProducts(products, 'BEBIDAS').map((x) => x.id)).toEqual(['Agua', 'Gaseosa', 'Jugo']);
    expect(categoryProducts(products, 'Sin categoría').map((x) => x.id)).toEqual(['Suelto']);
  });

  it('calcula diferencias, su valor y lo que no se contó no aparece', () => {
    const plan = categoryCountPlan(products, 'Bebidas', [
      { productId: 'Gaseosa', counted: 8 },
      { productId: 'Agua', counted: 6 },
      { productId: 'Jugo', counted: 4 },
      { productId: 'Queso', counted: 1 }, // otra categoría: se ignora
    ]);
    expect(plan.rows.map((r) => [r.productId, r.diff])).toEqual([
      ['Agua', 1],
      ['Gaseosa', -2],
      ['Jugo', 0],
    ]);
    expect(plan).toMatchObject({ counted: 3, withDiff: 2, missingUnits: 2, extraUnits: 1, diffCostCents: -500, withoutCost: 0, errors: 0 });
    const kg = categoryCountPlan(products, 'Lácteos', [{ productId: 'Queso', counted: 2.125 }]);
    expect(kg.rows[0]).toMatchObject({ diff: -0.375, diffCostCents: -750 });
    expect(categoryCountNote(' Bebidas ', ' Conteo cíclico ')).toBe('Conteo de Bebidas: Conteo cíclico');
  });

  it('marca cantidades inválidas y el stock que cambió mientras se contaba', () => {
    const plan = categoryCountPlan(products, 'Bebidas', [
      { productId: 'Gaseosa', counted: 1.5 },
      { productId: 'Agua', counted: -1 },
      { productId: 'Jugo', counted: 3, systemSeen: 6 },
    ]);
    expect(plan.errors).toBe(3);
    expect(plan.rows[2].error).toMatch(/cambió mientras contabas \(era 6, ahora 4\)/);
    expect(categoryCountProblem('Bebidas', 'Conteo', plan)).toBe('Revisa las cantidades marcadas');
    const same = categoryCountPlan(products, 'Bebidas', [{ productId: 'Jugo', counted: 4, systemSeen: 4 }]);
    expect(categoryCountProblem('Bebidas', 'Conteo', same)).toMatch(/coincide/);
    expect(categoryCountProblem('Bebidas', 'ab', same)).toBe('Escribe el motivo del conteo');
    expect(categoryCountProblem('', 'Conteo', same)).toBe('Elige la categoría que contaste');
    expect(categoryCountProblem('Bebidas', 'Conteo', categoryCountPlan(products, 'Bebidas', []))).toMatch(/al menos un producto/);
  });
});
