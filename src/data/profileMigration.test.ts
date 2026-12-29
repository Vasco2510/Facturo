import { describe, expect, it } from 'vitest';
import { PROFILE_COLUMNS, productFromRow, productSaveRow, profileFromRow, profileToRow, supplierFromRow, supplierRow } from './cloudRows';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';

describe('migración a la versión 18 (ficha de producto más completa)', () => {
  it('los productos de antes quedan igual: sin marca, IGV gravado, no perecible', () => {
    const old = { id: 'a', barcode: '1', name: 'Galleta', priceCents: 100, stock: 5, unit: 'und', active: true, minStock: 0 };
    const m = migrateState({ version: 17, customers: [], sales: [], movements: [], users: [], purchaseDocs: [], products: [old], suppliers: [{ id: 's', name: 'Mayorista' }] });
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(18);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.products[0]).toEqual(old);
    expect(m.suppliers[0]).toEqual({ id: 's', name: 'Mayorista' });
  });

  it('descarta lo que viene mal armado (respaldo a mano) y conserva lo bueno', () => {
    const m = migrateState({
      version: 17, customers: [], sales: [], movements: [], users: [], purchaseDocs: [],
      products: [{ id: 'a', barcode: '1', name: 'Papa', priceCents: 100, stock: 5, unit: 'kg', active: true, minStock: 0, brand: 'Costeña', caseUnits: 1, igv: 'exonerado' }],
      suppliers: [{ id: 's', name: 'X', leadDays: -3 }, { id: 't', name: 'Y', leadDays: 2 }],
    });
    // Una ficha con un valor inválido se descarta entera (no se adivina qué quiso decir).
    expect(m.products[0].brand).toBeUndefined();
    expect(m.suppliers[0].leadDays).toBeUndefined();
    expect(m.suppliers[1].leadDays).toBe(2);
    const ok = migrateState({ version: 17, customers: [], sales: [], movements: [], users: [], purchaseDocs: [], products: [{ id: 'a', barcode: '1', name: 'Papa', priceCents: 100, stock: 5, unit: 'kg', active: true, minStock: 0, brand: ' Costeña ', igv: 'exonerado' }] });
    expect(ok.products[0]).toMatchObject({ brand: 'Costeña', igv: 'exonerado' });
  });

  it('lee datos guardados con la versión 17 y los guarda migrados', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    await r.saveProduct({ barcode: 'F-1', name: 'Fideo', priceCents: 300, unit: 'und', active: true }, 'Ana');
    const raw = JSON.parse(store.getItem('pos-app/state/v1')!);
    raw.version = 17;
    store.setItem('pos-app/state/v1', JSON.stringify(raw));
    const r2 = new LocalRepository(store);
    const p = await r2.saveProduct({ ...(await r2.findProductByBarcode('F-1'))!, brand: 'Don Vittorio', content: '500 g', caseUnits: 20 }, 'Ana');
    expect(p).toMatchObject({ brand: 'Don Vittorio', content: '500 g', caseUnits: 20 });
    expect(JSON.parse(store.getItem('pos-app/state/v1')!).version).toBe(SCHEMA_VERSION);
    const notes = (await r2.listActivity()).map((a) => a.detail);
    expect(notes.some((t) => t.includes('marca: Don Vittorio'))).toBe(true);
  });
});

describe('filas de la nube (0031)', () => {
  const full = { brand: 'Gloria', content: '400 g', note: 'tarro', caseUnits: 24, igv: 'exonerado' as const, perishable: true, shelfLifeDays: 180, location: 'A1', maxStock: 96, aliases: ['leche'], sunatUnit: 'BX' };

  it('la ficha ida y vuelta con las columnas de la base', () => {
    const row = profileToRow(full);
    expect(Object.keys(row).sort()).toEqual([...PROFILE_COLUMNS].sort());
    expect(row).toMatchObject({ igv_kind: 'exonerado', case_units: 24, shelf_life_days: 180, max_stock: 96, sunat_unit: 'BX' });
    expect(profileFromRow(row, 'und')).toEqual(full);
  });

  it('sin ficha, la base guarda los valores de siempre y se lee igual que antes', () => {
    const row = profileToRow({});
    expect(row).toMatchObject({ brand: null, igv_kind: 'gravado', perishable: false, aliases: [], case_units: null });
    expect(profileFromRow(row, 'und')).toEqual({});
  });

  it('un dato dañado de la base se ignora', () => {
    expect(profileFromRow({ igv_kind: 'raro', case_units: 1, brand: 'x'.repeat(50), aliases: 'no es lista' }, 'und')).toEqual({});
  });

  it('el producto y el proveedor las llevan', () => {
    const base = { id: 'u1', barcode: '1', name: 'Leche', price_cents: 450, stock: 3, unit: 'und', active: true, min_stock: 0 };
    expect(productFromRow({ ...base, ...profileToRow(full) })).toMatchObject(full);
    expect(productSaveRow({ barcode: '1', name: 'Leche', priceCents: 450, unit: 'und', active: true, minStock: 0, ...full })).toMatchObject({ brand: 'Gloria', case_units: 24 });
    expect(supplierFromRow({ id: 's', name: 'M', lead_days: 3 }).leadDays).toBe(3);
    expect(supplierFromRow({ id: 's', name: 'M', lead_days: null }).leadDays).toBeUndefined();
    expect(supplierRow({ name: 'M', leadDays: 0 })).toMatchObject({ lead_days: 0 });
  });
});
