/**
 * Pruebas de contrato del catálogo (bloque 174): el mismo juego corre contra `LocalRepository` y contra
 * `SupabaseRepository` con la base falsa (`testing/fakeCloudDb.ts`, sin red). Si un backend se porta distinto en
 * negocio, apariencia, productos, proveedores, clientes, promociones o precios programados, falla aquí.
 */
import { describe, expect, it } from 'vitest';
import { localDayKey } from '../domain/closing';
import type { Customer } from '../domain/types';
import { MISSING_MIGRATION_TEXT } from './cloudDb';
import { OFFLINE_TEXT } from './cloudAuth';
import { LocalRepository, MemoryStore } from './localRepository';
import { PosError, type PosRepository, type ProductInput } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

interface Harness {
  name: string;
  make(): { repo: PosRepository; addCustomer(c: Customer): Promise<void> };
}

const harnesses: Harness[] = [
  {
    name: 'LocalRepository',
    make() {
      const repo = new LocalRepository(new MemoryStore());
      return {
        repo,
        async addCustomer(c) {
          const s = repo.exportState();
          s.customers.push(c);
          repo.replaceState(s);
          repo.discardUndo();
        },
      };
    },
  },
  {
    name: 'SupabaseRepository (base falsa)',
    make() {
      const db = new FakeCloudDb();
      return {
        repo: new SupabaseRepository(db),
        async addCustomer(c) {
          db.addCustomer({ doc_type: c.docType, doc_number: c.docNumber, name: c.name ?? null });
        },
      };
    },
  },
];

const USER = 'Dueña';
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const LOGO2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAB';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

const product = (over: Partial<ProductInput> = {}): ProductInput => ({
  barcode: 'K-001', name: 'Galleta Contrato', priceCents: 150, unit: 'und', active: true, ...over,
});

const tomorrow = () => {
  const d = new Date(`${localDayKey(new Date().toISOString())}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString().slice(0, 10);
};

async function rejects(p: Promise<unknown>, text: RegExp | string) {
  await expect(p).rejects.toBeInstanceOf(PosError);
  await expect(p).rejects.toThrow(text);
}

describe.each(harnesses)('Contrato del catálogo: $name', (h) => {
  it('crea un producto y lo encuentra por su código, sus códigos extra y en la lista', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ altBarcodes: ['K-001B'], category: 'Galletas', costCents: 100, stock: 5, minStock: 2 }), USER);
    expect(p).toMatchObject({ barcode: 'K-001', name: 'Galleta Contrato', priceCents: 150, stock: 5, minStock: 2, category: 'Galletas', costCents: 100, altBarcodes: ['K-001B'] });
    expect((await repo.findProductByBarcode('K-001'))?.id).toBe(p.id);
    expect((await repo.findProductByBarcode('K-001B'))?.id).toBe(p.id);
    expect(await repo.findProductByBarcode('NO-EXISTE')).toBeNull();
    expect((await repo.listProducts()).find((x) => x.id === p.id)).toMatchObject({ name: 'Galleta Contrato', stock: 5 });
    // Desactivado: ya no se encuentra en la caja, pero sigue en la lista.
    await repo.saveProduct({ ...p, active: false }, USER);
    expect(await repo.findProductByBarcode('K-001')).toBeNull();
    expect((await repo.listProducts()).find((x) => x.id === p.id)?.active).toBe(false);
  });

  it('editar el precio deja historial y el stock no cambia al editar', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ stock: 4 }), USER);
    const edited = await repo.saveProduct({ ...p, name: 'Galleta Grande', priceCents: 180, stock: 99 }, USER);
    expect(edited).toMatchObject({ name: 'Galleta Grande', priceCents: 180, stock: 4 });
    const changes = await repo.listPriceChanges(p.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ productId: p.id, oldPriceCents: 150, newPriceCents: 180, user: USER });
    expect((await repo.listAllPriceChanges()).some((c) => c.productId === p.id)).toBe(true);
    // Quitar el costo y la categoría.
    const plain = await repo.saveProduct({ ...edited, costCents: undefined, category: '' }, USER);
    expect(plain.costCents).toBeUndefined();
    expect(plain.category).toBeUndefined();
  });

  it('rechaza datos inválidos y códigos repetidos', async () => {
    const { repo } = h.make();
    await repo.saveProduct(product({ altBarcodes: ['K-001B'] }), USER);
    await rejects(repo.saveProduct(product({ barcode: 'K-002', altBarcodes: ['K-001'] }), USER), 'ya es de "Galleta Contrato"');
    await rejects(repo.saveProduct(product({ barcode: 'K-001B' }), USER), 'ya es de');
    await rejects(repo.saveProduct(product({ barcode: ' ', name: 'Sin código' }), USER), 'obligatorios');
    await rejects(repo.saveProduct(product({ barcode: 'K-003', priceCents: -1 }), USER), 'negativo');
    await rejects(repo.saveProduct(product({ barcode: 'K-004', supplierId: 'no-existe' }), USER), 'proveedor ya no existe');
  });

  it('precios por mayor: se guardan en orden y el precio normal no puede quedar por debajo', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ priceCents: 300, wholesale: [{ minQty: 12, priceCents: 250 }, { minQty: 6, priceCents: 280 }] }), USER);
    expect(p.wholesale).toEqual([{ minQty: 6, priceCents: 280 }, { minQty: 12, priceCents: 250 }]);
    expect((await repo.findProductByBarcode('K-001'))?.wholesale).toEqual(p.wholesale);
    await rejects(repo.saveProduct({ ...p, priceCents: 260 }, USER), /por mayor/);
    const none = await repo.saveProduct({ ...p, wholesale: [] }, USER);
    expect(none.wholesale).toBeUndefined();
  });

  it('granel: las formas de venta se guardan, se leen y se limpian igual en los dos backends', async () => {
    const { repo } = h.make();
    const bulk = {
      byWeight: true, byAmount: true, stockControl: 'approx' as const, minAmountCents: 50,
      portions: [{ id: 'p1', name: ' Atado chico', priceCents: 50, grams: 100, pieces: 3 }],
    };
    const p = await repo.saveProduct(product({ barcode: 'K-APIO', name: 'Apio', unit: 'kg', priceCents: 600, bulk }), USER);
    expect(p.bulk).toEqual({ ...bulk, portions: [{ id: 'p1', name: 'Atado chico', priceCents: 50, grams: 100, pieces: 3 }] });
    expect((await repo.findProductByBarcode('K-APIO'))?.bulk).toEqual(p.bulk);
    expect((await repo.listProducts()).find((x) => x.id === p.id)?.bulk).toEqual(p.bulk);
    await rejects(repo.saveProduct(product({ barcode: 'K-X', unit: 'und', bulk }), USER), /Solo un producto en kg/);
    await rejects(repo.saveProduct(product({ barcode: 'K-Y', unit: 'kg', bulk: { ...bulk, byWeight: false, byAmount: false, portions: [] } }), USER), /al menos una forma/);
    const other = await repo.saveProduct({ ...p, bulk: { byWeight: false, byAmount: true, stockControl: 'none', portions: [] } }, USER);
    expect(other.bulk).toEqual({ byWeight: false, byAmount: true, stockControl: 'none', portions: [] });
  });

  it('ficha (bloque 154): marca, contenido, caja, IGV, perecible, ubicación, máximo, alias y unidad SUNAT ida y vuelta; se limpian y se pueden borrar', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({
      barcode: 'K-FICHA', name: 'Gaseosa', brand: '  Inca  Kola ', content: '500 ml', note: 'La trae el de los lunes', caseUnits: 12, igv: 'exonerado',
      perishable: true, shelfLifeDays: 90, location: 'Pasillo 2', maxStock: 48, minStock: 6, aliases: ['cola', 'Cola', 'gaseosa negra'], sunatUnit: 'niu',
    }), USER);
    const want = {
      brand: 'Inca Kola', content: '500 ml', note: 'La trae el de los lunes', caseUnits: 12, igv: 'exonerado', perishable: true, shelfLifeDays: 90,
      location: 'Pasillo 2', maxStock: 48, aliases: ['cola', 'gaseosa negra'],
    };
    expect(p).toMatchObject(want);
    expect(p.sunatUnit).toBeUndefined(); // NIU es lo de siempre en un producto por unidad
    expect(await repo.findProductByBarcode('K-FICHA')).toMatchObject(want);
    expect((await repo.listProducts()).find((x) => x.id === p.id)).toMatchObject(want);
    // Sin ficha, el producto queda como antes (IGV gravado, no perecible).
    const plain = await repo.saveProduct(product({ barcode: 'K-LISA' }), USER);
    for (const k of ['brand', 'content', 'note', 'caseUnits', 'igv', 'perishable', 'shelfLifeDays', 'location', 'maxStock', 'aliases', 'sunatUnit'] as const) expect(plain[k]).toBeUndefined();
    // Borrar un dato al editar lo quita; gravado vuelve a ser el valor de siempre.
    const edited = await repo.saveProduct({ ...p, brand: '', caseUnits: undefined, igv: 'gravado', perishable: false, shelfLifeDays: undefined, aliases: [] }, USER);
    expect(edited.brand).toBeUndefined();
    expect(edited.caseUnits).toBeUndefined();
    expect(edited.igv).toBeUndefined();
    expect(edited.perishable).toBeUndefined();
    expect(edited.aliases).toBeUndefined();
    expect(await repo.findProductByBarcode('K-FICHA')).toMatchObject({ content: '500 ml', location: 'Pasillo 2', maxStock: 48 });
    // Reglas.
    await rejects(repo.saveProduct(product({ barcode: 'K-C1', caseUnits: 1 }), USER), /unidades por caja/);
    await rejects(repo.saveProduct(product({ barcode: 'K-C2', igv: 'otro' as never }), USER), /IGV/);
    await rejects(repo.saveProduct(product({ barcode: 'K-C3', minStock: 10, maxStock: 5 }), USER), /stock máximo/);
    await rejects(repo.saveProduct(product({ barcode: 'K-C4', shelfLifeDays: 0 }), USER), /vida útil/);
    await rejects(repo.saveProduct(product({ barcode: 'K-C5', sunatUnit: 'UNIDAD' }), USER), /SUNAT/);
    await rejects(repo.saveProduct(product({ barcode: 'K-C6', brand: 'x'.repeat(41) }), USER), /marca/i);
  });

  it('proveedor: los días que tarda en entregar se guardan y se validan igual', async () => {
    const { repo } = h.make();
    const s = await repo.saveSupplier({ name: 'Mayorista Sur', leadDays: 3 }, USER);
    expect(s.leadDays).toBe(3);
    expect((await repo.listSuppliers()).find((x) => x.id === s.id)?.leadDays).toBe(3);
    const same = await repo.saveSupplier({ id: s.id, name: 'Mayorista Sur' }, USER);
    expect(same.leadDays).toBeUndefined();
    await rejects(repo.saveSupplier({ name: 'Otro', leadDays: -1 }, USER), /días de entrega/);
    await rejects(repo.saveSupplier({ name: 'Otro', leadDays: 1.5 }, USER), /días de entrega/);
  });

  it('combo: su stock es lo que alcanza con sus partes', async () => {
    const { repo } = h.make();
    const pan = await repo.saveProduct(product({ barcode: 'K-PAN', name: 'Pan K', priceCents: 50, stock: 10 }), USER);
    const queso = await repo.saveProduct(product({ barcode: 'K-QUESO', name: 'Queso K', priceCents: 200, stock: 3 }), USER);
    const combo = await repo.saveProduct(product({ barcode: 'K-COMBO', name: 'Desayuno K', priceCents: 400, combo: [{ productId: pan.id, quantity: 2 }, { productId: queso.id, quantity: 1 }] }), USER);
    expect([...(combo.combo ?? [])].sort((a, b) => a.quantity - b.quantity)).toEqual([{ productId: queso.id, quantity: 1 }, { productId: pan.id, quantity: 2 }]);
    expect((await repo.listProducts()).find((x) => x.id === combo.id)?.stock).toBe(3);
    expect((await repo.findProductByBarcode('K-COMBO'))?.stock).toBe(3);
    await rejects(repo.saveProduct(product({ barcode: 'K-COMBO2', name: 'Con stock', combo: [{ productId: pan.id, quantity: 1 }], stock: 2 }), USER), 'stock propio');
    await rejects(repo.saveProduct({ ...pan, combo: [{ productId: queso.id, quantity: 1 }] }, USER), 'parte del combo');
  });

  it('granel: se encuentra por su PLU', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ barcode: 'K-ARROZ', name: 'Arroz a granel', unit: 'kg', plu: '1234', priceCents: 420 }), USER);
    expect((await repo.findProductByPlu('1234'))?.id).toBe(p.id);
    expect(await repo.findProductByPlu('9999')).toBeNull();
    await rejects(repo.saveProduct(product({ barcode: 'K-AZUCAR', name: 'Azúcar', unit: 'kg', plu: '1234' }), USER), 'PLU 1234 ya es de');
  });

  it('importar: todo o nada, y el error dice cuál producto', async () => {
    const { repo } = h.make();
    const ok = await repo.importProducts([product({ barcode: 'K-I1', name: 'Uno', stock: 2 }), product({ barcode: 'K-I2', name: 'Dos' })], USER);
    expect(ok.map((p) => [p.barcode, p.stock])).toEqual([['K-I1', 2], ['K-I2', 0]]);
    await rejects(repo.importProducts([product({ barcode: 'K-I3', name: 'Tres' }), product({ barcode: 'K-I3', name: 'Repetido' })], USER), 'Producto 2 (K-I3)');
    expect(await repo.findProductByBarcode('K-I3')).toBeNull();
  });

  it('foto del producto: poner, leer y quitar', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product(), USER);
    expect(await repo.getProductPhoto(p.id)).toBeNull();
    await repo.setProductPhoto(p.id, PHOTO, USER);
    expect(await repo.getProductPhoto(p.id)).toBe(PHOTO);
    await rejects(repo.setProductPhoto(p.id, 'no es foto', USER), 'no es válida');
    await repo.setProductPhoto(p.id, null, USER);
    expect(await repo.getProductPhoto(p.id)).toBeNull();
    await rejects(repo.setProductPhoto('no-existe', PHOTO, USER), 'no encontrado');
  });

  it('proveedores: alta, nombre único, edición y al quitarlo el producto queda sin proveedor', async () => {
    const { repo } = h.make();
    const b = await repo.saveSupplier({ name: 'Distribuidora Beta', phone: '987654321' }, USER);
    const a = await repo.saveSupplier({ name: 'Alicorp', note: 'Viene los lunes' }, USER);
    expect((await repo.listSuppliers()).map((s) => s.name)).toEqual(['Alicorp', 'Distribuidora Beta']);
    await rejects(repo.saveSupplier({ name: '  alicorp ' }, USER), /ya existe|Ya hay/i);
    const renamed = await repo.saveSupplier({ id: b.id, name: 'Beta SAC', phone: '987654321' }, USER);
    expect(renamed).toEqual({ id: b.id, name: 'Beta SAC', phone: '987654321' });
    const p = await repo.saveProduct(product({ supplierId: a.id }), USER);
    expect(p.supplierId).toBe(a.id);
    await repo.deleteSupplier(a.id, USER);
    expect((await repo.listSuppliers()).map((s) => s.name)).toEqual(['Beta SAC']);
    expect((await repo.findProductByBarcode('K-001'))?.supplierId).toBeUndefined();
    await rejects(repo.deleteSupplier(a.id, USER), 'no encontrado');
  });

  it('promociones: alta, edición y validación', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ priceCents: 200 }), USER);
    const promo = await repo.savePromotion({ productId: p.id, kind: 'nxm', n: 3, m: 2, active: true, from: '2026-12-01' }, USER);
    expect(promo).toMatchObject({ productId: p.id, kind: 'nxm', n: 3, m: 2, active: true, from: '2026-12-01', createdBy: USER });
    const off = await repo.savePromotion({ id: promo.id, productId: p.id, kind: 'nforx', n: 2, priceCents: 350, active: false }, USER);
    expect(off).toMatchObject({ id: promo.id, kind: 'nforx', n: 2, priceCents: 350, active: false, createdBy: USER });
    expect(off.m).toBeUndefined();
    expect(await repo.listPromotions()).toHaveLength(1);
    await rejects(repo.savePromotion({ productId: p.id, kind: 'nforx', n: 2, priceCents: 400, active: true }, USER), 'menor que comprar las unidades sueltas');
    await rejects(repo.savePromotion({ id: 'no-existe', productId: p.id, kind: 'nxm', n: 3, m: 2, active: true }, USER), 'no encontrada');
  });

  it('clientes: lista, búsqueda y corregir el nombre', async () => {
    const { repo, addCustomer } = h.make();
    await addCustomer({ docType: 'DNI', docNumber: '12345678', name: 'Juana' });
    expect((await repo.findCustomer('DNI', '12345678'))?.name).toBe('Juana');
    expect(await repo.findCustomer('DNI', '87654321')).toBeNull();
    expect(await repo.findCustomer('NONE', '')).toBeNull();
    expect((await repo.renameCustomer({ docType: 'DNI', docNumber: '12345678', name: '  Juana Pérez ' })).name).toBe('Juana Pérez');
    expect((await repo.listCustomers()).find((c) => c.docNumber === '12345678')?.name).toBe('Juana Pérez');
    await rejects(repo.renameCustomer({ docType: 'DNI', docNumber: '00000000', name: 'Otro' }), 'no encontrado');
  });

  it('configuración y apariencia: valores por defecto, guardar con logo y versiones', async () => {
    const { repo } = h.make();
    const first = await repo.getSettings();
    expect(first.businessName).toBe('Mi Tienda');
    expect(first.logo).toBeNull();
    const saved = await repo.saveSettings({ ...first, businessName: '  Bodega Contrato ', address: 'Jr. Lima 1', colorMode: 'oscuro', logo: LOGO, dailyGoalCents: 50000 }, USER);
    expect(saved).toMatchObject({ businessName: 'Bodega Contrato', address: 'Jr. Lima 1', colorMode: 'oscuro', logo: LOGO, dailyGoalCents: 50000 });
    expect(await repo.getSettings()).toEqual(saved);
    let versions = await repo.listAppearanceVersions();
    expect(versions.map((v) => v.reason)).toEqual(['guardado', 'inicial']);
    expect(versions[0].appearance).toMatchObject({ colorMode: 'oscuro', logo: LOGO });
    expect(versions[1].appearance).toMatchObject({ colorMode: 'claro', logo: null });
    // Volver a la versión de antes: otra versión «restaurada».
    await repo.saveSettings({ ...saved, colorMode: 'claro', logo: null }, USER, { reason: 'restaurada', from: versions[1].at });
    versions = await repo.listAppearanceVersions();
    expect(versions[0]).toMatchObject({ reason: 'restaurada', from: versions[2].at });
    expect((await repo.getSettings()).logo).toBeNull();
    const withLogo2 = await repo.saveSettings({ ...(await repo.getSettings()), logo: LOGO2 }, USER);
    expect(withLogo2.logo).toBe(LOGO2);
    await rejects(repo.saveSettings({ ...withLogo2, businessName: '' }, USER), 'obligatorio');
    await rejects(repo.saveSettings({ ...withLogo2, ruc: '123' }, USER), 'RUC inválido');
    // Bloque 266: el QR de Yape (su texto), número y titular van y vuelven igual.
    const yape = { qrText: '00020101021139440010pe.yape', phone: '987654321', holder: 'Víctor E. P.' };
    expect((await repo.saveSettings({ ...withLogo2, yape }, USER)).yape).toEqual(yape);
    expect((await repo.getSettings()).yape).toEqual(yape);
    await rejects(repo.saveSettings({ ...withLogo2, yape: { ...yape, phone: '12' } }, USER), 'Yape');
  });

  it('precios programados: programar, listar y cancelar', async () => {
    const { repo } = h.make();
    const p = await repo.saveProduct(product({ priceCents: 200 }), USER);
    const day = tomorrow();
    const sp = await repo.schedulePrice({ productId: p.id, priceCents: 250, startsOn: day, user: USER });
    expect(sp).toMatchObject({ productId: p.id, priceCents: 250, startsOn: day, status: 'pendiente', user: USER });
    await rejects(repo.schedulePrice({ productId: p.id, priceCents: 260, startsOn: day, user: USER }), 'cancélalo primero');
    await rejects(repo.schedulePrice({ productId: p.id, priceCents: 260, startsOn: '2020-01-01', user: USER }), 'desde mañana');
    expect((await repo.listScheduledPrices()).map((x) => x.id)).toEqual([sp.id]);
    const cancelled = await repo.cancelScheduledPrice(sp.id, USER);
    expect(cancelled).toMatchObject({ id: sp.id, status: 'cancelado', doneBy: USER });
    await rejects(repo.cancelScheduledPrice(sp.id, USER), 'ya no está pendiente');
  });
});

describe('SupabaseRepository: lo que falta y las fallas de la nube', () => {
  it('sin internet: mensaje claro', async () => {
    const db = new FakeCloudDb();
    db.offline = true;
    await rejects(new SupabaseRepository(db).listSuppliers(), OFFLINE_TEXT);
  });

  it('base sin la migración 0023: lo dice', async () => {
    const db = new FakeCloudDb();
    db.missing.add('catalog_products');
    await rejects(new SupabaseRepository(db).listProducts(), MISSING_MIGRATION_TEXT);
    const db2 = new FakeCloudDb();
    db2.missing.add('save_products');
    await rejects(new SupabaseRepository(db2).saveProduct(product(), USER), MISSING_MIGRATION_TEXT);
  });

  it('el producto viaja completo a save_products (códigos, precios por mayor y combo) y el logo va a Storage', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db, { rand: () => 'abc123' });
    await repo.saveProduct(product({ altBarcodes: ['K-X'], wholesale: [{ minQty: 6, priceCents: 120 }] }), USER);
    expect(db.tables.product_codes.map((c) => c.code)).toEqual(['K-X']);
    expect(db.tables.wholesale_tiers).toEqual([expect.objectContaining({ min_qty: 6, price_cents: 120 })]);
    const s = await repo.getSettings();
    await repo.saveSettings({ ...s, logo: LOGO }, USER);
    const path = String(db.tables.settings[0].logo_url);
    expect(path).toMatch(/^logo-\d{14}-abc123\.png$/);
    expect(db.files.get(`branding/${path}`)).toBe(LOGO);
    // Guardar otra cosa con el mismo logo no lo vuelve a subir.
    const uploads = db.calls.filter((c) => c.startsWith('upload:')).length;
    await repo.saveSettings({ ...(await repo.getSettings()), address: 'Otra' }, USER);
    expect(db.calls.filter((c) => c.startsWith('upload:')).length).toBe(uploads);
  });
});

// Bloque 193: quién registró cada producto, cuándo y por dónde, igual en los dos backends.
describe.each(harnesses)('Trazabilidad de productos: $name', (h) => {
  it('el alta anota quién, cuándo y la vía; un cambio anota el último cambio; lo que mande la pantalla no cuenta', async () => {
    const { repo } = h.make();
    const forged = { createdBy: 'Otra persona', createdAt: '2020-01-01T00:00:00.000Z', createdVia: 'plantilla' as const };
    const p = await repo.saveProduct({ ...product({ barcode: 'K-T1', name: 'Trazado' }), audit: forged }, USER, { via: 'voz' });
    expect(p.audit).toMatchObject({ createdBy: USER, createdVia: 'voz' });
    expect(p.audit?.createdAt).not.toBe(forged.createdAt);
    expect(p.audit?.updatedAt).toBeUndefined();
    const q = await repo.saveProduct({ ...p, priceCents: 180 }, USER);
    expect(q.audit).toMatchObject({ createdBy: USER, createdVia: 'voz', createdAt: p.audit?.createdAt, updatedBy: USER });
    expect(q.audit?.updatedAt).toBeTruthy();
  });

  it('sin vía: formulario; importación y plantilla quedan con la suya', async () => {
    const { repo } = h.make();
    expect((await repo.saveProduct(product({ barcode: 'K-T2', name: 'Formulario' }), USER)).audit?.createdVia).toBe('formulario');
    const [a] = await repo.importProducts([product({ barcode: 'K-T3', name: 'Importado' })], USER);
    expect(a.audit).toMatchObject({ createdBy: USER, createdVia: 'importacion' });
    const [b] = await repo.importProducts([product({ barcode: 'K-T4', name: 'De plantilla' })], USER, { via: 'plantilla' });
    expect(b.audit?.createdVia).toBe('plantilla');
    const listed = (await repo.listProducts()).find((x) => x.barcode === 'K-T4');
    expect(listed?.audit).toMatchObject({ createdBy: USER, createdVia: 'plantilla' });
  });
});

describe('Trazabilidad en la nube (0036)', () => {
  it('la vía viaja con save_products_via; sin la 0036 se guarda igual, sin vía', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db);
    const a = await repo.saveProduct(product({ barcode: 'K-V1', name: 'Con vía' }), USER, { via: 'voz' });
    expect(db.calls).toContain('rpc:save_products_via');
    expect(a.audit).toMatchObject({ createdBy: USER, createdVia: 'voz' });
    db.missing.add('save_products_via');
    const b = await repo.saveProduct(product({ barcode: 'K-V2', name: 'Sin la 0036' }), USER, { via: 'voz' });
    expect(b.audit?.createdBy).toBe(USER);
    expect(b.audit?.createdVia).toBeUndefined();
  });

  it('una persona distinta deja su nombre en el último cambio, no en el alta', async () => {
    const db = new FakeCloudDb();
    db.team.push({ id: 'u-luis', display_name: 'Luis' });
    const repo = new SupabaseRepository(db);
    const p = await repo.saveProduct(product({ barcode: 'K-V3', name: 'Cambiado' }), USER);
    db.userId = 'u-luis';
    const q = await repo.saveProduct({ ...p, priceCents: 900 }, 'Luis');
    expect(q.audit).toMatchObject({ createdBy: USER, updatedBy: 'Luis' });
    const same = await repo.saveProduct({ ...q }, 'Luis');
    expect(same.audit?.updatedAt).toBe(q.audit?.updatedAt); // sin cambios en la ficha, no se anota cambio
  });
});
