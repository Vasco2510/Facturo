import { describe, expect, it } from 'vitest';
import { cashMoveFromRow, creditAccountFromRow, creditPaymentFromRow, saleFromRows, saleRpcArgs, shiftFromRow, statementEntryFromRow } from './cloudCashRows';
import { nameLookup } from './cloudRows';

const nameOf = nameLookup([{ id: 'u1', display_name: 'Dueña' }, { id: 'u2', display_name: 'Beto' }]);

describe('cloudCashRows: filas de la caja ↔ tipos de la app', () => {
  it('una venta con descuentos, pagos, cliente, devolución y anulación', () => {
    const sale = saleFromRows({
      sale: { id: 's1', number: '7', created_at: '2026-12-17T15:00:00+00:00', cashier_name: 'Dueña', subtotal_cents: 424, tax_cents: 76, total_cents: 500, status: 'voided',
        voided_at: '2026-12-17T16:00:00+00:00', voided_by: 'u2', void_reason: 'Error', discount_kind: 'amount', discount_value: '100', discount_reason: 'Redondeo', discount_cents: 100, discount_by: 'u1' },
      items: [
        { product_id: 'p2', line_no: 2, barcode: 'B2', name: 'Dos', unit_price_cents: 100, quantity: '3.000', line_total_cents: 300, discount_cents: 0 },
        { product_id: 'p1', line_no: 1, barcode: 'B1', name: 'Uno', unit_price_cents: 300, quantity: '2.000', line_total_cents: 600, discount_kind: 'percent', discount_value: '10.00', discount_reason: 'Amigo', discount_cents: 60, unit_cost_cents: 200,
          combo: [{ product_id: 'p9', quantity: 2 }] },
      ],
      payments: [{ method: 'efectivo', amount_cents: 400, received_cents: 500, change_cents: 100, reference: null }, { method: 'yape', amount_cents: 100, received_cents: null, change_cents: null, reference: 'OP-9' }],
      returns: [{ id: 'r1', created_at: '2026-12-17T15:30:00+00:00', reason: 'Roto', refund_method: 'efectivo', refund_cents: 140, user_id: 'u2' }],
      returnItems: [{ return_id: 'r1', product_id: 'p1', name: 'Uno', quantity: '1.000', amount_cents: 140 }],
      customer: { doc_type: 'DNI', doc_number: '12345678', name: 'Rosa', credit_limit_cents: 5000 },
    }, nameOf);
    expect(sale.number).toBe(7);
    expect(sale.createdAt).toBe('2026-12-17T15:00:00.000Z');
    expect(sale.lines.map((l) => l.productId)).toEqual(['p1', 'p2']);
    expect(sale.lines[0]).toMatchObject({ quantity: 2, unitCostCents: 200, discount: { kind: 'percent', value: 10, cents: 60, reason: 'Amigo', user: 'Dueña' }, combo: [{ productId: 'p9', quantity: 2 }] });
    expect(sale.lines[1].discount).toBeUndefined();
    expect(sale.payments).toEqual([{ method: 'efectivo', amountCents: 400, receivedCents: 500, changeCents: 100 }, { method: 'yape', amountCents: 100, reference: 'OP-9' }]);
    // El tope de fiado no viaja en la venta.
    expect(sale.customer).toEqual({ docType: 'DNI', docNumber: '12345678', name: 'Rosa' });
    expect(sale.voided).toEqual({ reason: 'Error', user: 'Beto', at: '2026-12-17T16:00:00.000Z' });
    expect(sale.returns).toEqual([{ id: 'r1', at: '2026-12-17T15:30:00.000Z', user: 'Beto', reason: 'Roto', refundCents: 140, refundMethod: 'efectivo', lines: [{ productId: 'p1', name: 'Uno', quantity: 1, amountCents: 140 }] }]);
    expect(sale.discount).toEqual({ kind: 'amount', value: 100, reason: 'Redondeo', cents: 100, user: 'Dueña' });
  });

  it('lo que viaja a register_sale', () => {
    const args = saleRpcArgs({
      cashier: 'Dueña',
      customer: { docType: 'RUC', docNumber: ' 20123456789 ', name: ' Tienda SAC ' },
      lines: [
        { productId: 'p1', quantity: 2, discount: { kind: 'percent', value: 5, reason: 'Amigo', approvedBy: 'Otro' } },
        { productId: 'p2', quantity: 1, discount: { kind: 'amount', value: 20, reason: 'Promo', promotionId: 'pr1' } },
      ],
      saleDiscount: { kind: 'amount', value: 50, reason: 'Redondeo' },
      payments: [{ method: 'efectivo', amountCents: 500, receivedCents: 600, changeCents: 100 }, { method: 'tarjeta', amountCents: 10, reference: ' ' }],
    });
    expect(args).toEqual({
      p_lines: [{ product_id: 'p1', quantity: 2, discount: { kind: 'percent', value: 5, reason: 'Amigo' } }, { product_id: 'p2', quantity: 1 }],
      p_payments: [{ method: 'efectivo', amount_cents: 500, received_cents: 600, change_cents: 100 }, { method: 'tarjeta', amount_cents: 10 }],
      p_customer: { doc_type: 'RUC', doc_number: '20123456789', name: 'Tienda SAC' },
      p_sale_discount: { kind: 'amount', value: 50, reason: 'Redondeo' },
    });
  });

  it('turnos abierto y cerrado', () => {
    expect(shiftFromRow({ id: 't1', opened_at: '2026-12-17T13:00:00+00:00', opened_by_name: 'Dueña', opening_float_cents: 5000, closed_at: null })).toEqual({
      id: 't1', openedAt: '2026-12-17T13:00:00.000Z', openedBy: 'Dueña', openingFloatCents: 5000,
    });
    const closed = shiftFromRow({ id: 't2', opened_at: '2026-12-17T13:00:00+00:00', opened_by_name: 'Dueña', opening_float_cents: 5000, closed_at: '2026-12-17T21:00:00+00:00', closed_by_name: 'Beto',
      counted_cents: 9000, expected_cents: 9500, difference_cents: -500, sales_count: 12, note: 'Faltan 5 soles', count: { '2000': 4, '1000': 1 } });
    expect(closed.closed).toEqual({ at: '2026-12-17T21:00:00.000Z', by: 'Beto', countedCents: 9000, expectedCents: 9500, differenceCents: -500, salesCount: 12, note: 'Faltan 5 soles', count: { '2000': 4, '1000': 1 } });
  });

  it('efectivo y fiado', () => {
    expect(cashMoveFromRow({ id: 'm1', shift_id: 't1', created_at: '2026-12-17T14:00:00+00:00', direction: 'out', amount_cents: 300, reason: 'Compra menor', user_id: 'u1', user_name: null, supplier_payment_id: 'sp1' }, nameOf))
      .toEqual({ id: 'm1', at: '2026-12-17T14:00:00.000Z', shiftId: 't1', direction: 'out', amountCents: 300, reason: 'Compra menor', user: 'Dueña', supplierPaymentId: 'sp1' });
    expect(creditAccountFromRow({ doc_type: 'DNI', doc_number: '1', name: null, charged_cents: '2000', refunded_cents: 0, paid_cents: 500, balance_cents: 1500, limit_cents: 3000, last_at: '2026-12-17T14:00:00+00:00', oldest_unpaid_at: '2026-12-10T14:00:00+00:00' }))
      .toEqual({ docType: 'DNI', docNumber: '1', name: '', chargedCents: 2000, refundedCents: 0, paidCents: 500, balanceCents: 1500, limitCents: 3000, lastAt: '2026-12-17T14:00:00.000Z', oldestUnpaidAt: '2026-12-10T14:00:00.000Z' });
    // Sin deuda no hay «deuda más antigua».
    expect(creditAccountFromRow({ doc_type: 'DNI', doc_number: '1', balance_cents: 0, oldest_unpaid_at: '2026-12-10T14:00:00+00:00' }).oldestUnpaidAt).toBeUndefined();
    expect(creditPaymentFromRow({ id: 'a1', customer_id: 'c1', created_at: '2026-12-17T14:00:00+00:00', amount_cents: 500, method: 'yape', reference: 'OP', note: null, user_name: 'Beto' }, { id: 'c1', doc_type: 'CE', doc_number: 'X1234567' }))
      .toEqual({ id: 'a1', docType: 'CE', docNumber: 'X1234567', at: '2026-12-17T14:00:00.000Z', amountCents: 500, method: 'yape', reference: 'OP', user: 'Beto' });
    expect(statementEntryFromRow({ at: '2026-12-17T14:00:00+00:00', kind: 'abono', detail: 'Abono (yape)', charge_cents: 0, credit_cents: 500, balance_cents: '1500' }))
      .toEqual({ at: '2026-12-17T14:00:00.000Z', kind: 'abono', detail: 'Abono (yape)', chargeCents: 0, creditCents: 500, balanceCents: 1500 });
  });
});
