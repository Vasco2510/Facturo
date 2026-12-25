/**
 * Pruebas de contrato de la caja (bloque 175): el mismo juego corre contra `LocalRepository` y contra
 * `SupabaseRepository` con la base falsa (`testing/fakeCloudDb.ts` + `fakeCloudCash.ts`, sin red). Cubre ventas,
 * anular, devolver, turnos, entradas y salidas de efectivo, fiado y abonos, historial y tope de fiado.
 * Si un backend se porta distinto en dinero, stock o mensajes, falla aquí.
 */
import { describe, expect, it } from 'vitest';
import { OFFLINE_TEXT } from './cloudAuth';
import { MISSING_MIGRATION_TEXT } from './cloudDb';
import { LocalRepository, MemoryStore } from './localRepository';
import { PosError, type PosRepository, type ProductInput } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';
import type { NewSaleInput, Payment } from '../domain/types';

interface Harness {
  name: string;
  make(): PosRepository;
}

const harnesses: Harness[] = [
  { name: 'LocalRepository', make: () => new LocalRepository(new MemoryStore()) },
  { name: 'SupabaseRepository (base falsa)', make: () => new SupabaseRepository(new FakeCloudDb()) },
];

const USER = 'Dueña';
const cash = (cents: number, received = cents): Payment => ({ method: 'efectivo', amountCents: cents, receivedCents: received, changeCents: received - cents });
const DNI = { docType: 'DNI' as const, docNumber: '12345678', name: 'Rosa Quispe' };

const product = (over: Partial<ProductInput> = {}): ProductInput => ({
  barcode: 'C-001', name: 'Gaseosa Contrato', priceCents: 350, unit: 'und', active: true, stock: 10, ...over,
});

const sale = (lines: NewSaleInput['lines'], payments: Payment[], over: Partial<NewSaleInput> = {}): NewSaleInput => ({
  cashier: USER, customer: null, lines, payments, ...over,
});

async function rejects(p: Promise<unknown>, text: RegExp | string) {
  await expect(p).rejects.toBeInstanceOf(PosError);
  await expect(p).rejects.toThrow(text);
}

describe.each(harnesses)('Contrato de la caja: $name', (h) => {
  it('vende en efectivo: totales con IGV, vuelto, stock que baja y cliente sin documento', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product(), USER);
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 2 }], [cash(700, 1000)]));
    expect(s).toMatchObject({ cashier: USER, status: 'completed', customer: null, totalCents: 700, subtotalCents: 593, taxCents: 107 });
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toMatchObject({ productId: p.id, barcode: 'C-001', name: 'Gaseosa Contrato', unitPriceCents: 350, quantity: 2, lineTotalCents: 700 });
    expect(s.payments).toEqual([{ method: 'efectivo', amountCents: 700, receivedCents: 1000, changeCents: 300 }]);
    expect((await repo.findProductByBarcode('C-001'))?.stock).toBe(8);
    expect((await repo.listSales())[0].id).toBe(s.id);
  });

  it('junta líneas repetidas del mismo producto y vende por peso', async () => {
    const repo = h.make();
    const a = await repo.saveProduct(product(), USER);
    const kg = await repo.saveProduct(product({ barcode: 'C-KG', name: 'Arroz suelto', unit: 'kg', priceCents: 400, stock: 20, plu: '0101' }), USER);
    const s = await repo.registerSale(sale([{ productId: a.id, quantity: 1 }, { productId: kg.id, quantity: 1.5 }, { productId: a.id, quantity: 2 }], [cash(1650)]));
    expect(s.lines.map((l) => [l.productId, l.quantity])).toEqual([[a.id, 3], [kg.id, 1.5]]);
    expect(s.totalCents).toBe(1050 + 600);
    expect((await repo.findProductByBarcode('C-KG'))?.stock).toBe(18.5);
    // (Un producto por unidad con cantidad fraccionada: la base lo rechaza; el backend local no lo revisa.)
  });

  // Granel (bloque 151): por monto y por porción el total es exacto y la cantidad sale del catálogo; sin control no mueve stock.
  const cheese = (over: Partial<ProductInput> = {}): ProductInput => ({
    barcode: 'C-QUESO', name: 'Queso fresco', priceCents: 1200, unit: 'kg', active: true, stock: 5, plu: '0202',
    bulk: { byWeight: true, byAmount: true, stockControl: 'exact', portions: [{ id: 'p1', name: 'Lonja', priceCents: 150, grams: 100, pieces: 2 }] },
    ...over,
  });

  it('granel: por monto cobra el monto exacto y por porción el precio de la porción; el stock baja lo estimado', async () => {
    const repo = h.make();
    const q = await repo.saveProduct(cheese(), USER);
    const byAmount = await repo.registerSale(sale([{ productId: q.id, quantity: 99, bulk: { form: 'amount', amountCents: 200 } }], [cash(200)]));
    // La cantidad la calcula el catálogo (200 / 12.00 por kg = 167 g), no la caja.
    expect(byAmount.lines[0]).toMatchObject({ quantity: 0.167, lineTotalCents: 200, unitPriceCents: 1200 });
    expect(byAmount.totalCents).toBe(200);
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(4.833);
    const byPortion = await repo.registerSale(sale([{ productId: q.id, quantity: 1, bulk: { form: 'portion', amountCents: 0, portionId: 'p1', count: 2 } }], [cash(300)]));
    expect(byPortion.lines[0]).toMatchObject({ quantity: 0.2, lineTotalCents: 300 });
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(4.633);
    const byWeight = await repo.registerSale(sale([{ productId: q.id, quantity: 0.5, bulk: { form: 'weight', amountCents: 600 } }], [cash(600)]));
    expect(byWeight.lines[0]).toMatchObject({ quantity: 0.5, lineTotalCents: 600 });
    // Anular devuelve lo que se descontó.
    await repo.voidSale(byAmount.id, 'Se equivocó', USER);
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(4.3);
  });

  it('granel: rechaza formas que el producto no permite, el monto mínimo y porciones que no existen', async () => {
    const repo = h.make();
    const q = await repo.saveProduct(cheese({ bulk: { byWeight: true, byAmount: false, stockControl: 'exact', minAmountCents: 100, portions: [] } }), USER);
    await rejects(repo.registerSale(sale([{ productId: q.id, quantity: 1, bulk: { form: 'amount', amountCents: 200 } }], [cash(200)])), /no se vende por monto/);
    await rejects(repo.registerSale(sale([{ productId: q.id, quantity: 0.05, bulk: { form: 'weight', amountCents: 60 } }], [cash(60)])), /monto mínimo/);
    await rejects(repo.registerSale(sale([{ productId: q.id, quantity: 1, bulk: { form: 'portion', amountCents: 0, portionId: 'zz', count: 1 } }], [cash(100)])), /no tiene esa porción/);
    await rejects(repo.registerSale(sale([{ productId: q.id, quantity: 1, bulk: { form: 'weight', amountCents: 1200 } }, { productId: q.id, quantity: 1 }], [cash(2400)])), /granel repetido/);
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(5);
    expect(await repo.listSales()).toHaveLength(0);
  });

  it('granel sin control de stock: vender, anular y no tener stock no mueven el inventario', async () => {
    const repo = h.make();
    const q = await repo.saveProduct(cheese({ stock: 0, bulk: { byWeight: true, byAmount: true, stockControl: 'none', portions: [] } }), USER);
    const s = await repo.registerSale(sale([{ productId: q.id, quantity: 1, bulk: { form: 'amount', amountCents: 500 } }], [cash(500)]));
    expect(s.lines[0].noStock).toBe(true);
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(0);
    await repo.voidSale(s.id, 'Se equivocó', USER);
    expect((await repo.findProductByBarcode('C-QUESO'))?.stock).toBe(0);
    expect((await repo.listMovements(q.id)).filter((m) => m.type === 'sale' || m.type === 'void')).toEqual([]);
  });

  it('rechaza carrito vacío, cantidad inválida, producto inexistente o desactivado y pagos que no cuadran', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product(), USER);
    await rejects(repo.registerSale(sale([], [cash(100)])), 'El carrito está vacío');
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 0 }], [cash(0)])), 'Cantidad inválida');
    await rejects(repo.registerSale(sale([{ productId: '00000000-0000-4000-8000-0000000000aa', quantity: 1 }], [cash(350)])), /Producto no disponible/);
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(300)])), 'Los pagos no cubren el total exacto');
    await repo.saveProduct({ ...p, active: false }, USER);
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(350)])), /Producto no disponible/);
    // Nada se movió.
    expect((await repo.listProducts()).find((x) => x.id === p.id)?.stock).toBe(10);
    expect(await repo.listSales()).toHaveLength(0);
  });

  it('descuentos: por línea (%) y a toda la venta, con motivo; sin motivo se rechaza', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 1000 }), USER);
    const s = await repo.registerSale(sale(
      [{ productId: p.id, quantity: 2, discount: { kind: 'percent', value: 10, reason: 'Cliente frecuente' } }],
      [cash(1700)],
      { saleDiscount: { kind: 'amount', value: 100, reason: 'Redondeo' } },
    ));
    expect(s.totalCents).toBe(1700);
    expect(s.lines[0].discount).toMatchObject({ kind: 'percent', value: 10, cents: 200, reason: 'Cliente frecuente' });
    expect(s.discount).toMatchObject({ kind: 'amount', value: 100, cents: 100, reason: 'Redondeo' });
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1, discount: { kind: 'percent', value: 10, reason: ' ' } }], [cash(900)])), 'Escribe el motivo del descuento');
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(900)], { saleDiscount: { kind: 'amount', value: 5000, reason: 'Demasiado' } })), 'no puede ser mayor');
  });

  it('el precio por mayor se aplica solo al llegar a la cantidad', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 300, wholesale: [{ minQty: 6, priceCents: 250 }] }), USER);
    expect((await repo.registerSale(sale([{ productId: p.id, quantity: 5 }], [cash(1500)]))).totalCents).toBe(1500);
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 6 }], [cash(1500)]));
    expect(s.totalCents).toBe(1500);
    expect(s.lines[0]).toMatchObject({ lineTotalCents: 1800 });
    expect(s.lines[0].discount).toMatchObject({ cents: 300, wholesale: true });
  });

  it('un combo descuenta el stock de sus partes', async () => {
    const repo = h.make();
    const pan = await repo.saveProduct(product({ barcode: 'C-PAN', name: 'Pan C', priceCents: 50, stock: 20 }), USER);
    const queso = await repo.saveProduct(product({ barcode: 'C-QUE', name: 'Queso C', priceCents: 200, stock: 5 }), USER);
    const combo = await repo.saveProduct(product({ barcode: 'C-COM', name: 'Desayuno C', priceCents: 400, stock: 0, combo: [{ productId: pan.id, quantity: 2 }, { productId: queso.id, quantity: 1 }] }), USER);
    const s = await repo.registerSale(sale([{ productId: combo.id, quantity: 2 }], [cash(800)]));
    expect(s.lines[0].combo).toEqual(expect.arrayContaining([{ productId: pan.id, quantity: 2 }, { productId: queso.id, quantity: 1 }]));
    expect((await repo.findProductByBarcode('C-PAN'))?.stock).toBe(16);
    expect((await repo.findProductByBarcode('C-QUE'))?.stock).toBe(3);
    // Anular devuelve las partes.
    await repo.voidSale(s.id, 'Se equivocó', USER);
    expect((await repo.findProductByBarcode('C-PAN'))?.stock).toBe(20);
    expect((await repo.findProductByBarcode('C-QUE'))?.stock).toBe(5);
  });

  it('con documento: el cliente queda guardado y se reutiliza; las ventas grandes lo exigen', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 50000, stock: 5 }), USER);
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(50000)], { customer: DNI }));
    expect(s.customer).toEqual(DNI);
    expect(await repo.findCustomer('DNI', '12345678')).toMatchObject({ docNumber: '12345678', name: 'Rosa Quispe' });
    expect((await repo.listCustomers()).filter((c) => c.docNumber === '12345678')).toHaveLength(1);
    await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(50000)], { customer: { docType: 'DNI', docNumber: '12345678' } }));
    expect((await repo.listCustomers()).filter((c) => c.docNumber === '12345678')).toHaveLength(1);
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 2 }], [cash(100000)])), 'requieren documento y nombre');
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(50000)], { customer: { docType: 'DNI', docNumber: '123' } })), 'DNI');
  });

  it('anular: devuelve el stock, queda con motivo y no se puede repetir', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product(), USER);
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 3 }], [cash(1050)]));
    await rejects(repo.voidSale(s.id, 'x', USER), 'Escribe el motivo');
    await rejects(repo.voidSale('00000000-0000-4000-8000-0000000000aa', 'No existe', USER), 'Venta no encontrada');
    const v = await repo.voidSale(s.id, 'Error del cajero', USER);
    expect(v).toMatchObject({ id: s.id, status: 'voided', totalCents: 1050 });
    expect(v.voided).toMatchObject({ reason: 'Error del cajero', user: USER });
    expect((await repo.findProductByBarcode('C-001'))?.stock).toBe(10);
    await rejects(repo.voidSale(s.id, 'Otra vez', USER), 'ya estaba anulada');
    expect((await repo.listSales())[0].status).toBe('voided');
  });

  it('devolver: parcial al precio cobrado, tope por lo vendido y anular después solo devuelve lo que falta', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 1000 }), USER);
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 4, discount: { kind: 'percent', value: 10, reason: 'Promo caja' } }], [cash(3600)]));
    await rejects(repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 1 }], reason: '', refundMethod: 'efectivo', user: USER }), 'Escribe el motivo');
    await rejects(repo.returnItems({ saleId: s.id, lines: [], reason: 'Sin líneas', refundMethod: 'efectivo', user: USER }), 'Indica qué unidades');
    await rejects(repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 5 }], reason: 'Demasiado', refundMethod: 'efectivo', user: USER }), 'solo se pueden devolver');
    await rejects(repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 1 }], reason: 'A fiado', refundMethod: 'fiado', user: USER }), 'no fue fiada');
    const r = await repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 1 }], reason: 'Llegó roto', refundMethod: 'efectivo', user: USER });
    expect(r.returns).toHaveLength(1);
    expect(r.returns![0]).toMatchObject({ reason: 'Llegó roto', refundCents: 900, refundMethod: 'efectivo', user: USER });
    expect(r.returns![0].lines).toEqual([{ productId: p.id, name: 'Gaseosa Contrato', quantity: 1, amountCents: 900 }]);
    expect((await repo.findProductByBarcode('C-001'))?.stock).toBe(7);
    await rejects(repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 4 }], reason: 'Más de lo que queda', refundMethod: 'efectivo', user: USER }), 'solo se pueden devolver');
    await repo.voidSale(s.id, 'Se anula el resto', USER);
    expect((await repo.findProductByBarcode('C-001'))?.stock).toBe(10);
    await rejects(repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 1 }], reason: 'Ya anulada', refundMethod: 'efectivo', user: USER }), 'venta vigente');
  });

  it('historial: la más nueva primero, con límite, con sus devoluciones y anulaciones', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ stock: 50 }), USER);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(350)]))).id);
    expect((await repo.listSales()).map((s) => s.id)).toEqual([...ids].reverse());
    expect((await repo.listSales(2)).map((s) => s.id)).toEqual([ids[3], ids[2]]);
    const numbers = (await repo.listSales()).map((s) => s.number);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    await repo.voidSale(ids[1], 'Prueba', USER);
    expect((await repo.listSales()).map((s) => s.status)).toEqual(['completed', 'completed', 'voided', 'completed']);
  });

  it('turnos: abrir, un solo turno abierto, cerrar con diferencia pide nota, historial', async () => {
    const repo = h.make();
    expect(await repo.getOpenShift()).toBeNull();
    await rejects(repo.openShift({ openingFloatCents: -1, user: USER }), 'Fondo inicial inválido');
    const open = await repo.openShift({ openingFloatCents: 10000, user: USER });
    expect(open).toMatchObject({ openedBy: USER, openingFloatCents: 10000 });
    expect(open.closed).toBeUndefined();
    expect((await repo.getOpenShift())?.id).toBe(open.id);
    await rejects(repo.openShift({ openingFloatCents: 500, user: USER }), 'Ya hay un turno abierto');
    const p = await repo.saveProduct(product(), USER);
    await repo.registerSale(sale([{ productId: p.id, quantity: 2 }], [cash(700)]));
    await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [{ method: 'yape', amountCents: 350 }]));
    await rejects(repo.closeShift({ countedCents: 10000, user: USER }), 'Hay diferencia');
    await rejects(repo.closeShift({ countedCents: -5, user: USER }), 'Monto contado inválido');
    await rejects(repo.closeShift({ countedCents: 10700, note: 'x'.repeat(201), user: USER }), 'nota es muy larga');
    const closed = await repo.closeShift({ countedCents: 10500, note: 'Faltó un sol de vuelto', user: USER });
    expect(closed.closed).toMatchObject({ by: USER, countedCents: 10500, expectedCents: 10700, differenceCents: -200, salesCount: 2, note: 'Faltó un sol de vuelto' });
    expect(await repo.getOpenShift()).toBeNull();
    await rejects(repo.closeShift({ countedCents: 0, user: USER }), 'No hay un turno abierto');
    const second = await repo.openShift({ openingFloatCents: 0, user: USER });
    expect((await repo.listShifts()).map((s) => s.id)).toEqual([second.id, open.id]);
    expect((await repo.listShifts(1)).map((s) => s.id)).toEqual([second.id]);
  });

  it('cierre con conteo por billetes y monedas: debe sumar lo contado', async () => {
    const repo = h.make();
    await repo.openShift({ openingFloatCents: 5000, user: USER });
    await rejects(repo.closeShift({ countedCents: 5000, count: { '2000': 1, '1000': 1 }, user: USER }), 'no suma lo contado');
    const closed = await repo.closeShift({ countedCents: 5000, count: { '2000': 2, '1000': 1 }, user: USER });
    expect(closed.closed).toMatchObject({ countedCents: 5000, differenceCents: 0, count: { '2000': 2, '1000': 1 } });
  });

  it('entradas y salidas de efectivo: piden turno, cuadran con el cierre y no pasan lo que hay', async () => {
    const repo = h.make();
    await rejects(repo.registerCashMove({ direction: 'out', amountCents: 500, reason: 'Compra menor', user: USER }), /Abre un turno/);
    await repo.openShift({ openingFloatCents: 10000, user: USER });
    await rejects(repo.registerCashMove({ direction: 'out', amountCents: 500, reason: 'x', user: USER }), 'Escribe el motivo');
    await rejects(repo.registerCashMove({ direction: 'in', amountCents: 0, reason: 'Aporte', user: USER }), 'Monto inválido');
    await rejects(repo.registerCashMove({ direction: 'out', amountCents: 20000, reason: 'Pago grande', user: USER }), /En la caja debería haber/);
    const out = await repo.registerCashMove({ direction: 'out', amountCents: 2500, reason: 'Pago de servicio', user: USER });
    const inn = await repo.registerCashMove({ direction: 'in', amountCents: 1000, reason: 'Cambio traído del banco', user: USER });
    expect(out).toMatchObject({ direction: 'out', amountCents: 2500, reason: 'Pago de servicio', user: USER });
    const moves = await repo.listCashMoves();
    expect(moves.map((m) => m.id)).toEqual([out.id, inn.id]);
    expect(moves[0].shiftId).toBe((await repo.getOpenShift())?.id);
    const closed = await repo.closeShift({ countedCents: 8500, user: USER });
    expect(closed.closed).toMatchObject({ expectedCents: 8500, differenceCents: 0 });
  });

  it('fiado: pide cliente con nombre, lleva la cuenta, estado de cuenta, abonos y tope', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 1000, stock: 30 }), USER);
    const fiado = (cents: number): Payment[] => [{ method: 'fiado', amountCents: cents }];
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], fiado(1000))), 'documento del cliente');
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], fiado(1000), { customer: { docType: 'DNI', docNumber: '87654321' } })), 'nombre del cliente');
    const s1 = await repo.registerSale(sale([{ productId: p.id, quantity: 3 }], [{ method: 'efectivo', amountCents: 1000, receivedCents: 1000, changeCents: 0 }, ...fiado(2000)], { customer: DNI }));
    expect(s1.payments.map((x) => x.method)).toEqual(['efectivo', 'fiado']);
    expect(await repo.listCreditAccounts()).toEqual([expect.objectContaining({ docNumber: '12345678', name: 'Rosa Quispe', chargedCents: 2000, paidCents: 0, balanceCents: 2000 })]);

    await rejects(repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 0, method: 'efectivo', user: USER }), 'Monto del abono inválido');
    await rejects(repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 500, method: 'fiado', user: USER }), 'no se paga con fiado');
    await rejects(repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 9999, method: 'efectivo', user: USER }), 'pasa lo que debe');
    await rejects(repo.registerCreditPayment({ docType: 'DNI', docNumber: '99999999', amountCents: 100, method: 'efectivo', user: USER }), /Cliente no encontrado|no debe nada/);
    const ab = await repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 500, method: 'yape', reference: 'OP-1', note: 'Primer abono', user: USER });
    expect(ab).toMatchObject({ docType: 'DNI', docNumber: '12345678', amountCents: 500, method: 'yape', reference: 'OP-1', note: 'Primer abono', user: USER });
    expect((await repo.listCreditPayments()).map((x) => x.id)).toEqual([ab.id]);
    expect((await repo.listCreditAccounts())[0]).toMatchObject({ chargedCents: 2000, paidCents: 500, balanceCents: 1500 });

    // Devolver parte a fiado baja la deuda.
    const r = await repo.returnItems({ saleId: s1.id, lines: [{ productId: p.id, quantity: 1 }], reason: 'Devolvió uno', refundMethod: 'fiado', user: USER });
    expect(r.returns![0]).toMatchObject({ refundCents: 1000, refundMethod: 'fiado' });
    expect((await repo.listCreditAccounts())[0]).toMatchObject({ refundedCents: 1000, balanceCents: 500 });
    const st = await repo.creditStatement('DNI', '12345678');
    expect(st.map((e) => [e.kind, e.chargeCents, e.creditCents, e.balanceCents])).toEqual([['venta', 2000, 0, 2000], ['abono', 0, 500, 1500], ['devolucion', 0, 1000, 500]]);
    expect(await repo.creditStatement('DNI', '00000000')).toEqual([]);

    // Tope.
    await rejects(repo.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: -1, user: USER }), 'Tope de fiado inválido');
    await rejects(repo.setCreditLimit({ docType: 'DNI', docNumber: '00000000', limitCents: 100, user: USER }), 'Cliente no encontrado');
    const c = await repo.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: 1000, user: USER });
    expect(c).toMatchObject({ docNumber: '12345678', creditLimitCents: 1000 });
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], fiado(1000), { customer: DNI })), 'Pasa el tope de fiado');
    expect((await repo.listCreditAccounts())[0].limitCents).toBe(1000);
    await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], fiado(500).concat([{ method: 'efectivo', amountCents: 500, receivedCents: 500, changeCents: 0 }]), { customer: DNI }));
    // Sin tope otra vez.
    const free = await repo.setCreditLimit({ docType: 'DNI', docNumber: '12345678', limitCents: null, user: USER });
    expect(free.creditLimitCents).toBeUndefined();
    // Pagar todo lo que debe.
    const owed = (await repo.listCreditAccounts())[0].balanceCents;
    await repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: owed, method: 'efectivo', user: USER });
    expect((await repo.listCreditAccounts())[0].balanceCents).toBe(0);
    await rejects(repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 100, method: 'efectivo', user: USER }), 'no debe nada');
  });

  it('el abono en efectivo entra al efectivo esperado del turno', async () => {
    const repo = h.make();
    const p = await repo.saveProduct(product({ priceCents: 1000 }), USER);
    await repo.registerSale(sale([{ productId: p.id, quantity: 2 }], [{ method: 'fiado', amountCents: 2000 }], { customer: DNI }));
    await repo.openShift({ openingFloatCents: 1000, user: USER });
    await repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 700, method: 'efectivo', user: USER });
    await repo.registerCreditPayment({ docType: 'DNI', docNumber: '12345678', amountCents: 300, method: 'yape', user: USER });
    const closed = await repo.closeShift({ countedCents: 1700, user: USER });
    expect(closed.closed).toMatchObject({ expectedCents: 1700, differenceCents: 0 });
  });
});

describe('SupabaseRepository: caja y fallas de la nube', () => {
  it('lo que llega a register_sale: líneas, pagos y cliente, sin el cajero ni descuentos automáticos', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db);
    const p = await repo.saveProduct(product(), USER);
    const calls: Record<string, unknown>[] = [];
    const rpc = db.rpc.bind(db);
    db.rpc = async (fn, args) => {
      if (fn === 'register_sale') calls.push(args ?? {});
      return rpc(fn, args);
    };
    await repo.registerSale(sale(
      [{ productId: p.id, quantity: 1, discount: { kind: 'amount', value: 50, reason: 'Auto', wholesale: true } }],
      [{ method: 'tarjeta', amountCents: 350, reference: ' T-1 ' }],
      { customer: { docType: 'NONE', docNumber: '' } },
    ));
    expect(calls[0]).toEqual({
      p_lines: [{ product_id: p.id, quantity: 1 }],
      p_payments: [{ method: 'tarjeta', amount_cents: 350, reference: 'T-1' }],
      p_customer: null,
      p_sale_discount: null,
    });
  });

  it('sin internet y sin la migración: mensajes claros', async () => {
    const db = new FakeCloudDb();
    const repo = new SupabaseRepository(db);
    const p = await repo.saveProduct(product(), USER);
    db.offline = true;
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(350)])), OFFLINE_TEXT);
    await rejects(repo.listSales(), OFFLINE_TEXT);
    db.offline = false;
    db.missing.add('credit_accounts');
    await rejects(repo.listCreditAccounts(), MISSING_MIGRATION_TEXT);
    db.missing.add('register_sale');
    await rejects(repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(350)])), MISSING_MIGRATION_TEXT);
  });

  it('el usuario del servidor manda: el cajero es quien tiene la sesión, no el que dice la caja', async () => {
    const db = new FakeCloudDb();
    db.team.push({ id: 'u-beto', display_name: 'Beto' });
    const repo = new SupabaseRepository(db);
    const p = await repo.saveProduct(product(), USER);
    db.userId = 'u-beto';
    const s = await repo.registerSale(sale([{ productId: p.id, quantity: 1 }], [cash(350)], { cashier: 'Otra persona' }));
    expect(s.cashier).toBe('Beto');
    const v = await repo.voidSale(s.id, 'Se equivocó', 'Dueña');
    expect(v.voided?.user).toBe('Beto');
  });
});
