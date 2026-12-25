import { describe, expect, it } from 'vitest';
import { bulkFromRow, bulkToRow } from './cloudRows';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';

describe('migración a la versión 17 (formas de vender a granel)', () => {
  it('lo que ya estaba en kg queda «por peso» con stock exacto; las unidades no cambian', () => {
    const m = migrateState({
      version: 16, customers: [], sales: [], movements: [], users: [], purchaseDocs: [],
      products: [
        { id: 'k', barcode: '1', name: 'Papa', priceCents: 300, stock: 5, unit: 'kg', active: true, minStock: 0 },
        { id: 'u', barcode: '2', name: 'Galleta', priceCents: 100, stock: 5, unit: 'und', active: true, minStock: 0 },
        { id: 'c', barcode: '3', name: 'Apio', priceCents: 600, stock: 5, unit: 'kg', active: true, minStock: 0, bulk: { byWeight: false, byAmount: true, portions: [], stockControl: 'none' } },
      ],
    });
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(17);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.products[0].bulk).toEqual({ byWeight: true, byAmount: false, portions: [], stockControl: 'exact' });
    expect(m.products[1].bulk).toBeUndefined();
    expect(m.products[2].bulk).toEqual({ byWeight: false, byAmount: true, portions: [], stockControl: 'none' });
  });

  it('lee datos guardados con la versión 16 y los guarda migrados', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    await r.saveProduct({ barcode: 'G-1', name: 'Granel', priceCents: 500, unit: 'kg', active: true }, 'Ana');
    const raw = JSON.parse(store.getItem('pos-app/state/v1')!);
    raw.version = 16;
    for (const p of raw.products) delete p.bulk;
    store.setItem('pos-app/state/v1', JSON.stringify(raw));
    const r2 = new LocalRepository(store);
    expect((await r2.findProductByBarcode('G-1'))?.bulk).toEqual({ byWeight: true, byAmount: false, portions: [], stockControl: 'exact' });
    expect(JSON.parse(store.getItem('pos-app/state/v1')!).version).toBe(SCHEMA_VERSION);
  });

  it('la fila de la nube (snake_case) ida y vuelta; un dato dañado se ignora', () => {
    const bulk = { byWeight: true, byAmount: true, stockControl: 'approx' as const, minAmountCents: 50, portions: [{ id: 'p1', name: 'Atado', priceCents: 50, grams: 100, pieces: 3 }] };
    expect(bulkFromRow(bulkToRow(bulk))).toEqual(bulk);
    expect(bulkFromRow(null)).toBeUndefined();
    expect(bulkFromRow({ by_weight: false, by_amount: false, stock_control: 'exact', portions: [] })).toBeUndefined();
  });
});
