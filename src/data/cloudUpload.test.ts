/**
 * Pruebas de la carga a la nube (bloque 177), sin red: el estado sale de un `LocalRepository` real, el destino es la
 * base falsa (`testing/fakeCloudDb.ts` + `fakeCloudImport.ts`) y el puerto de subida es el de verdad
 * (`cloudUploadPort.ts` sobre `SupabaseRepository`). Cubre orden, historia fiel, idempotencia, por partes con avance,
 * reapuntado de ids, errores por fila, caída de la conexión, que no sea el dueño y el respaldo `.json`.
 */
import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup } from './backup';
import {
  cloudUuid, IdMaps, planUpload, productRows, runUpload, saleRows, summaryText, UPLOAD_STAGES,
  type ImportKind, type UploadPort, type UploadProgress, type UploadSource,
} from './cloudUpload';
import { makeCloudUploadPort, parseImportResult } from './cloudUploadPort';
import { LocalRepository, MemoryStore } from './localRepository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const USER = 'Dueña';
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Un negocio de verdad armado con el backend local: proveedor, productos, ingreso, ventas, devolución, turno, fiado… */
async function localBusiness() {
  const local = new LocalRepository(new MemoryStore());
  const prov = await local.saveSupplier({ name: 'Distribuidora Sur', phone: '999 888 777' }, USER);
  const a = await local.saveProduct({ barcode: 'U-001', name: 'Gaseosa 500 ml', priceCents: 350, costCents: 200, unit: 'und', active: true, stock: 20, supplierId: prov.id, minStock: 5,
    wholesale: [{ minQty: 6, priceCents: 300 }], altBarcodes: ['U-001-B'] }, USER);
  const b = await local.saveProduct({ barcode: 'U-002', name: 'Galleta', priceCents: 100, unit: 'und', active: true, stock: 50 }, USER);
  const kg = await local.saveProduct({ barcode: 'U-KG', name: 'Arroz suelto', priceCents: 400, unit: 'kg', active: true, stock: 30, plu: '0101' }, USER);
  await local.saveProduct({ barcode: 'U-COMBO', name: 'Combo', priceCents: 400, unit: 'und', active: true, stock: 0, combo: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }] }, USER);
  await local.setProductPhoto(a.id, PHOTO, USER);
  await local.savePromotion({ productId: b.id, kind: 'nxm', n: 3, m: 2, active: true }, USER);
  await local.openShift({ openingFloatCents: 5000, user: USER });
  await local.registerReceipt({ lines: [{ productId: b.id, quantity: 10, expiresOn: '2027-06-30' }], supplier: 'Distribuidora Sur', document: 'F001-1', user: USER });
  const s1 = await local.registerSale({ cashier: USER, customer: null, lines: [{ productId: a.id, quantity: 5 }, { productId: kg.id, quantity: 1.5 }],
    payments: [{ method: 'efectivo', amountCents: 2350, receivedCents: 2400, changeCents: 50 }] });
  const s2 = await local.registerSale({ cashier: USER, customer: { docType: 'DNI', docNumber: '12345678', name: 'Rosa Quispe' }, lines: [{ productId: b.id, quantity: 2 }],
    payments: [{ method: 'fiado', amountCents: 200 }] });
  const s3 = await local.registerSale({ cashier: USER, customer: null, lines: [{ productId: b.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: 100, reference: 'Y1' }] });
  await local.returnItems({ saleId: s1.id, lines: [{ productId: a.id, quantity: 1 }], reason: 'Roto', refundMethod: 'efectivo', user: USER });
  await local.voidSale(s3.id, 'Error de cobro', USER);
  await local.saveProduct({ ...(await local.findProductByBarcode('U-001'))!, priceCents: 380 }, USER); // después de vender: un cambio de precio con historial
  await local.registerCashMove({ direction: 'out', amountCents: 500, reason: 'Compra menor', user: USER });
  await local.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 100, method: 'efectivo', user: USER });
  await local.closeShift({ countedCents: 7500, note: 'Faltó cambio', user: USER });
  await local.registerWaste({ productId: b.id, quantity: 2, reason: 'vencido', user: USER });
  const draft = await local.savePurchaseDraft({
    type: 'factura', supplierRuc: '20100070970', supplierName: 'Distribuidora Sur', supplierId: prov.id, number: 'F001-77', issuedOn: '2026-12-01', condition: 'credito', dueOn: '2027-01-01',
    baseCents: 2000, igvCents: 360, totalCents: 2360, linesIncludeIgv: false, lines: [{ productId: b.id, quantity: 20, unitCostCents: 100 }],
  }, USER);
  await local.setPurchaseDocPhoto(draft.id, PHOTO, USER);
  await local.applyPurchaseDoc({ id: draft.id, user: USER });
  await local.openShift({ openingFloatCents: 1000, user: USER });
  await local.registerSupplierPayment({ docId: draft.id, amountCents: 500, method: 'efectivo', user: USER });
  return { local, a, b, s1, s2, s3, prov, draft };
}

function sourceOf(local: LocalRepository): UploadSource {
  return { ...local.exportState(), photos: local.exportPhotos(), purchasePhotos: local.exportPurchasePhotos() };
}

function cloud() {
  const db = new FakeCloudDb();
  const repo = new SupabaseRepository(db);
  const port = makeCloudUploadPort(async () => db, repo);
  return { db, repo, port };
}

describe('Subir mis datos a la nube: lógica de carga', () => {
  it('sube todo en el orden de las dependencias y todo queda en la nube', async () => {
    const { local, a, s1 } = await localBusiness();
    const { db, port } = cloud();
    const order: string[] = [];
    const spy: UploadPort = { ...port, importRows: async (k, rows) => { if (!order.includes(k)) order.push(k); return port.importRows(k, rows); } };
    const sum = await runUpload(sourceOf(local), spy);
    expect(sum.failed).toBe(0);
    expect(sum.stopped).toBeUndefined();
    expect(order).toEqual(['suppliers', 'customers', 'products', 'combos', 'price_changes', 'promotions', 'shifts', 'cash_moves', 'sales', 'purchase_docs', 'movements', 'supplier_payments', 'credit_payments']);
    // El orden de las etapas mostradas sigue el de UPLOAD_STAGES.
    expect(sum.kinds.map((k) => k.kind)).toEqual(UPLOAD_STAGES.map((s) => s.kind).filter((k) => sum.kinds.some((x) => x.kind === k)));
    const kinds = Object.fromEntries(sum.kinds.map((k) => [k.kind, k]));
    expect(kinds.products.uploaded).toBe(local.exportState().products.length);
    expect(kinds.sales.uploaded).toBe(3);
    expect(kinds.purchase_docs.uploaded).toBe(1);
    expect(kinds.product_photos.uploaded).toBe(1);
    expect(kinds.purchase_doc_photos.uploaded).toBe(1);
    expect(db.tables.products).toHaveLength(local.exportState().products.length);
    expect(db.tables.sales).toHaveLength(3);
    expect(db.tables.product_codes.map((c) => c.code)).toEqual(['U-001-B']);
    expect(db.tables.wholesale_tiers).toHaveLength(1);
    expect(db.tables.combo_items).toHaveLength(2);
    expect(db.tables.cash_shifts).toHaveLength(2);
    expect(db.tables.supplier_payments).toHaveLength(1);
    expect(db.tables.credit_payments).toHaveLength(1);
    expect(db.tables.purchase_docs[0].photo_path).toMatch(new RegExp(`^${db.tables.purchase_docs[0].id}/foto-`));
    expect(db.tables.products.find((p) => p.id === a.id)?.photo_path).toBeTruthy();
    expect(db.tables.sales.some((s) => s.id === s1.id)).toBe(true);
  });

  it('las ventas de antes llevan sus precios, costos, fecha y número, y no mueven el stock', async () => {
    const { local, a, s1 } = await localBusiness();
    const { db, port } = cloud();
    await runUpload(sourceOf(local), port);
    // Después de la carga el precio de hoy es otro (380) pero la venta conserva el de entonces (350).
    const line = db.tables.sale_items.find((i) => i.sale_id === s1.id && i.product_id === a.id)!;
    expect(line).toMatchObject({ unit_price_cents: 350, quantity: 5, line_total_cents: 1750, unit_cost_cents: 200 });
    const row = db.tables.sales.find((s) => s.id === s1.id)!;
    expect(row).toMatchObject({ number: s1.number, created_at: s1.createdAt, cashier_name: USER, total_cents: s1.totalCents, status: 'completed' });
    expect(row.merged_from_number).toBeNull();
    // El stock llega tal cual lo tenía el equipo, y el kardex sube como historia sin tocarlo.
    const stockLocal = Object.fromEntries(local.exportState().products.map((p) => [cloudUuid(p.id), p.stock]));
    for (const p of db.tables.products) expect(p.stock).toBe(db.tables.combo_items.some((c) => c.combo_id === p.id) ? 0 : stockLocal[p.id as string]);
    expect(db.tables.stock_movements).toHaveLength(local.exportState().movements.length);
    // Devolución, anulación, pagos y fiado.
    expect(db.tables.sale_returns).toHaveLength(1);
    expect(db.tables.sales.filter((s) => s.status === 'voided')).toHaveLength(1);
    expect(db.tables.payments.map((p) => p.method).sort()).toEqual(['efectivo', 'fiado', 'yape']);
    expect(db.tables.sales.find((s) => s.customer_id)).toBeTruthy();
  });

  it('repetir la carga no duplica nada: todo sale como «ya estaba»', async () => {
    const { local } = await localBusiness();
    const { db, port } = cloud();
    const first = await runUpload(sourceOf(local), port);
    const counts = Object.fromEntries(Object.entries(db.tables).map(([t, rows]) => [t, rows.length]));
    const second = await runUpload(sourceOf(local), port);
    expect(second.failed).toBe(0);
    expect(second.uploaded).toBe(first.kinds.filter((k) => k.kind === 'settings').length ? 1 : 0); // solo la configuración se guarda otra vez
    const sk = Object.fromEntries(second.kinds.map((k) => [k.kind, k]));
    expect(sk.products.skipped).toBe(local.exportState().products.length);
    expect(sk.sales.skipped).toBe(3);
    expect(sk.movements.skipped).toBe(local.exportState().movements.length);
    expect(sk.product_photos.skipped).toBe(1);
    expect(Object.fromEntries(Object.entries(db.tables).map(([t, rows]) => [t, rows.length]))).toEqual(counts);
  });

  it('sube por partes y avisa el avance de cada una', async () => {
    const { local } = await localBusiness();
    const state = local.exportState();
    // 250 productos de más para ver las tandas de 100.
    const extra = Array.from({ length: 250 }, (_, i) => ({ ...state.products[1], id: cloudUuid(`extra-${i}`), barcode: `EX-${i}`, name: `Extra ${i}` }));
    const src: UploadSource = { ...sourceOf(local), products: [...state.products, ...extra], movements: [], sales: [], purchaseDocs: [], supplierPayments: [] };
    const { db, port } = cloud();
    const progress: UploadProgress[] = [];
    const sum = await runUpload(src, port, { onProgress: (p) => progress.push(p) });
    expect(sum.failed).toBe(0);
    expect(db.imports.batches.products).toBe(Math.ceil(src.products.length / 100));
    expect(db.tables.products).toHaveLength(src.products.length);
    const prod = progress.filter((p) => p.kind === 'products');
    expect(prod.map((p) => p.done)).toEqual([0, 100, 200, src.products.length].filter((n, i, all) => i === 0 || n > all[i - 1]).slice(0, Math.ceil(src.products.length / 100) + 1));
    expect(prod.every((p) => p.total === src.products.length)).toBe(true);
    // El avance total nunca baja y termina completo.
    for (let i = 1; i < progress.length; i++) expect(progress[i].overallDone).toBeGreaterThanOrEqual(progress[i - 1].overallDone);
    const last = progress[progress.length - 1];
    expect(last.overallDone).toBe(last.overallTotal);
  });

  it('lo que ya está en la nube con otro id se reapunta (proveedor por nombre, producto por código)', async () => {
    const { local, a, b } = await localBusiness();
    const { db, port, repo } = cloud();
    const prov = await repo.saveSupplier({ name: 'distribuidora  sur' }, USER);
    const existing = await repo.saveProduct({ barcode: 'U-001', name: 'Gaseosa ya cargada', priceCents: 360, unit: 'und', active: true, stock: 4 }, USER);
    const sum = await runUpload(sourceOf(local), port);
    const kinds = Object.fromEntries(sum.kinds.map((k) => [k.kind, k]));
    expect(kinds.suppliers.skipped).toBe(1);
    expect(kinds.products.uploaded).toBe(local.exportState().products.length - 1);
    expect(kinds.products.skipped).toBe(1);
    expect(db.tables.suppliers).toHaveLength(1);
    expect(db.tables.products.filter((p) => p.barcode === 'U-001')).toHaveLength(1);
    expect(db.tables.products.find((p) => p.id === existing.id)?.price_cents).toBe(360); // lo de la nube no se pisa
    // Las ventas y el kardex del producto repetido apuntan al de la nube; el proveedor de la factura también.
    expect(db.tables.sale_items.filter((i) => i.product_id === a.id)).toHaveLength(0);
    expect(db.tables.sale_items.filter((i) => i.product_id === existing.id).length).toBeGreaterThan(0);
    expect(db.tables.purchase_docs[0].supplier_id).toBe(prov.id);
    expect(db.tables.products.find((p) => p.id === b.id)?.supplier_id ?? null).toBeNull();
    expect(sum.failed).toBe(0);
  });

  it('una fila mala va al resumen con su error y no frena a las demás', async () => {
    const { local, s2 } = await localBusiness();
    const { db, port } = cloud();
    db.imports.poison.add(s2.id);
    const sum = await runUpload(sourceOf(local), port);
    const sales = sum.kinds.find((k) => k.kind === 'sales')!;
    expect(sales).toMatchObject({ total: 3, uploaded: 2, failed: 1 });
    expect(sales.errors).toEqual([{ id: s2.id, message: 'fila rechazada por la prueba' }]);
    expect(sum.failed).toBeGreaterThanOrEqual(1);
    expect(db.tables.sales.some((s) => s.id === s2.id)).toBe(false);
    // Corregido el problema, repetir sube solo lo que faltó.
    db.imports.poison.clear();
    const again = await runUpload(sourceOf(local), port);
    const sales2 = again.kinds.find((k) => k.kind === 'sales')!;
    expect(sales2).toMatchObject({ uploaded: 1, skipped: 2, failed: 0 });
    expect(db.tables.sales).toHaveLength(3);
  });

  it('si la conexión se cae se detiene con un aviso, y al volver continúa sin duplicar', async () => {
    const { local } = await localBusiness();
    const { db, port } = cloud();
    let calls = 0;
    const flaky: UploadPort = {
      ...port,
      importRows: async (k, rows) => {
        calls++;
        if (calls >= 3 && calls <= 5) throw new Error('Sin conexión con la nube');
        return port.importRows(k, rows);
      },
    };
    const sum = await runUpload(sourceOf(local), flaky, { chunkSize: 1 });
    expect(sum.stopped).toMatch(/Sin conexión con la nube/);
    expect(sum.failed).toBeGreaterThanOrEqual(3);
    const partial = db.tables.products.length + db.tables.suppliers.length;
    expect(partial).toBeLessThan(local.exportState().products.length + 1);
    const done = await runUpload(sourceOf(local), port);
    expect(done.failed).toBe(0);
    expect(done.stopped).toBeUndefined();
    expect(db.tables.products).toHaveLength(local.exportState().products.length);
    expect(db.tables.sales).toHaveLength(3);
    expect(new Set(db.tables.stock_movements.map((m) => m.id)).size).toBe(db.tables.stock_movements.length);
  });

  it('sin internet de verdad: lo que falla queda en el resumen en español', async () => {
    const { local } = await localBusiness();
    const { db, port } = cloud();
    db.offline = true;
    const sum = await runUpload(sourceOf(local), port);
    expect(sum.stopped).toMatch(/nube no respondió/);
    expect(sum.uploaded).toBe(0);
    expect(summaryText(sum)).toMatch(/Se detuvo/);
  });

  it('quien no es el dueño no sube nada y se le dice por qué', async () => {
    const { local } = await localBusiness();
    const { db, port } = cloud();
    db.imports.owner = false;
    const sum = await runUpload(sourceOf(local), port, { includeSettings: false });
    expect(sum.uploaded).toBe(0);
    expect(sum.stopped).toMatch(/Solo el dueño/);
    expect(db.tables.products).toHaveLength(0);
  });

  it('«Detener» corta entre tandas y deja lo hecho', async () => {
    const { local } = await localBusiness();
    const { db, port } = cloud();
    let stop = false;
    const sum = await runUpload(sourceOf(local), port, { shouldStop: () => stop, onProgress: (p) => { if (p.kind === 'products' && p.done > 0) stop = true; } });
    expect(sum.stopped).toBe('Detenida por quien la inició');
    expect(db.tables.sales).toHaveLength(0);
    expect(db.tables.products).toHaveLength(local.exportState().products.length);
  });

  it('sin configuración si no se pide, y las teclas rápidas usan los ids de la nube', async () => {
    const { local, a } = await localBusiness();
    const src = sourceOf(local);
    src.settings = { ...src.settings, businessName: 'Bodega Mía', quickKeys: [{ productId: a.id, label: 'Gaseosa' }] };
    const none = cloud();
    const s1 = await runUpload(src, none.port, { includeSettings: false });
    expect(s1.kinds.some((k) => k.kind === 'settings' || k.kind === 'quick_keys')).toBe(false);
    expect(none.db.tables.settings[0].business_name).toBe('Mi Tienda');
    const full = cloud();
    const s2 = await runUpload(src, full.port);
    expect(s2.kinds.find((k) => k.kind === 'settings')).toMatchObject({ uploaded: 1 });
    expect(full.db.tables.settings[0].business_name).toBe('Bodega Mía');
    expect(full.db.tables.quick_keys).toEqual([{ position: 1, product_id: a.id, label: 'Gaseosa' }]);
  });

  it('también sube un respaldo .json (con sus fotos) en vez del estado local', async () => {
    const { local } = await localBusiness();
    const text = JSON.stringify(makeBackup(local.exportState(), new Date(), local.exportPhotos(), local.exportPurchasePhotos()));
    const res = readBackup(text, null);
    if ('error' in res) throw new Error(res.error);
    const { db, port } = cloud();
    const sum = await runUpload({ ...res.state, photos: res.photos, purchasePhotos: res.purchasePhotos }, port);
    expect(sum.failed).toBe(0);
    expect(db.tables.products).toHaveLength(local.exportState().products.length);
    expect(db.tables.sales).toHaveLength(3);
    expect(sum.kinds.find((k) => k.kind === 'product_photos')?.uploaded).toBe(1);
    expect(sum.kinds.find((k) => k.kind === 'purchase_doc_photos')?.uploaded).toBe(1);
  });

  it('el plan cuenta lo que se subirá (para confirmar antes) y lo vacío no aparece', async () => {
    const { local } = await localBusiness();
    const plan = planUpload(sourceOf(local));
    const by = Object.fromEntries(plan.map((p) => [p.kind, p.total]));
    expect(by).toMatchObject({ settings: 1, suppliers: 1, customers: 1, products: local.exportState().products.length, combos: 1, sales: 3, purchase_docs: 1, product_photos: 1, purchase_doc_photos: 1 });
    expect(planUpload({ ...sourceOf(local), sales: [], movements: [] }).some((p) => p.kind === 'sales')).toBe(false);
    expect(planUpload(sourceOf(local), { includeSettings: false }).some((p) => p.kind === 'settings')).toBe(false);
  });
});

describe('Subir mis datos a la nube: filas y ids', () => {
  it('cloudUuid deja un uuid igual y convierte otro id siempre en el mismo uuid válido', () => {
    const u = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
    expect(cloudUuid(u)).toBe(u.toLowerCase());
    const x = cloudUuid('p-1');
    expect(x).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(cloudUuid('p-1')).toBe(x);
    expect(cloudUuid('p-2')).not.toBe(x);
  });

  it('un producto de un combo sube con stock 0 y las ventas citan los ids ya reapuntados', async () => {
    const { local, a } = await localBusiness();
    const src = sourceOf(local);
    const rows = productRows(src, new IdMaps());
    expect(rows.find((r) => r.barcode === 'U-COMBO')?.stock).toBe(0);
    const maps = new IdMaps();
    maps.add('products', { [cloudUuid(a.id)]: '11111111-1111-4111-8111-111111111111' });
    const lines = saleRows(src, maps).flatMap((s) => (s.lines as { product_id: string }[]).map((l) => l.product_id));
    expect(lines).toContain('11111111-1111-4111-8111-111111111111');
    expect(lines).not.toContain(a.id);
  });

  it('parseImportResult revisa la forma de lo que responde la nube', () => {
    expect(parseImportResult({ uploaded: 2, skipped: 1, mapped: { a: 'b', c: 3 }, errors: [{ id: 'x', message: 'mal' }, 'raro'] }))
      .toEqual({ uploaded: 2, skipped: 1, mapped: { a: 'b' }, errors: [{ id: 'x', message: 'mal' }] });
    expect(() => parseImportResult(null)).toThrow(/0027/);
  });

  it('el resumen en texto lista subidos, ya estaban y con error por tipo', () => {
    const t = summaryText({
      uploaded: 5, skipped: 2, failed: 1,
      kinds: [{ kind: 'products', label: 'Productos', total: 8, uploaded: 5, skipped: 2, failed: 1, errors: [{ id: 'p', message: 'mal' }] }],
    });
    expect(t).toMatch(/Terminó con errores/);
    expect(t).toContain('Productos: 5 subidos, 2 ya estaban, 1 con error');
    expect(UPLOAD_STAGES.map((s) => s.kind)).toContain('purchase_doc_photos');
    const kinds: ImportKind[] = ['suppliers'];
    expect(kinds).toHaveLength(1);
  });
});
