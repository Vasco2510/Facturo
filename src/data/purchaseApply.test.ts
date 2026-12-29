import { describe, expect, it } from 'vitest';
import { dayFigures } from '../domain/dayMovement';
import { formatPEN } from '../domain/money';
import { LocalRepository, MemoryStore } from './localRepository';

const RUC = '20100000009';

/** Aplicar y anular comprobantes de compra (bloque 125). */
describe('repositorio local: aplicar y anular comprobantes', () => {
  const make = () => {
    let i = 0;
    const store = new MemoryStore();
    return { store, r: new LocalRepository(store, { newId: () => `id${++i}`, now: () => new Date('2026-12-16T15:00:00Z') }) };
  };

  /** Factura de 10 × p1 a S/ 1.00 y 4 × p2 a S/ 2.50 (sin IGV): base 20.00, IGV 3.60, total 23.60. */
  async function draft(r: LocalRepository, extra: Record<string, unknown> = {}) {
    const [p1, p2] = await r.listProducts();
    const d = await r.savePurchaseDraft(
      {
        type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-7', issuedOn: '2026-12-15',
        baseCents: 2000, igvCents: 360, totalCents: 2360,
        lines: [{ productId: p1.id, quantity: 10, unitCostCents: 100 }, { productId: p2.id, quantity: 4, unitCostCents: 250 }],
        ...extra,
      },
      'Ana',
    );
    return { d, p1, p2 };
  }

  it('aplicar registra la recepción con proveedor y documento, actualiza los costos elegidos y no se aplica dos veces', async () => {
    const { r } = make();
    const { d, p1, p2 } = await draft(r);
    const applied = await r.applyPurchaseDoc({ id: d.id, updateCosts: [p1.id], user: 'Luis' });
    expect(applied.status).toBe('aplicado');
    expect(applied.applied).toMatchObject({ user: 'Luis', at: '2026-12-16T15:00:00.000Z' });
    expect(applied.applied!.movementIds).toHaveLength(2);

    const after = await r.listProducts();
    const n1 = after.find((x) => x.id === p1.id)!;
    const n2 = after.find((x) => x.id === p2.id)!;
    expect(n1.stock).toBe(p1.stock + 10);
    expect(n2.stock).toBe(p2.stock + 4);
    // Costo con IGV: 1.00 × 1.18 = 1.18; el de p2 no se eligió.
    expect(n1.costCents).toBe(118);
    expect(n2.costCents).toBe(p2.costCents);

    const moves = (await r.listMovements()).filter((m) => applied.applied!.movementIds.includes(m.id));
    expect(moves).toHaveLength(2);
    for (const m of moves) {
      expect(m.type).toBe('purchase');
      expect(m.receipt).toMatchObject({ supplier: 'Distribuidora SAC', document: 'Factura F001-7', purchaseDocId: d.id });
      expect(m.note).toBe('Recepción · Distribuidora SAC · doc. Factura F001-7');
    }
    const activity = (await r.listActivity()).map((a) => a.detail);
    expect(activity.some((t) => t.startsWith('Aplicó Factura F001-7 de Distribuidora SAC'))).toBe(true);
    expect(activity.some((t) => t.startsWith(`Costo de ${p1.name}:`) && t.endsWith(`${formatPEN(118)} (Factura F001-7)`))).toBe(true);

    await expect(r.applyPurchaseDoc({ id: d.id, user: 'Luis' })).rejects.toThrow('no se aplica dos veces');
    await expect(r.savePurchaseDraft({ id: d.id, type: 'factura' }, 'Luis')).rejects.toThrow('no se puede editar');
    // El stock no subió otra vez.
    expect((await r.listProducts()).find((x) => x.id === p1.id)!.stock).toBe(p1.stock + 10);
  });

  it('no aplica un comprobante con errores ni deja nada a medias', async () => {
    const { r } = make();
    const { d, p1 } = await draft(r, { totalCents: 9999 });
    const before = await r.listMovements();
    await expect(r.applyPurchaseDoc({ id: d.id, updateCosts: [p1.id], user: 'Luis' })).rejects.toThrow('No se puede aplicar: Base');
    expect(await r.listMovements()).toEqual(before);
    expect((await r.listProducts()).find((x) => x.id === p1.id)).toEqual(p1);
    expect((await r.getPurchaseDoc(d.id))!.status).toBe('borrador');
    await expect(r.applyPurchaseDoc({ id: 'nada', user: 'Luis' })).rejects.toThrow('no encontrado');
  });

  it('un mismo serie-número del mismo proveedor no se aplica dos veces aunque sea otro borrador', async () => {
    const { r } = make();
    const { d } = await draft(r);
    await r.applyPurchaseDoc({ id: d.id, user: 'Luis' });
    const { d: twin } = await draft(r);
    await expect(r.applyPurchaseDoc({ id: twin.id, user: 'Luis' })).rejects.toThrow('Ya está registrado');
  });

  it('anular revierte el ingreso con ajustes, guarda el motivo y no se aplica de nuevo', async () => {
    const { r } = make();
    const { d, p1, p2 } = await draft(r);
    await expect(r.voidPurchaseDoc({ id: d.id, reason: 'x', user: 'Luis' })).rejects.toThrow('se descarta');
    await r.applyPurchaseDoc({ id: d.id, updateCosts: [p1.id], user: 'Luis' });
    await expect(r.voidPurchaseDoc({ id: d.id, reason: '  ', user: 'Luis' })).rejects.toThrow('motivo');
    const voided = await r.voidPurchaseDoc({ id: d.id, reason: 'Era de otra tienda', user: 'Eva' });
    expect(voided).toMatchObject({ status: 'anulado', voided: { user: 'Eva', reason: 'Era de otra tienda' } });

    const after = await r.listProducts();
    expect(after.find((x) => x.id === p1.id)!.stock).toBe(p1.stock);
    expect(after.find((x) => x.id === p2.id)!.stock).toBe(p2.stock);
    // El costo actualizado se queda (se corrige en la ficha si hace falta).
    expect(after.find((x) => x.id === p1.id)!.costCents).toBe(118);
    const reversals = (await r.listMovements()).filter((m) => m.note === 'Anulación de Factura F001-7 · Era de otra tienda');
    expect(reversals.map((m) => [m.productId, m.type, m.quantity]).sort()).toEqual([[p1.id, 'adjustment', -10], [p2.id, 'adjustment', -4]].sort());
    // Los ingresos siguen en el kardex.
    expect((await r.listMovements()).filter((m) => m.receipt?.purchaseDocId === d.id)).toHaveLength(2);
    expect((await r.listActivity()).some((a) => a.user === 'Eva' && a.detail.startsWith('Anuló Factura F001-7'))).toBe(true);

    await expect(r.voidPurchaseDoc({ id: d.id, reason: 'otra vez', user: 'Eva' })).rejects.toThrow('ya está anulado');
    await expect(r.applyPurchaseDoc({ id: d.id, user: 'Eva' })).rejects.toThrow('anulado');
    // Anulado, el mismo número se puede registrar y aplicar de nuevo.
    const { d: again } = await draft(r);
    await expect(r.applyPurchaseDoc({ id: again.id, user: 'Eva' })).resolves.toMatchObject({ status: 'aplicado' });
  });

  it('la recepción de Inventario sigue igual y no lleva comprobante', async () => {
    const { r } = make();
    const [p1] = await r.listProducts();
    const [m] = await r.registerReceipt({ lines: [{ productId: p1.id, quantity: 3 }], supplier: 'Bodega', document: 'B001-1', user: 'Ana' });
    expect(m.receipt).toEqual({ id: expect.any(String), supplier: 'Bodega', document: 'B001-1' });
    await expect(r.registerReceipt({ lines: [], user: 'Ana' })).rejects.toThrow('vacía');
  });

  it('movimiento del día: el comprobante aplicado cuenta por su total, sin duplicar su recepción; anulado no cuenta', async () => {
    const { r } = make();
    const { d, p1 } = await draft(r);
    await r.applyPurchaseDoc({ id: d.id, user: 'Luis' });
    await r.registerReceipt({ lines: [{ productId: p1.id, quantity: 2 }], user: 'Ana' });
    const dayOf = (iso: string) => iso.slice(0, 10);
    const input = async () => ({ sales: [], movements: await r.listMovements(), products: await r.listProducts(), purchaseDocs: await r.listPurchaseDocs() });
    const cost1 = (await r.listProducts()).find((x) => x.id === p1.id)!.costCents ?? 0;
    const f = dayFigures(await input(), '2026-12-16', dayOf);
    expect(f.purchases.count).toBe(2);
    expect(f.purchases.costCents).toBe(2360 + 2 * cost1);

    await r.voidPurchaseDoc({ id: d.id, reason: 'Error', user: 'Luis' });
    const g = dayFigures(await input(), '2026-12-16', dayOf);
    expect(g.purchases.count).toBe(1);
    expect(g.purchases.costCents).toBe(2 * cost1);
  });
});
