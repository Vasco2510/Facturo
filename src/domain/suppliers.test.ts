import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore, migrateState } from '../data/localRepository';
import { cleanSupplier, orderText, ordersToCsv, suggestedOrders, suggestedSuppliers, type Supplier } from './suppliers';
import type { Product, StockMovement } from './types';

const prod = (id: string, name: string, stock: number, minStock: number, extra: Partial<Product> = {}): Product => ({ id, barcode: 'c' + id, name, priceCents: 100, stock, unit: 'und', active: true, minStock, ...extra });
const buy = (id: string, productId: string, at: string, supplier?: string): StockMovement => ({
  id, productId, type: 'purchase', quantity: 5, stockAfter: 5, user: 'Admin', createdAt: at,
  receipt: { id: 'r' + id, ...(supplier ? { supplier } : {}) },
});

describe('proveedores', () => {
  const sups: Supplier[] = [{ id: 's1', name: 'Alicorp' }, { id: 's2', name: 'Gloria', phone: '999 111 222' }];

  it('valida nombre único, teléfono y nota', () => {
    expect(cleanSupplier({ name: '  ' }, sups)).toEqual({ error: 'Escribe el nombre del proveedor' });
    expect(cleanSupplier({ name: ' alicorp ' }, sups)).toEqual({ error: 'Ya existe el proveedor "Alicorp"' });
    expect(cleanSupplier({ id: 's1', name: 'ALICORP' }, sups)).toEqual({ supplier: { name: 'ALICORP' } });
    expect(cleanSupplier({ name: 'Dist. Sur', phone: 'abc' }, sups)).toMatchObject({ error: expect.stringContaining('teléfono') });
    expect(cleanSupplier({ name: 'Dist.   Sur', phone: '+51 999 888 777', note: ' martes ' }, sups)).toEqual({ supplier: { name: 'Dist. Sur', phone: '+51 999 888 777', note: 'martes' } });
  });

  it('sugiere los nombres de las recepciones que faltan en la lista', () => {
    const ms = [buy('1', 'a', '2026-12-01T10:00:00Z', 'Dist. Sur'), buy('2', 'b', '2026-12-02T10:00:00Z', 'dist. sur'), buy('3', 'a', '2026-12-03T10:00:00Z', 'gloria'), buy('4', 'a', '2026-12-03T11:00:00Z')];
    expect(suggestedSuppliers(sups, ms)).toEqual([{ name: 'Dist. Sur', receipts: 2 }]);
  });

  it('arma el pedido por proveedor: habitual primero, si no el de la última recepción', () => {
    const products = [
      prod('a', 'Arroz', 2, 10, { supplierId: 's1' }), // habitual Alicorp aunque la última recepción fue de Gloria
      prod('b', 'Leche', 1, 6), // última recepción de Gloria
      prod('c', 'Pan', 0, 4), // sin proveedor
      prod('d', 'Sal', 9, 4), // no falta
      prod('e', 'Fideos', 3, 5, { supplierId: 'borrado' }), // proveedor que ya no existe: va por la recepción (ninguna) → sin proveedor
    ];
    const ms = [buy('1', 'a', '2026-12-05T10:00:00Z', 'Gloria'), buy('2', 'b', '2026-12-01T10:00:00Z', 'Alicorp'), buy('3', 'b', '2026-12-04T10:00:00Z', 'gloria')];
    const orders = suggestedOrders(products, sups, ms);
    expect(orders.map((o) => [o.supplier?.name ?? null, o.lines.map((l) => [l.name, l.quantity])])).toEqual([
      ['Alicorp', [['Arroz', 18]]],
      ['Gloria', [['Leche', 11]]],
      [null, [['Pan', 8], ['Fideos', 7]]],
    ]);
    expect(orderText(orders[1], 'Bodega Rosa')).toBe('Pedido de Bodega Rosa para Gloria:\n- 11 × Leche (código cb)');
    expect(orderText(orders[2], '')).toBe('Pedido de la tienda:\n- 8 × Pan (código cc)\n- 7 × Fideos (código ce)');
    const csv = ordersToCsv(orders).replace(/^﻿/, '').trim().split('\r\n');
    expect(csv).toHaveLength(5);
    expect(csv[1]).toBe('Alicorp;ca;Arroz;und;2;10;18');
  });

  it('el repositorio guarda proveedores, el habitual del producto y lo anota en la bitácora', async () => {
    let n = 0;
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}` });
    const s = await r.saveSupplier({ name: 'Alicorp', phone: '999111222' }, 'Admin');
    await expect(r.saveSupplier({ name: 'alicorp' }, 'Admin')).rejects.toThrow('Ya existe');
    const [p] = await r.listProducts();
    const withSup = await r.saveProduct({ ...p, supplierId: s.id }, 'Admin');
    expect(withSup.supplierId).toBe(s.id);
    await expect(r.saveProduct({ ...p, supplierId: 'nope' }, 'Admin')).rejects.toThrow('ya no existe');
    // Sin el campo, se conserva; con el campo vacío, se quita.
    const { supplierId: _drop, ...noField } = withSup;
    expect((await r.saveProduct({ ...noField, name: p.name + ' x' }, 'Admin')).supplierId).toBe(s.id);
    expect((await r.saveProduct({ ...withSup, supplierId: '' }, 'Admin')).supplierId).toBeUndefined();
    await r.saveProduct({ ...withSup, supplierId: s.id }, 'Admin');
    await r.saveSupplier({ id: s.id, name: 'Alicorp SAA' }, 'Admin');
    await r.deleteSupplier(s.id, 'Admin');
    expect(await r.listSuppliers()).toEqual([]);
    expect((await r.listProducts()).find((x) => x.id === p.id)?.supplierId).toBeUndefined();
    const details = (await r.listActivity()).map((a) => a.detail);
    expect(details).toContain('Agregó el proveedor Alicorp');
    expect(details).toContain('Proveedor "Alicorp" ahora se llama "Alicorp SAA"');
    expect(details).toContain('Quitó el proveedor Alicorp SAA (1 productos quedan sin proveedor habitual)');
    expect(details.some((d) => d.includes('proveedor habitual: Alicorp'))).toBe(true);
  });

  it('los datos de antes quedan sin proveedores', () => {
    const m = migrateState({ version: 8, products: [], sales: [], movements: [] });
    expect(m.suppliers).toEqual([]);
  });
});
