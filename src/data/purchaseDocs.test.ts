import { describe, expect, it } from 'vitest';
import { purchasePhotoKey } from '../domain/purchaseDocs';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import { mergeStates } from './merge';

const PHOTO = 'data:image/jpeg;base64,QUJDRA==';

describe('repositorio local: comprobantes de compra', () => {
  const make = (store = new MemoryStore()) => {
    let i = 0;
    return { store, r: new LocalRepository(store, { newId: () => `id${++i}`, now: () => new Date('2026-12-16T15:00:00Z') }) };
  };

  it('guarda un borrador a medias, lo edita y lo lista', async () => {
    const { r } = make();
    const [p] = await r.listProducts();
    const d = await r.savePurchaseDraft({ type: 'factura', supplierName: 'Distribuidora SAC' }, 'Ana');
    expect(d).toMatchObject({ status: 'borrador', createdBy: 'Ana', hasPhoto: false, number: '', lines: [] });
    const e = await r.savePurchaseDraft({ id: d.id, type: 'factura', supplierRuc: '20100000009', supplierName: 'Distribuidora SAC', number: 'f001-0007', issuedOn: '2026-12-15', baseCents: 1000, igvCents: 180, totalCents: 1180, lines: [{ productId: p.id, quantity: 10, unitCostCents: 100 }] }, 'Luis');
    expect(e).toMatchObject({ id: d.id, number: 'F001-7', createdBy: 'Ana', status: 'borrador' });
    expect(await r.getPurchaseDoc(d.id)).toEqual(e);
    expect(await r.listPurchaseDocs()).toEqual([e]);
    // El stock no cambia con un borrador.
    expect((await r.listProducts()).find((x) => x.id === p.id)!.stock).toBe(p.stock);
    expect((await r.listActivity()).some((a) => a.user === 'Ana' && a.detail.startsWith('Empezó el comprobante de compra Factura'))).toBe(true);
  });

  it('rechaza lo que no tiene forma y no edita uno aplicado', async () => {
    const { r, store } = make();
    await expect(r.savePurchaseDraft({ type: 'factura', supplierRuc: '123' }, 'Ana')).rejects.toThrow('11 dígitos');
    await expect(r.savePurchaseDraft({ id: 'nada', type: 'factura' }, 'Ana')).rejects.toThrow('no encontrado');
    const d = await r.savePurchaseDraft({ type: 'boleta' }, 'Ana');
    // Simula lo que hará el bloque 125 al aplicar.
    const raw = JSON.parse(store.getItem('pos-app/state/v1')!);
    raw.purchaseDocs[0].status = 'aplicado';
    store.setItem('pos-app/state/v1', JSON.stringify(raw));
    await expect(r.savePurchaseDraft({ id: d.id, type: 'boleta' }, 'Ana')).rejects.toThrow('no se puede editar');
    await expect(r.deletePurchaseDraft(d.id, 'Ana')).rejects.toThrow('se anula');
  });

  it('la foto vive aparte del estado; se descarta con el borrador', async () => {
    const { r, store } = make();
    const d = await r.savePurchaseDraft({ type: 'factura' }, 'Ana');
    expect(await r.getPurchaseDocPhoto(d.id)).toBeNull();
    await r.setPurchaseDocPhoto(d.id, PHOTO, 'Ana');
    expect(await r.getPurchaseDocPhoto(d.id)).toBe(PHOTO);
    expect(store.getItem(purchasePhotoKey(d.id))).toBe(PHOTO);
    expect(store.getItem('pos-app/state/v1')).not.toContain('QUJDRA');
    expect((await r.getPurchaseDoc(d.id))!.hasPhoto).toBe(true);
    await expect(r.setPurchaseDocPhoto(d.id, 'data:text/html;base64,AAAA', 'Ana')).rejects.toThrow('no es válida');
    await r.setPurchaseDocPhoto(d.id, null, 'Ana');
    expect((await r.getPurchaseDoc(d.id))!.hasPhoto).toBe(false);
    expect(await r.getPurchaseDocPhoto(d.id)).toBeNull();
    await r.setPurchaseDocPhoto(d.id, PHOTO, 'Ana');
    await r.deletePurchaseDraft(d.id, 'Ana');
    expect(await r.getPurchaseDoc(d.id)).toBeNull();
    expect(store.getItem(purchasePhotoKey(d.id))).toBeNull();
    expect((await r.listActivity()).some((a) => a.detail.startsWith('Descartó el borrador'))).toBe(true);
  });

  it('migración: datos de antes quedan sin comprobantes; datos raros se limpian', () => {
    const m = migrateState({ version: 14, products: [], customers: [], sales: [], movements: [], users: [] });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(15);
    expect(m.purchaseDocs).toEqual([]);
    const m2 = migrateState({ version: 15, products: [], customers: [], sales: [], movements: [], users: [], purchaseDocs: [{ id: 'x', type: 'raro' }, { id: 'y', type: 'guia' }] });
    expect(m2.purchaseDocs.map((d) => d.id)).toEqual(['y']);
  });

  it('al juntar datos de otro equipo se agregan los comprobantes que faltan', async () => {
    const a = make().r;
    const b = make().r;
    await b.savePurchaseDraft({ type: 'boleta', supplierName: 'Otro' }, 'Ana');
    const { state } = mergeStates(a.exportState(), b.exportState(), { now: new Date('2026-12-16T16:00:00Z'), newId: () => 'm1', user: 'Ana' });
    expect(state.purchaseDocs.map((d) => d.supplierName)).toEqual(['Otro']);
  });
});
