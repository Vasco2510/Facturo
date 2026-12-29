import { describe, expect, it } from 'vitest';
import { cardAlerts, canQuickEdit, filterShowcase, planQuickEdit, quickEditDraft, quickEditFields, type QuickEditAccess } from './showcase';
import type { Product } from './types';

const base: Product = { id: 'p1', barcode: '7750000000011', name: 'Leche Gloria', category: 'Lácteos', priceCents: 450, stock: 10, minStock: 3, unit: 'und', active: true };
const prod = (over: Partial<Product>): Product => ({ ...base, ...over });
const all: QuickEditAccess = { edit: true, prices: true, stock: true };

describe('filterShowcase', () => {
  const list = [
    prod({}),
    prod({ id: 'p2', name: 'Arroz Costeño', category: 'Abarrotes', barcode: '7750000000028', altBarcodes: ['123ABC'], stock: 2 }),
    prod({ id: 'p3', name: 'Azúcar', category: 'Abarrotes', stock: 0 }),
    prod({ id: 'p4', name: 'Fideos', active: false }),
    prod({ id: 'p5', name: 'Combo desayuno', stock: 0, combo: [{ productId: 'p1', quantity: 1 }] }),
  ];
  const ids = (status: Parameters<typeof filterShowcase>[1]['status'], extra: Partial<Parameters<typeof filterShowcase>[1]> = {}, low = new Set<string>()) =>
    filterShowcase(list, { query: '', category: '', status, ...extra }, low).map((p) => p.id);

  it('filtra por estado', () => {
    expect(ids('activos')).toEqual(['p1', 'p2', 'p3', 'p5']);
    expect(ids('inactivos')).toEqual(['p4']);
    expect(ids('todos')).toHaveLength(5);
    expect(ids('reponer')).toEqual(['p2', 'p3']);
    expect(ids('sin_stock')).toEqual(['p3']); // el combo no cuenta: no tiene stock propio
    expect(ids('margen_bajo', {}, new Set(['p1', 'p4']))).toEqual(['p1']); // un inactivo no aparece
  });

  it('filtra por categoría y búsqueda (nombre o cualquier código, sin mayúsculas)', () => {
    expect(ids('activos', { category: 'Abarrotes' })).toEqual(['p2', 'p3']);
    expect(ids('activos', { query: 'ARROZ' })).toEqual(['p2']);
    expect(ids('activos', { query: '123abc' })).toEqual(['p2']);
    expect(ids('todos', { query: 'fid', category: 'Lácteos' })).toEqual(['p4']);
    expect(ids('activos', { query: 'zzz' })).toEqual([]);
  });
});

describe('cardAlerts', () => {
  it('muestra los avisos, el más grave primero', () => {
    expect(cardAlerts(prod({}))).toEqual([]);
    expect(cardAlerts(prod({ stock: -2 })).map((a) => a.kind)).toEqual(['negativo']);
    expect(cardAlerts(prod({ stock: 0 })).map((a) => a.text)).toEqual(['Agotado']);
    expect(cardAlerts(prod({ stock: 3 }), 'a pérdida').map((a) => a.text)).toEqual(['Reponer', 'A pérdida']);
    expect(cardAlerts(prod({ active: false, stock: 0 }), 'margen bajo').map((a) => a.kind)).toEqual(['inactivo']);
    expect(cardAlerts(prod({ stock: 0, combo: [{ productId: 'x', quantity: 1 }] }))).toEqual([]);
  });
});

describe('edición rápida: permisos', () => {
  it('cada campo según su permiso; un combo no tiene stock', () => {
    expect(quickEditFields(base, all)).toEqual({ name: true, price: true, stock: true });
    expect(quickEditFields(base, { edit: true, prices: false, stock: false })).toEqual({ name: true, price: false, stock: false });
    expect(quickEditFields(base, { edit: false, prices: true, stock: true })).toEqual({ name: false, price: false, stock: true });
    expect(quickEditFields(prod({ combo: [{ productId: 'x', quantity: 1 }] }), all).stock).toBe(false);
    expect(canQuickEdit(base, { edit: false, prices: false, stock: false })).toBe(false);
    expect(canQuickEdit(prod({ combo: [{ productId: 'x', quantity: 1 }] }), { edit: false, prices: false, stock: true })).toBe(false);
  });

  it('cambiar lo que no se puede es un error, no se ignora', () => {
    const d = quickEditDraft(base);
    expect(planQuickEdit(base, { ...d, price: '5.00' }, { edit: true, prices: false, stock: true })).toEqual({ error: 'No tienes permiso para cambiar precios' });
    expect(planQuickEdit(base, { ...d, stock: '8', reason: 'conteo' }, { edit: true, prices: true, stock: false })).toEqual({ error: 'No tienes permiso para ajustar stock' });
    expect(planQuickEdit(base, { ...d, name: 'Otra' }, { edit: false, prices: true, stock: true })).toEqual({ error: 'No tienes permiso para editar productos' });
    // Sin «cambiar precios» igual puede ajustar stock si lo tiene.
    expect(planQuickEdit(base, { ...d, stock: '8', reason: 'conteo' }, { edit: false, prices: false, stock: true })).toEqual({ adjustment: { quantity: -2, note: 'conteo' } });
  });
});

describe('edición rápida: qué cambia', () => {
  const d = quickEditDraft(base);
  it('el borrador parte de lo que hay', () => {
    expect(d).toEqual({ name: 'Leche Gloria', price: '4.50', stock: '10', reason: '' });
    expect(planQuickEdit(base, d, all)).toEqual({ error: 'No hay cambios que guardar' });
    expect(planQuickEdit(base, { ...d, name: '  Leche   Gloria ', price: 'S/ 4.5' }, all)).toEqual({ error: 'No hay cambios que guardar' });
  });

  it('nombre y precio', () => {
    expect(planQuickEdit(base, { ...d, name: ' Leche  Gloria 1 L ', price: '4,80' }, all)).toEqual({ name: 'Leche Gloria 1 L', priceCents: 480 });
    expect(planQuickEdit(base, { ...d, name: '  ' }, all)).toEqual({ error: 'El nombre no puede quedar vacío' });
    expect(planQuickEdit(base, { ...d, price: '-1' }, all)).toEqual({ error: 'Precio inválido' });
    expect(planQuickEdit(base, { ...d, price: '' }, all)).toEqual({ error: 'Precio inválido' });
  });

  it('el stock es lo contado: se vuelve una diferencia con motivo', () => {
    expect(planQuickEdit(base, { ...d, stock: '14', reason: ' llegó sin guía ' }, all)).toEqual({ adjustment: { quantity: 4, note: 'llegó sin guía' } });
    expect(planQuickEdit(base, { ...d, stock: '7' }, all)).toEqual({ error: 'Indica el motivo del ajuste' });
    expect(planQuickEdit(base, { ...d, stock: '2.5', reason: 'x' }, all)).toHaveProperty('error');
    expect(planQuickEdit(base, { ...d, stock: 'abc', reason: 'x' }, all)).toEqual({ error: 'Stock inválido' });
    expect(planQuickEdit(base, { ...d, stock: '' }, all)).toEqual({ error: 'No hay cambios que guardar' });
    const kg = prod({ unit: 'kg', stock: 1.5 });
    expect(planQuickEdit(kg, { ...quickEditDraft(kg), stock: '1,25', reason: 'merma' }, all)).toEqual({ adjustment: { quantity: -0.25, note: 'merma' } });
    const combo = prod({ stock: 0, combo: [{ productId: 'x', quantity: 1 }] });
    expect(planQuickEdit(combo, { ...quickEditDraft(combo), stock: '3', reason: 'x' }, all)).toEqual({ error: 'Un combo no tiene stock propio: ajusta sus partes' });
  });
});
