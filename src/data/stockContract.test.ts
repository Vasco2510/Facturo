/**
 * Pruebas de contrato del inventario y las compras (bloque 176): el mismo juego corre contra `LocalRepository` y contra
 * `SupabaseRepository` con la base falsa (`testing/fakeCloudDb.ts` + `fakeCloudStock.ts`, sin red). Cubre recepción con
 * vencimiento, ajustes, mermas, devoluciones a proveedor, conteo por categoría, kardex, cambio de precios en lote,
 * importar que crea y actualiza, comprobantes de compra (borrador, foto, aplicar, anular) y pagos a proveedores.
 * Al final, que en `SupabaseRepository` no quede nada «todavía no disponible».
 */
import { describe, expect, it } from 'vitest';
import { parseProductCsv } from '../domain/csvImport';
import type { ImportAccess } from '../domain/importPlan';
import { LocalRepository, MemoryStore } from './localRepository';
import { PosError, type PosRepository, type ProductInput } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const NOW = () => new Date('2026-12-17T15:00:00Z');

interface Harness {
  name: string;
  make(): PosRepository;
}

const harnesses: Harness[] = [
  { name: 'LocalRepository', make: () => new LocalRepository(new MemoryStore(), { now: NOW }) },
  { name: 'SupabaseRepository (base falsa)', make: () => new SupabaseRepository(new FakeCloudDb(), { now: NOW }) },
];

const USER = 'Dueña';
const RUC = '20100000009';
const ALL: ImportAccess = { prices: true, stock: true, receive: true };
const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';
/** formatPEN usa espacio duro después de «S/». */
const plain = (x: string) => x.replace(/ /g, ' ');

const product = (over: Partial<ProductInput> = {}): ProductInput => ({
  barcode: 'S-001', name: 'Arroz Contrato', priceCents: 400, unit: 'und', active: true, stock: 10, category: 'Abarrotes', costCents: 300, ...over,
});

async function rejects(p: Promise<unknown>, text: RegExp | string) {
  await expect(p).rejects.toBeInstanceOf(PosError);
  await expect(p).rejects.toThrow(text);
}

const stockOf = async (repo: PosRepository, id: string) => (await repo.listProducts()).find((p) => p.id === id)?.stock;

describe.each(harnesses)('Contrato del inventario y las compras: $name', (h) => {
  it('recepción con proveedor, documento y vencimiento; queda en el kardex', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product({ stock: 0 }), USER);
    const b = await repo.saveProduct(product({ barcode: 'S-002', name: 'Azúcar Contrato', stock: 0 }), USER);
    const ms = await repo.registerReceipt({ lines: [{ productId: b.id, quantity: 4 }, { productId: a.id, quantity: 6, expiresOn: '2027-03-01' }], supplier: ' Distribuidora ', document: 'F001-1', user: USER });
    expect(ms.map((m) => [m.productId, m.type, m.quantity, m.stockAfter])).toEqual([[b.id, 'purchase', 4, 4], [a.id, 'purchase', 6, 6]]);
    expect(ms[1]).toMatchObject({ expiresOn: '2027-03-01', note: 'Recepción · Distribuidora · doc. F001-1', receipt: { supplier: 'Distribuidora', document: 'F001-1' } });
    expect(ms[0].expiresOn).toBeUndefined();
    expect(ms[0].receipt?.id).toBe(ms[1].receipt?.id);
    expect(await stockOf(repo, a.id)).toBe(6);
    const kardex = await repo.listMovements(a.id);
    expect(kardex[0]).toMatchObject({ id: ms[1].id, expiresOn: '2027-03-01' });
    await rejects(repo.registerReceipt({ lines: [], user: USER }), 'La hoja de recepción está vacía');
    await rejects(repo.registerReceipt({ lines: [{ productId: a.id, quantity: 0 }], user: USER }), 'Las cantidades deben ser mayores a 0');
    await rejects(repo.registerReceipt({ lines: [{ productId: a.id, quantity: 1, expiresOn: '2027-13-01' }], user: USER }), 'Fecha de vencimiento inválida');
  });

  it('ajuste e ingreso a mano; el kardex va del más nuevo al más antiguo', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product(), USER);
    const adj = await repo.addStockMovement({ productId: a.id, type: 'adjustment', quantity: -2, note: 'Conteo físico', user: USER });
    expect(adj).toMatchObject({ productId: a.id, type: 'adjustment', quantity: -2, stockAfter: 8, note: 'Conteo físico' });
    const inn = await repo.addStockMovement({ productId: a.id, type: 'purchase', quantity: 5, note: 'Ingreso de mercadería', user: USER });
    expect(inn.stockAfter).toBe(13);
    await rejects(repo.addStockMovement({ productId: a.id, type: 'purchase', quantity: -1, user: USER }), 'Un ingreso debe ser positivo');
    await rejects(repo.addStockMovement({ productId: a.id, type: 'adjustment', quantity: 0, note: 'x', user: USER }), 'Cantidad inválida');
    await rejects(repo.addStockMovement({ productId: '00000000-0000-4000-8000-0000000000aa', type: 'purchase', quantity: 1, user: USER }), 'Producto no encontrado');
    const kardex = await repo.listMovements(a.id);
    expect(kardex.map((m) => [m.type, m.quantity])).toEqual([['purchase', 5], ['adjustment', -2], ['purchase', 10]]);
    expect(kardex[2].note).toBe('Stock inicial');
    expect(await repo.listMovements(a.id, 1)).toHaveLength(1);
    expect((await repo.listMovements()).length).toBe(3);
  });

  it('merma con motivo y el costo de ese momento', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product(), USER);
    const m = await repo.registerWaste({ productId: a.id, quantity: 2, reason: 'roto', note: 'se cayó', user: USER });
    expect(m).toMatchObject({ type: 'adjustment', quantity: -2, stockAfter: 8, note: 'Merma: roto o dañado · se cayó', waste: { reason: 'roto', unitCostCents: 300 } });
    await rejects(repo.registerWaste({ productId: a.id, quantity: 1, reason: 'otro', user: USER }), /qué pasó/);
    await rejects(repo.registerWaste({ productId: a.id, quantity: 1.5, reason: 'roto', user: USER }), /enteras|entero/);
  });

  it('devolución a proveedor: baja el stock con el costo de ese momento', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product(), USER);
    const b = await repo.saveProduct(product({ barcode: 'S-002', name: 'Azúcar Contrato', stock: 4, costCents: undefined }), USER);
    await rejects(repo.returnToSupplier({ lines: [{ productId: a.id, quantity: 11 }], supplier: 'Lácteos SAC', reason: 'vencido', user: USER }), /Solo hay 10/);
    const ms = await repo.returnToSupplier({ lines: [{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }], supplier: ' Lácteos SAC ', document: 'NC-7', reason: 'vencido', user: USER });
    expect(ms.map((m) => [m.productId, m.quantity, m.stockAfter])).toEqual([[a.id, -3, 7], [b.id, -1, 3]]);
    expect(ms[0].note).toBe('Devolución a proveedor · Lácteos SAC · doc. NC-7 · vencido');
    expect(ms[0].supplierReturn).toMatchObject({ supplier: 'Lácteos SAC', document: 'NC-7', reason: 'vencido', unitCostCents: 300 });
    expect(ms[1].supplierReturn?.unitCostCents).toBeUndefined();
    expect(ms[0].supplierReturn?.id).toBe(ms[1].supplierReturn?.id);
  });

  it('conteo por categoría: ajusta solo las diferencias de lo contado', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product({ category: 'Bebidas' }), USER);
    const b = await repo.saveProduct(product({ barcode: 'S-002', name: 'Agua Contrato', category: 'Bebidas', stock: 5 }), USER);
    const c = await repo.saveProduct(product({ barcode: 'S-003', name: 'Fideo Contrato', category: 'Abarrotes', stock: 5 }), USER);
    const plan = await repo.applyCategoryCount({ category: 'bebidas', entries: [{ productId: a.id, counted: 8, systemSeen: 10 }, { productId: b.id, counted: 5 }], reason: 'Inventario mensual', user: USER });
    expect(plan).toMatchObject({ counted: 2, withDiff: 1, missingUnits: 2 });
    expect(await stockOf(repo, a.id)).toBe(8);
    expect(await stockOf(repo, c.id)).toBe(5);
    expect((await repo.listMovements(a.id))[0]).toMatchObject({ type: 'adjustment', quantity: -2, note: 'Conteo de bebidas: Inventario mensual' });
    await rejects(repo.applyCategoryCount({ category: 'Bebidas', entries: [{ productId: a.id, counted: 8 }], reason: 'otra vez', user: USER }), 'Todo lo contado coincide con el sistema');
    await rejects(repo.applyCategoryCount({ category: 'Bebidas', entries: [{ productId: a.id, counted: 1 }], reason: 'x', user: USER }), 'Escribe el motivo del conteo');
  });

  it('cambio de precios en lote con historial; sin cambios o con conflicto, avisa', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product({ category: 'Bebidas', priceCents: 1000 }), USER);
    const b = await repo.saveProduct(product({ barcode: 'S-002', name: 'Agua Contrato', category: 'Bebidas', priceCents: 300, wholesale: [{ minQty: 6, priceCents: 320 }] }), USER).catch(() => null);
    const plan = await repo.applyBulkPrices({ scope: { kind: 'category', category: 'Bebidas' }, mode: 'percent', value: 10 }, USER);
    expect(plan.apply.map((r) => [r.productId, r.oldCents, r.newCents])).toEqual([[a.id, 1000, 1100]]);
    expect(b).toBeNull(); // un precio por mayor mayor que el normal no se acepta
    expect((await repo.listProducts()).find((p) => p.id === a.id)?.priceCents).toBe(1100);
    expect((await repo.listPriceChanges(a.id)).map((c) => [c.oldPriceCents, c.newPriceCents])).toEqual([[1000, 1100]]);
    await rejects(repo.applyBulkPrices({ scope: { kind: 'category', category: 'Nada' }, mode: 'amount', value: 10 }, USER), 'Ningún precio cambia con ese ajuste');
    await rejects(repo.applyBulkPrices({ scope: { kind: 'all' }, mode: 'percent', value: 0 }, USER), 'Escribe cuánto sube o baja');
  });

  it('importar que crea y actualiza: precio con historial, stock contado como ajuste, nuevo con su stock; todo o nada', async () => {
    const repo = h.make();
    const leche = await repo.saveProduct(product({ barcode: '7750000000011', name: 'Leche', priceCents: 450, stock: 10, category: undefined }), USER);
    const pan = await repo.saveProduct(product({ barcode: '7750000000028', name: 'Pan', priceCents: 50, stock: 30, category: undefined }), USER);
    const parsed = parseProductCsv('codigo;nombre;precio;stock;categoria\n7750000000011;Leche;4.90;7;Lácteos\n7750000000028;;;30;\n999;Fideo;2.50;12;Abarrotes\n');
    if ('error' in parsed) throw new Error(parsed.error);
    const done = await repo.applyImport({ rows: parsed.rows, mode: 'conteo', access: ALL, user: USER });
    expect(done.counts).toEqual({ nuevo: 1, cambia: 1, igual: 1, error: 0 });
    const products = await repo.listProducts();
    expect(products.find((p) => p.id === leche.id)).toMatchObject({ priceCents: 490, stock: 7, category: 'Lácteos' });
    expect(products.find((p) => p.id === pan.id)).toMatchObject({ priceCents: 50, stock: 30 });
    const fideo = products.find((p) => p.barcode === '999');
    expect(fideo).toMatchObject({ name: 'Fideo', priceCents: 250, stock: 12, category: 'Abarrotes', unit: 'und', active: true });
    expect((await repo.listPriceChanges(leche.id)).map((c) => [c.oldPriceCents, c.newPriceCents])).toEqual([[450, 490]]);
    expect((await repo.listMovements(leche.id)).filter((m) => m.type === 'adjustment').map((m) => [m.quantity, m.stockAfter, m.note])).toEqual([[-3, 7, 'Importación: es lo que hay']]);
    expect((await repo.listMovements(fideo!.id)).map((m) => [m.type, m.quantity, m.note])).toEqual([['purchase', 12, 'Stock inicial (importación)']]);
    // Con un error en una fila no se guarda nada.
    const bad = parseProductCsv('codigo;nombre;precio\n7750000000011;Leche;-1\n555;Nuevo;1.00\n');
    if ('error' in bad) throw new Error(bad.error);
    await expect(repo.applyImport({ rows: bad.rows, mode: 'conteo', access: ALL, user: USER })).rejects.toBeInstanceOf(PosError);
    expect((await repo.listProducts()).some((p) => p.barcode === '555')).toBe(false);
  });

  it('comprobante de compra: borrador con foto, aplicar con costos, no dos veces, anular revierte el stock', async () => {
    const repo = h.make();
    const p1 = await repo.saveProduct(product({ stock: 0, costCents: 90 }), USER);
    const p2 = await repo.saveProduct(product({ barcode: 'S-002', name: 'Azúcar Contrato', stock: 2, costCents: 200 }), USER);
    const d = await repo.savePurchaseDraft({ type: 'factura', supplierRuc: RUC, supplierName: ' Distribuidora  SAC ', number: 'f001 - 0007', issuedOn: '2026-12-15', lines: [{ productId: p1.id, quantity: 10, unitCostCents: 100 }] }, USER);
    expect(d).toMatchObject({ status: 'borrador', supplierName: 'Distribuidora SAC', number: 'F001-7', hasPhoto: false, linesIncludeIgv: false });
    // Editar el borrador: montos y otra línea.
    const edited = await repo.savePurchaseDraft({ id: d.id, type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-7', issuedOn: '2026-12-15',
      baseCents: 2000, igvCents: 360, totalCents: 2360, lines: [{ productId: p1.id, quantity: 10, unitCostCents: 100 }, { productId: p2.id, quantity: 4, unitCostCents: 250 }] }, USER);
    expect(edited.lines).toHaveLength(2);
    expect(edited.id).toBe(d.id);
    await repo.setPurchaseDocPhoto(d.id, PHOTO, USER);
    expect(await repo.getPurchaseDocPhoto(d.id)).toBe(PHOTO);
    expect((await repo.getPurchaseDoc(d.id))?.hasPhoto).toBe(true);
    await rejects(repo.setPurchaseDocPhoto(d.id, 'no es foto', USER), 'La foto no es válida');
    expect((await repo.listPurchaseDocs()).map((x) => x.id)).toEqual([d.id]);

    const applied = await repo.applyPurchaseDoc({ id: d.id, updateCosts: [p1.id], user: USER });
    expect(applied.status).toBe('aplicado');
    expect(applied.applied?.movementIds).toHaveLength(2);
    expect(await stockOf(repo, p1.id)).toBe(10);
    expect(await stockOf(repo, p2.id)).toBe(6);
    const products = await repo.listProducts();
    expect(products.find((p) => p.id === p1.id)?.costCents).toBe(118);
    expect(products.find((p) => p.id === p2.id)?.costCents).toBe(200);
    const moves = (await repo.listMovements()).filter((m) => applied.applied!.movementIds.includes(m.id));
    expect(moves.map((m) => m.receipt)).toEqual([
      expect.objectContaining({ supplier: 'Distribuidora SAC', document: 'Factura F001-7', purchaseDocId: d.id }),
      expect.objectContaining({ supplier: 'Distribuidora SAC', document: 'Factura F001-7', purchaseDocId: d.id }),
    ]);
    await rejects(repo.applyPurchaseDoc({ id: d.id, user: USER }), 'no se aplica dos veces');
    await rejects(repo.savePurchaseDraft({ id: d.id, type: 'factura' }, USER), 'no se puede editar');
    await rejects(repo.setPurchaseDocPhoto(d.id, null, USER), 'es su respaldo');
    await rejects(repo.deletePurchaseDraft(d.id, USER), 'un comprobante aplicado se anula');

    await rejects(repo.voidPurchaseDoc({ id: d.id, reason: ' ', user: USER }), 'Indica el motivo');
    const voided = await repo.voidPurchaseDoc({ id: d.id, reason: 'Llegó otra mercadería', user: USER });
    expect(voided).toMatchObject({ status: 'anulado', voided: { reason: 'Llegó otra mercadería' } });
    expect(await stockOf(repo, p1.id)).toBe(0);
    expect(await stockOf(repo, p2.id)).toBe(2);
    expect((await repo.listMovements(p1.id))[0]).toMatchObject({ type: 'adjustment', quantity: -10, note: 'Anulación de Factura F001-7 · Llegó otra mercadería' });
    expect((await repo.listProducts()).find((p) => p.id === p1.id)?.costCents).toBe(118);
    await rejects(repo.voidPurchaseDoc({ id: d.id, reason: 'otra', user: USER }), 'ya está anulado');
  });

  it('no aplica un comprobante con errores; un borrador se descarta con su foto', async () => {
    const repo = h.make();
    const p1 = await repo.saveProduct(product(), USER);
    const d = await repo.savePurchaseDraft({ type: 'factura', supplierName: 'Sin RUC SAC', lines: [{ productId: p1.id, quantity: 1, unitCostCents: 100 }] }, USER);
    await rejects(repo.applyPurchaseDoc({ id: d.id, user: USER }), 'No se puede aplicar: Falta el RUC del proveedor');
    expect(await stockOf(repo, p1.id)).toBe(10);
    await repo.setPurchaseDocPhoto(d.id, PHOTO, USER);
    await repo.deletePurchaseDraft(d.id, USER);
    expect(await repo.getPurchaseDoc(d.id)).toBeNull();
    expect(await repo.listPurchaseDocs()).toEqual([]);
    await rejects(repo.deletePurchaseDraft(d.id, USER), 'Comprobante no encontrado');
    await rejects(repo.savePurchaseDraft({ type: 'factura', supplierRuc: '123' }, USER), 'El RUC tiene 11 dígitos');
  });

  it('bloque 262: la lectura de la factura se guarda con el borrador y se conserva al editarlo sin ella', async () => {
    const repo = h.make();
    const p1 = await repo.saveProduct(product(), USER);
    const read = { supplierName: 'Distribuidora SAC', supplierRuc: RUC, pricesIncludeIgv: true, lines: [{ description: 'ARROZ CONTRATO 1KG', quantity: 2, amountCents: 800 }, { description: 'BOLSA', quantity: 1 }], via: 'IA (prueba)' };
    const d = await repo.savePurchaseDraft({ type: 'factura', supplierRuc: RUC, intake: { read, at: '2026-12-17T15:00:00.000Z', done: [] } }, USER);
    expect(d.intake?.read.lines.map((l) => l.description)).toEqual(['ARROZ CONTRATO 1KG', 'BOLSA']);
    const done = [{ index: 0, state: 'registrado' as const, productId: p1.id }, { index: 1, state: 'omitido' as const }];
    await repo.savePurchaseDraft({ id: d.id, type: 'factura', supplierRuc: RUC, lines: [{ productId: p1.id, quantity: 2, unitCostCents: 400 }], intake: { read, at: '2026-12-17T15:00:00.000Z', done } }, USER);
    expect((await repo.getPurchaseDoc(d.id))?.intake?.done).toEqual(done);
    // La plantilla guarda sin `intake`: la lectura y lo hecho se quedan.
    await repo.savePurchaseDraft({ id: d.id, type: 'factura', supplierRuc: RUC, note: 'revisado', lines: [{ productId: p1.id, quantity: 2, unitCostCents: 400 }] }, USER);
    const again = await repo.getPurchaseDoc(d.id);
    expect(again?.note).toBe('revisado');
    expect(again?.intake?.done).toEqual(done);
    await rejects(repo.savePurchaseDraft({ id: d.id, type: 'factura', intake: { read, at: 'ayer', done: [] } }, USER), 'lectura guardada');
  });

  it('pagos a proveedores: parciales hasta el saldo, en efectivo sale de la caja', async () => {
    const repo = h.make();
    const p1 = await repo.saveProduct(product({ stock: 0 }), USER);
    const d = await repo.savePurchaseDraft({ type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-8', issuedOn: '2026-12-15', condition: 'credito', dueOn: '2026-12-20',
      baseCents: 10000, igvCents: 1800, totalCents: 11800, lines: [{ productId: p1.id, quantity: 10, unitCostCents: 1000 }] }, USER);
    await rejects(repo.registerSupplierPayment({ docId: d.id, amountCents: 100, method: 'yape', user: USER }), 'Primero aplica el comprobante');
    await repo.applyPurchaseDoc({ id: d.id, user: USER });
    const p = await repo.registerSupplierPayment({ docId: d.id, amountCents: 5000, method: 'transferencia', reference: ' OP-99 ', note: 'primera parte', user: USER });
    expect(p).toMatchObject({ docId: d.id, amountCents: 5000, method: 'transferencia', reference: 'OP-99', note: 'primera parte' });
    expect(p.cashMoveId).toBeUndefined();
    await expect(repo.registerSupplierPayment({ docId: d.id, amountCents: 6801, method: 'yape', user: USER }).catch((e: Error) => plain(e.message))).resolves.toMatch(/El saldo es S\/ 68\.00/);
    await rejects(repo.registerSupplierPayment({ docId: d.id, amountCents: 100, method: 'efectivo', user: USER }), /abre un turno/);
    await repo.openShift({ openingFloatCents: 10000, user: USER });
    const cashPay = await repo.registerSupplierPayment({ docId: d.id, amountCents: 6800, method: 'efectivo', user: USER });
    expect(cashPay.cashMoveId).toBeTruthy();
    expect((await repo.listCashMoves()).map((m) => [m.direction, m.amountCents, m.supplierPaymentId])).toEqual([['out', 6800, cashPay.id]]);
    expect((await repo.listSupplierPayments()).map((x) => x.amountCents)).toEqual([5000, 6800]);
    await rejects(repo.registerSupplierPayment({ docId: d.id, amountCents: 100, method: 'yape', user: USER }), 'ya está pagado');
  });
});

describe('SupabaseRepository: lo que viaja a la base', () => {
  it('la recepción manda proveedor, documento y vencimiento; la foto va al bucket purchase-docs con su carpeta', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db, { now: NOW, rand: () => 'abc123' });
    const a = await repo.saveProduct(product({ stock: 0 }), USER);
    const calls: [string, Record<string, unknown>][] = [];
    const rpc = db.rpc.bind(db);
    db.rpc = async (fn, args) => {
      calls.push([fn, args ?? {}]);
      return rpc(fn, args);
    };
    await repo.registerReceipt({ lines: [{ productId: a.id, quantity: 3, expiresOn: '2027-01-31' }], supplier: ' Proveedor ', document: '', user: 'otro' });
    expect(calls.find(([fn]) => fn === 'register_receipt')?.[1]).toEqual({ p_lines: [{ product_id: a.id, quantity: 3, expires_on: '2027-01-31' }], p_supplier: 'Proveedor', p_document: null });
    const d = await repo.savePurchaseDraft({ type: 'boleta', supplierName: 'Bodega' }, USER);
    await repo.setPurchaseDocPhoto(d.id, PHOTO, USER);
    const path = `${d.id}/foto-${NOW().getTime()}-abc123.png`;
    expect(db.files.get(`purchase-docs/${path}`)).toBe(PHOTO);
    expect(calls.find(([fn]) => fn === 'set_purchase_doc_photo')?.[1]).toEqual({ p_id: d.id, p_path: path });
    await repo.deletePurchaseDraft(d.id, USER);
    expect(db.files.has(`purchase-docs/${path}`)).toBe(false);
  });

  it('importar va en una sola llamada (apply_import), con el resumen para la bitácora', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db, { now: NOW });
    await repo.saveProduct(product({ barcode: '7750000000011', name: 'Leche', priceCents: 450 }), USER);
    const parsed = parseProductCsv('codigo;nombre;precio;stock\n7750000000011;Leche;4.90;12\n');
    if ('error' in parsed) throw new Error(parsed.error);
    db.calls = [];
    await repo.applyImport({ rows: parsed.rows, mode: 'llegada', access: ALL, user: USER });
    expect(db.calls.filter((c) => c.startsWith('rpc:') && c !== 'rpc:team_names')).toEqual(['rpc:apply_import']);
    expect((await repo.listActivity()).some((a) => a.kind === 'producto' && a.detail.startsWith('Importó'))).toBe(true);
  });

  it('no queda ninguna parte «todavía no disponible en la nube»', async () => {
    const nodeFs = 'node:fs';
    const fs: { readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    for (const f of ['./supabaseRepository.ts', './cloudDb.ts']) {
      const text = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(text, f).not.toMatch(/notInCloudYet|Todavía no disponible/i);
    }
  });
});
