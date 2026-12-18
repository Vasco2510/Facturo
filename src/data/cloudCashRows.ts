/**
 * Caja en la nube (bloque 175): de las filas de la base (ventas, turnos, efectivo y fiado) a los tipos de la app y lo que
 * recibe `register_sale`. Funciones puras: las prueba `cloudCashRows.test.ts` y las usa `SupabaseRepository`.
 */
import type { CashMove } from '../domain/cashMoves';
import type { CreditAccount, CreditPayment, StatementEntry } from '../domain/credit';
import { isAutoDiscount, type AppliedDiscount, type DiscountInput } from '../domain/discount';
import type { CashShift } from '../domain/shifts';
import type { NewSaleInput, Payment, PaymentMethod, Sale, SaleLine } from '../domain/types';
import type { CloudRow } from './cloudDb';
import { customerFromRow, isoOf, type NameOf } from './cloudRows';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
const numOrUndef = (v: unknown): number | undefined => (v == null || v === '' ? undefined : num(v));
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const METHODS: PaymentMethod[] = ['efectivo', 'tarjeta', 'yape', 'plin', 'transferencia', 'fiado'];
const methodOf = (v: unknown): PaymentMethod => (METHODS.includes(v as PaymentMethod) ? (v as PaymentMethod) : 'efectivo');

/** Las filas de una venta tal como las leen las tablas `sales`, `sale_items`, `payments` y las devoluciones. */
export interface SaleRows {
  sale: CloudRow;
  items: CloudRow[];
  payments: CloudRow[];
  returns: CloudRow[];
  returnItems: CloudRow[];
  customer: CloudRow | null;
}

function lineDiscount(i: CloudRow, saleRow: CloudRow, nameOf: NameOf): AppliedDiscount | undefined {
  const cents = num(i.discount_cents ?? 0);
  if (!(cents > 0)) return undefined;
  const auto = i.promotion_id != null || i.wholesale === true;
  const d: AppliedDiscount = {
    kind: i.discount_kind === 'percent' ? 'percent' : 'amount',
    value: num(i.discount_value ?? 0),
    reason: String(i.discount_reason ?? ''),
    cents,
    // La base no guarda quién autorizó cada línea: es quien autorizó los descuentos de la venta, o el cajero.
    user: !auto && saleRow.discount_by != null ? nameOf(saleRow.discount_by) : String(saleRow.cashier_name ?? ''),
  };
  if (i.promotion_id != null) d.promotionId = String(i.promotion_id);
  if (i.wholesale === true) d.wholesale = true;
  return d;
}

/** Una venta de la app a partir de sus filas. Las líneas salen en el orden en que se escanearon (`line_no`). */
export function saleFromRows(x: SaleRows, nameOf: NameOf): Sale {
  const s = x.sale;
  const lines: SaleLine[] = [...x.items]
    .sort((a, b) => num(a.line_no) - num(b.line_no))
    .map((i) => {
      const line: SaleLine = {
        productId: String(i.product_id),
        barcode: String(i.barcode ?? ''),
        name: String(i.name ?? ''),
        unitPriceCents: num(i.unit_price_cents),
        quantity: num(i.quantity),
        lineTotalCents: num(i.line_total_cents),
      };
      const d = lineDiscount(i, s, nameOf);
      if (d) line.discount = d;
      const cost = numOrUndef(i.unit_cost_cents);
      if (cost != null) line.unitCostCents = cost;
      const combo = arr(i.combo).map((c) => c as CloudRow).map((c) => ({ productId: String(c.product_id), quantity: num(c.quantity) }));
      if (combo.length) line.combo = combo;
      if (i.no_stock === true) line.noStock = true;
      return line;
    });
  let customer: Sale['customer'] = null;
  if (x.customer && x.customer.doc_type !== 'NONE') {
    const c = customerFromRow(x.customer);
    customer = { docType: c.docType, docNumber: c.docNumber, ...(c.name ? { name: c.name } : {}) };
  }
  const sale: Sale = {
    id: String(s.id),
    number: num(s.number),
    createdAt: isoOf(s.created_at),
    cashier: String(s.cashier_name ?? ''),
    customer,
    lines,
    subtotalCents: num(s.subtotal_cents),
    taxCents: num(s.tax_cents),
    totalCents: num(s.total_cents),
    payments: x.payments.map((p): Payment => {
      const pay: Payment = { method: methodOf(p.method), amountCents: num(p.amount_cents) };
      const received = numOrUndef(p.received_cents);
      const change = numOrUndef(p.change_cents);
      if (received != null) pay.receivedCents = received;
      if (change != null) pay.changeCents = change;
      const ref = str(p.reference);
      if (ref) pay.reference = ref;
      return pay;
    }),
    status: s.status === 'voided' ? 'voided' : 'completed',
  };
  if (sale.status === 'voided') sale.voided = { reason: String(s.void_reason ?? ''), user: nameOf(s.voided_by), at: isoOf(s.voided_at) };
  const returns = [...x.returns].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (returns.length) {
    sale.returns = returns.map((r) => ({
      id: String(r.id),
      at: isoOf(r.created_at),
      user: nameOf(r.user_id),
      reason: String(r.reason ?? ''),
      lines: x.returnItems.filter((ri) => ri.return_id === r.id).map((ri) => ({
        productId: String(ri.product_id), name: String(ri.name ?? ''), quantity: num(ri.quantity), amountCents: num(ri.amount_cents),
      })),
      refundCents: num(r.refund_cents),
      refundMethod: methodOf(r.refund_method),
    }));
  }
  if (num(s.discount_cents ?? 0) > 0) {
    sale.discount = {
      kind: s.discount_kind === 'percent' ? 'percent' : 'amount',
      value: num(s.discount_value ?? 0),
      reason: String(s.discount_reason ?? ''),
      cents: num(s.discount_cents),
      user: s.discount_by != null ? nameOf(s.discount_by) : sale.cashier,
    };
  }
  return sale;
}

/**
 * Lo que recibe `register_sale` (0010): las líneas con su descuento manual (uno de promoción o de precio por mayor
 * no viaja: la base lo recalcula), los pagos y el cliente. El cajero lo pone la base con la sesión.
 */
export function saleRpcArgs(input: NewSaleInput): Record<string, unknown> {
  const disc = (d: DiscountInput) => ({ kind: d.kind, value: d.value, reason: d.reason });
  const customer = input.customer && input.customer.docType !== 'NONE' ? input.customer : null;
  return {
    p_lines: input.lines.map((l) => ({
      product_id: l.productId,
      quantity: l.quantity,
      ...(l.discount && !isAutoDiscount(l.discount) ? { discount: disc(l.discount) } : {}),
      // Granel (bloque 151): la base recalcula cantidad y total con el catálogo (forma, monto o porción).
      ...(l.bulk ? { bulk: { form: l.bulk.form, ...(l.bulk.form === 'amount' ? { amount_cents: l.bulk.amountCents } : {}), ...(l.bulk.form === 'portion' ? { portion_id: l.bulk.portionId, count: l.bulk.count ?? 1 } : {}) } } : {}),
    })),
    p_payments: input.payments.map((p) => ({
      method: p.method,
      amount_cents: p.amountCents,
      ...(p.receivedCents != null ? { received_cents: p.receivedCents } : {}),
      ...(p.changeCents != null ? { change_cents: p.changeCents } : {}),
      ...(p.reference?.trim() ? { reference: p.reference.trim() } : {}),
    })),
    p_customer: customer ? { doc_type: customer.docType, doc_number: customer.docNumber.trim(), name: customer.name?.trim() || null } : null,
    p_sale_discount: input.saleDiscount && !isAutoDiscount(input.saleDiscount) ? disc(input.saleDiscount) : null,
  };
}

export function shiftFromRow(r: CloudRow): CashShift {
  const shift: CashShift = {
    id: String(r.id),
    openedAt: isoOf(r.opened_at),
    openedBy: String(r.opened_by_name ?? ''),
    openingFloatCents: num(r.opening_float_cents),
  };
  if (r.closed_at != null) {
    const note = str(r.note);
    const count = r.count && typeof r.count === 'object' && !Array.isArray(r.count) ? (r.count as Record<string, number>) : null;
    shift.closed = {
      at: isoOf(r.closed_at),
      by: String(r.closed_by_name ?? ''),
      countedCents: num(r.counted_cents),
      expectedCents: num(r.expected_cents),
      differenceCents: num(r.difference_cents),
      salesCount: num(r.sales_count ?? 0),
      ...(note ? { note } : {}),
      ...(count && Object.keys(count).length ? { count } : {}),
    };
  }
  return shift;
}

export function cashMoveFromRow(r: CloudRow, nameOf: NameOf): CashMove {
  const m: CashMove = {
    id: String(r.id),
    at: isoOf(r.created_at),
    shiftId: String(r.shift_id),
    direction: r.direction === 'out' ? 'out' : 'in',
    amountCents: num(r.amount_cents),
    reason: String(r.reason ?? ''),
    user: str(r.user_name) ?? nameOf(r.user_id),
  };
  const sp = str(r.supplier_payment_id);
  if (sp) m.supplierPaymentId = sp;
  return m;
}

/** Una fila de la vista `credit_accounts`. */
export function creditAccountFromRow(r: CloudRow): CreditAccount {
  const a: CreditAccount = {
    docType: String(r.doc_type) as CreditAccount['docType'],
    docNumber: String(r.doc_number ?? ''),
    name: str(r.name) ?? '',
    chargedCents: num(r.charged_cents ?? 0),
    refundedCents: num(r.refunded_cents ?? 0),
    paidCents: num(r.paid_cents ?? 0),
    balanceCents: num(r.balance_cents ?? 0),
    lastAt: isoOf(r.last_at),
  };
  const limit = numOrUndef(r.limit_cents);
  if (limit != null) a.limitCents = limit;
  const oldest = str(r.oldest_unpaid_at);
  if (oldest && a.balanceCents > 0) a.oldestUnpaidAt = isoOf(oldest);
  return a;
}

/** Un abono; `customer` es la fila de `customers` a la que pertenece. */
export function creditPaymentFromRow(r: CloudRow, customer: CloudRow | undefined): CreditPayment {
  const p: CreditPayment = {
    id: String(r.id),
    docType: String(customer?.doc_type ?? 'DNI') as CreditPayment['docType'],
    docNumber: String(customer?.doc_number ?? ''),
    at: isoOf(r.created_at),
    amountCents: num(r.amount_cents),
    method: methodOf(r.method) as CreditPayment['method'],
    user: String(r.user_name ?? ''),
  };
  const ref = str(r.reference);
  if (ref) p.reference = ref;
  const note = str(r.note);
  if (note) p.note = note;
  return p;
}

/** Una fila de la vista `credit_statement`. */
export function statementEntryFromRow(r: CloudRow): StatementEntry {
  return {
    at: isoOf(r.at),
    kind: r.kind === 'devolucion' ? 'devolucion' : r.kind === 'abono' ? 'abono' : 'venta',
    detail: String(r.detail ?? ''),
    chargeCents: num(r.charge_cents ?? 0),
    creditCents: num(r.credit_cents ?? 0),
    balanceCents: num(r.balance_cents ?? 0),
  };
}
