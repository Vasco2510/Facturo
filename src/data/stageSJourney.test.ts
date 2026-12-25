/**
 * Recorrido completo de la Etapa S (bloque 178): producto → ingreso → venta → cierre → comprobante de compra → pago,
 * el mismo guion contra `LocalRepository` y contra `SupabaseRepository` con la base falsa (sin red). Si los dos
 * backends no dejan el mismo stock, los mismos montos y el mismo saldo por pagar, falla aquí. El mismo recorrido
 * en Postgres (con una dueña y un equipo simulados) está en supabase/tests/27_stage_s_review.sql.
 */
import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import type { PosRepository } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const NOW = () => new Date('2026-12-17T15:00:00Z');
const harnesses: { name: string; make(): PosRepository }[] = [
  { name: 'LocalRepository', make: () => new LocalRepository(new MemoryStore(), { now: NOW }) },
  { name: 'SupabaseRepository (base falsa)', make: () => new SupabaseRepository(new FakeCloudDb(), { now: NOW }) },
];
const OWNER = 'Dueña';
const CASHIER = 'Vanesa';

describe.each(harnesses)('Recorrido completo de la tienda: $name', (h) => {
  it('producto → ingreso → venta → cierre → comprobante → pago, con el mismo resultado en cada paso', async () => {
    const repo = h.make();
    const stock = async (id: string) => (await repo.listProducts()).find((p) => p.id === id)!.stock;

    // Producto e ingreso.
    const arroz = await repo.saveProduct({ barcode: 'J-001', name: 'Arroz Recorrido', priceCents: 500, costCents: 300, unit: 'und', active: true, stock: 0, category: 'Abarrotes' }, OWNER);
    const aceite = await repo.saveProduct({ barcode: 'J-002', name: 'Aceite Recorrido', priceCents: 1200, costCents: 900, unit: 'und', active: true, stock: 0, category: 'Abarrotes' }, OWNER);
    await repo.registerReceipt({ lines: [{ productId: arroz.id, quantity: 20 }, { productId: aceite.id, quantity: 6 }], supplier: 'Proveedor Recorrido', document: 'F001-27', user: OWNER });
    expect(await stock(arroz.id)).toBe(20);
    expect((await repo.listMovements(arroz.id)).filter((m) => m.type === 'purchase')).toHaveLength(1);

    // Venta y cierre del turno de la cajera.
    await repo.openShift({ openingFloatCents: 10000, user: CASHIER });
    const venta = await repo.registerSale({ cashier: CASHIER, customer: null, lines: [{ productId: arroz.id, quantity: 2 }], payments: [{ method: 'efectivo', amountCents: 1000, receivedCents: 1000, changeCents: 0 }] });
    expect(venta).toMatchObject({ totalCents: 1000, status: 'completed' });
    expect(await stock(arroz.id)).toBe(18);
    const cierre = await repo.closeShift({ countedCents: 11000, user: CASHIER });
    expect(cierre.closed).toMatchObject({ expectedCents: 11000, differenceCents: 0, salesCount: 1 });
    expect(await repo.getOpenShift()).toBeNull();

    // Comprobante de compra a crédito: aplicar suma el stock, queda por pagar y el pago baja el saldo.
    const doc = await repo.savePurchaseDraft({ type: 'nota_venta', supplierName: 'Proveedor Recorrido', number: 'NV-27', issuedOn: '2026-12-17', condition: 'credito', dueOn: '2026-12-27',
      baseCents: 1271, igvCents: 229, totalCents: 1500, linesIncludeIgv: true, lines: [{ productId: arroz.id, quantity: 10, unitCostCents: 150 }] }, OWNER);
    const aplicado = await repo.applyPurchaseDoc({ id: doc.id, user: OWNER });
    expect(aplicado.status).toBe('aplicado');
    expect(await stock(arroz.id)).toBe(28);
    const pago = await repo.registerSupplierPayment({ docId: doc.id, amountCents: 500, method: 'yape', user: OWNER });
    expect(pago).toMatchObject({ docId: doc.id, amountCents: 500, method: 'yape' });
    expect((await repo.listSupplierPayments()).reduce((s, x) => s + x.amountCents, 0)).toBe(500);
    await expect(repo.registerSupplierPayment({ docId: doc.id, amountCents: 1100, method: 'yape', user: OWNER })).rejects.toThrow(/saldo/i);
    const resto = await repo.registerSupplierPayment({ docId: doc.id, amountCents: 1000, method: 'yape', user: OWNER });
    expect(resto.amountCents).toBe(1000);
    await expect(repo.registerSupplierPayment({ docId: doc.id, amountCents: 100, method: 'yape', user: OWNER })).rejects.toThrow(/pagado/);
  });
});
