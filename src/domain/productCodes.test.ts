import { describe, expect, it } from 'vitest';
import { MAX_ALT_CODES, barcodeFieldEnter, cleanAltCodes, codeClash, findByCode, hasCode, parseAltCodes } from './productCodes';
import type { Product } from './types';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { searchProducts } from './search';

const p = (id: string, barcode: string, over: Partial<Product> = {}): Product => ({ id, barcode, name: 'P ' + id, priceCents: 100, stock: 1, unit: 'und', active: true, minStock: 0, ...over });

describe('códigos extra', () => {
  it('lee la lista escrita de varias formas y la limpia', () => {
    expect(parseAltCodes(' 111, 222;333\n444  555 ')).toEqual(['111', '222', '333', '444', '555']);
    expect(cleanAltCodes('111', ['111', '222', '222', ' ', '333'])).toEqual({ codes: ['222', '333'] });
    expect(cleanAltCodes('1', Array.from({ length: MAX_ALT_CODES + 1 }, (_, i) => String(100 + i)))).toHaveProperty('error');
    expect(cleanAltCodes('1', ['9'.repeat(40)])).toHaveProperty('error');
  });

  it('encuentra por cualquier código, solo activos, y el principal gana', () => {
    const list = [p('a', '111', { altBarcodes: ['999'] }), p('b', '222', { altBarcodes: ['333'], active: false }), p('c', '999')];
    expect(findByCode(list, '111')?.id).toBe('a');
    expect(findByCode(list, '999')?.id).toBe('c'); // datos viejos con choque: gana el principal
    expect(findByCode(list, '333')).toBeNull(); // inactivo
    expect(hasCode(list[0], '999')).toBe(true);
    expect(codeClash(list, ['444', '333'])).toMatchObject({ code: '333', owner: { id: 'b' } });
    expect(codeClash(list, ['333'], 'b')).toBeNull();
  });

  it('el buscador por nombre también encuentra por código extra', () => {
    const list = [p('a', '111', { name: 'Leche entera', altBarcodes: ['7750000000001'] })];
    expect(searchProducts(list, '7750000000001').map((x) => x.id)).toEqual(['a']);
  });
});

describe('LocalRepository con códigos extra', () => {
  const make = () => {
    let n = 0;
    return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}` });
  };
  const base = { name: 'Gaseosa', priceCents: 350, unit: 'und' as const, active: true };

  it('guarda los códigos extra y escanear cualquiera encuentra el producto', async () => {
    const r = make();
    const g = await r.saveProduct({ ...base, barcode: '7751111111111', altBarcodes: ['7752222222222', '7751111111111', ' 7752222222222 '] }, 'Admin');
    expect(g.altBarcodes).toEqual(['7752222222222']);
    expect((await r.findProductByBarcode('7752222222222'))?.id).toBe(g.id);
    expect((await r.findProductByBarcode('7751111111111'))?.id).toBe(g.id);
  });

  it('no permite el mismo código en dos productos, ni como principal ni como extra', async () => {
    const r = make();
    await r.saveProduct({ ...base, barcode: '100', altBarcodes: ['200'] }, 'Admin');
    await expect(r.saveProduct({ ...base, name: 'Otro', barcode: '200' }, 'Admin')).rejects.toThrow('El código 200 ya es de "Gaseosa"');
    await expect(r.saveProduct({ ...base, name: 'Otro', barcode: '300', altBarcodes: ['100'] }, 'Admin')).rejects.toThrow('El código 100 ya es de "Gaseosa"');
    await expect(r.importProducts([{ ...base, name: 'Import', barcode: '200' }], 'Admin')).rejects.toThrow('ya es de');
  });

  it('al editar se pueden quitar los extra; sin la lista se conservan', async () => {
    const r = make();
    const g = await r.saveProduct({ ...base, barcode: '100', altBarcodes: ['200', '300'] }, 'Admin');
    const kept = await r.saveProduct({ ...base, id: g.id, barcode: '100', priceCents: 400 }, 'Admin');
    expect(kept.altBarcodes).toEqual(['200', '300']);
    const cleared = await r.saveProduct({ ...base, id: g.id, barcode: '100', altBarcodes: [] }, 'Admin');
    expect(cleared.altBarcodes).toBeUndefined();
    expect(await r.findProductByBarcode('200')).toBeNull();
    // Ahora el 200 quedó libre para otro producto.
    await expect(r.saveProduct({ ...base, name: 'Otro', barcode: '200' }, 'Admin')).resolves.toMatchObject({ barcode: '200' });
  });
});

describe('barcodeFieldEnter (bloque 191)', () => {
  const products = [
    { id: 'a', barcode: '7750182000123', altBarcodes: ['7750182999991'], name: 'Leche Gloria' },
  ] as unknown as Product[];
  it('código nuevo y válido: pasa al siguiente campo', () => {
    expect(barcodeFieldEnter(' 7751271001342 ', products)).toEqual({ ok: true, code: '7751271001342' });
  });
  it('código de otro producto: avisa y ofrece editarlo; el mismo producto en edición no', () => {
    const r = barcodeFieldEnter('7750182999991', products);
    expect(r.ok).toBe(false);
    expect(r.owner?.id).toBe('a');
    expect(r.message).toContain('Leche Gloria');
    expect(barcodeFieldEnter('7750182999991', products, 'a').ok).toBe(true);
  });
  it('EAN con dígito mal o vacío: error con qué hacer', () => {
    expect(barcodeFieldEnter('7751271001343', products).message).toMatch(/dígito de control/);
    expect(barcodeFieldEnter('   ', products).ok).toBe(false);
  });
});
