import { describe, expect, it } from 'vitest';
import { activityFromRow, CLOUD_PIN_MARK, inviteIdOf, movementFromRow, purchaseDocFromRows, purchaseDraftArg, supplierPaymentFromRow, userFromTeamRow } from './cloudStockRows';
import { nameLookup } from './cloudRows';

const nameOf = nameLookup([{ id: 'u1', display_name: 'Dueña' }]);

describe('filas de la nube ↔ inventario, compras y equipo (bloque 176)', () => {
  it('movimiento con recepción, vencimiento, merma y devolución a proveedor', () => {
    const base = { id: 'm1', product_id: 'p1', type: 'purchase', quantity: '3.000', stock_after: '13.000', user_id: 'u1', created_at: '2026-12-17T10:00:00+00:00', sale_id: null, note: 'Recepción' };
    expect(movementFromRow({ ...base, receipt_id: 'r1', supplier: 'Distri', document: null, purchase_doc_id: 'd1', expires_on: '2027-01-31' }, nameOf)).toEqual({
      id: 'm1', productId: 'p1', type: 'purchase', quantity: 3, stockAfter: 13, user: 'Dueña', createdAt: '2026-12-17T10:00:00.000Z', note: 'Recepción',
      receipt: { id: 'r1', supplier: 'Distri', purchaseDocId: 'd1' }, expiresOn: '2027-01-31',
    });
    expect(movementFromRow({ ...base, type: 'adjustment', quantity: -1, waste_reason: 'roto', unit_cost_cents: 250, user_id: 'otro' }, nameOf)).toMatchObject({ waste: { reason: 'roto', unitCostCents: 250 }, user: 'Usuario de la nube' });
    expect(movementFromRow({ ...base, type: 'adjustment', quantity: -2, supplier_return_id: 's1', return_supplier: 'Lácteos', return_document: null, return_reason: 'vencido', unit_cost_cents: null }, nameOf).supplierReturn)
      .toEqual({ id: 's1', supplier: 'Lácteos', reason: 'vencido' });
  });

  it('comprobante con líneas en orden, aplicado y anulado; y el borrador que viaja', () => {
    const doc = purchaseDocFromRows(
      { id: 'd1', type: 'factura', supplier_ruc: '20100000009', supplier_name: 'Distri', supplier_id: null, number: 'F001-7', issued_on: '2026-12-15', condition: 'credito', due_on: '2026-12-20',
        base_cents: 2000, igv_cents: 360, total_cents: 2360, lines_include_igv: false, photo_path: 'd1/foto.png', note: null, status: 'anulado', created_at: '2026-12-16T10:00:00Z',
        created_by_name: 'Ana', updated_at: '2026-12-17T10:00:00Z', applied_at: '2026-12-16T11:00:00Z', applied_by_name: 'Ana', voided_at: '2026-12-17T10:00:00Z', voided_by_name: 'Luis', void_reason: 'error' },
      [{ doc_id: 'd1', position: 2, product_id: 'p2', quantity: '4.000', unit_cost_cents: 250, amount_cents: null }, { doc_id: 'd1', position: 1, product_id: 'p1', quantity: 10, unit_cost_cents: 100, amount_cents: 1000 }],
      ['m1', 'm2'],
    );
    expect(doc).toMatchObject({ number: 'F001-7', dueOn: '2026-12-20', hasPhoto: true, createdBy: 'Ana', applied: { user: 'Ana', movementIds: ['m1', 'm2'] }, voided: { user: 'Luis', reason: 'error' } });
    expect(doc.lines).toEqual([{ productId: 'p1', quantity: 10, unitCostCents: 100, amountCents: 1000 }, { productId: 'p2', quantity: 4, unitCostCents: 250 }]);
    expect(purchaseDraftArg(undefined, { type: 'boleta', lines: [{ productId: 'p1', quantity: 1, unitCostCents: 5 }] })).toMatchObject({ type: 'boleta', lines: [{ product_id: 'p1', quantity: 1, unit_cost_cents: 5, amount_cents: null }] });
    expect(purchaseDraftArg('d1', { type: 'factura' }).id).toBe('d1');
    expect(supplierPaymentFromRow({ id: 'x', doc_id: 'd1', created_at: '2026-12-17T10:00:00Z', amount_cents: 500, method: 'yape', reference: null, note: '', user_name: 'Ana', cash_move_id: null }))
      .toEqual({ id: 'x', docId: 'd1', at: '2026-12-17T10:00:00.000Z', amountCents: 500, method: 'yape', user: 'Ana' });
  });

  it('usuario del equipo: rol viejo, permisos desconocidos fuera, PIN solo como marca; invitación y bitácora', () => {
    const u = userFromTeamRow({ id: 'u1', display_name: 'Beto', role: 'cajero', permissions: ['vender', 'volar', 'vender'], active: true, has_pin: true, created_at: '2026-12-01T00:00:00Z', email: null, invited: false });
    expect(u).toEqual({ id: 'u1', name: 'Beto', role: 'vendedor', permissions: ['vender'], pinHash: CLOUD_PIN_MARK, active: true, createdAt: '2026-12-01T00:00:00.000Z' });
    expect(userFromTeamRow({ id: 'invitacion:abc', display_name: 'N', role: 'admin', permissions: [], active: false, has_pin: false, email: 'n@t.pe', invited: true })).toMatchObject({ role: 'admin', email: 'n@t.pe', invited: true, pinHash: null });
    expect(inviteIdOf('invitacion:abc')).toBe('abc');
    expect(inviteIdOf('u1')).toBeNull();
    expect(activityFromRow({ at: '2026-12-17T10:00:00Z', user_name: null, kind: 'raro', detail: 'x' })).toEqual({ at: '2026-12-17T10:00:00.000Z', user: 'Sistema', kind: 'producto', detail: 'x' });
  });
});
