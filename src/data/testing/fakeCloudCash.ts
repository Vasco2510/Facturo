/**
 * La parte de caja de la base falsa (bloque 175): imita las funciones de las migraciones 0002–0010 que usa
 * `SupabaseRepository` para vender, anular, devolver, turnos, efectivo y fiado, y las vistas de fiado. Para decidir
 * montos y mensajes reutiliza las reglas del dominio de la app (las mismas que usa `LocalRepository`); las reglas
 * reales de la base las prueban las pruebas SQL (`supabase/tests`). Aquí lo que importa es que `SupabaseRepository`
 * llame bien, lea bien lo que la base devuelve y se comporte igual que el backend local (pruebas de contrato).
 */
import { sellFromRef } from '../../domain/bulk';
import { cashMoveProblem } from '../../domain/cashMoves';
import { countTotal } from '../../domain/cashCount';
import { creditAccounts, creditBalance, creditPaymentProblem, creditSaleProblem, creditStatement, saleCreditCents, saleCreditRefundCents } from '../../domain/credit';
import { validateCustomer } from '../../domain/customer';
import { discountCents, discountProblem } from '../../domain/discount';
import { formatPEN } from '../../domain/money';
import { planReturn, returnableQty } from '../../domain/returns';
import { shiftCash } from '../../domain/shifts';
import type { Customer, Sale } from '../../domain/types';
import { cashMoveFromRow, creditPaymentFromRow, saleFromRows } from '../cloudCashRows';
import type { CloudResult, CloudRow } from '../cloudDb';
import { bulkFromRow, nameLookup } from '../cloudRows';
import type { FakeCloudDb } from './fakeCloudDb';

const clone = <T>(v: T): T => structuredClone(v);
const ok = <T>(data: T): Promise<CloudResult<T>> => Promise.resolve({ data, error: null });
const fail = (message: string): Promise<CloudResult<unknown>> => Promise.resolve({ data: null, error: { message, code: 'P0001' } });
const round3 = (n: number) => Math.round(n * 1000) / 1000;

class Reject extends Error {}
function reject(m: string): never {
  throw new Reject(m);
}

export const CASH_TABLES = ['sales', 'sale_items', 'payments', 'sale_returns', 'sale_return_items', 'cash_shifts', 'cash_moves', 'credit_payments'];
export const CASH_FUNCTIONS = ['register_sale', 'void_sale', 'return_items', 'open_shift', 'close_shift', 'register_cash_move', 'register_credit_payment', 'set_credit_limit'];

export class FakeCash {
  private saleSeq = 0;

  constructor(private db: FakeCloudDb) {}

  private t(name: string): CloudRow[] {
    return this.db.tables[name];
  }

  private who(): string {
    return this.db.team.find((m) => m.id === this.db.userId)?.display_name ?? 'Sistema';
  }

  private nameOf() {
    return nameLookup(this.db.team);
  }

  /** Todas las ventas como las ve la app. */
  sales(): Sale[] {
    const nameOf = this.nameOf();
    return [...this.t('sales')].sort((a, b) => Number(a.number) - Number(b.number)).map((s) => {
      const returns = this.t('sale_returns').filter((r) => r.sale_id === s.id);
      return saleFromRows({
        sale: s,
        items: this.t('sale_items').filter((i) => i.sale_id === s.id),
        payments: this.t('payments').filter((p) => p.sale_id === s.id),
        returns,
        returnItems: this.t('sale_return_items').filter((ri) => returns.some((r) => r.id === ri.return_id)),
        customer: this.t('customers').find((c) => c.id === s.customer_id) ?? null,
      }, nameOf);
    });
  }

  private creditPayments() {
    return this.t('credit_payments').map((p) => creditPaymentFromRow(p, this.t('customers').find((c) => c.id === p.customer_id)));
  }

  private cashMoves() {
    const nameOf = this.nameOf();
    return this.t('cash_moves').map((m) => cashMoveFromRow(m, nameOf));
  }

  private customers(): Customer[] {
    return this.t('customers').map((c) => ({
      docType: c.doc_type as Customer['docType'], docNumber: String(c.doc_number),
      ...(c.name ? { name: String(c.name) } : {}), ...(c.credit_limit_cents != null ? { creditLimitCents: Number(c.credit_limit_cents) } : {}),
    }));
  }

  /** Las vistas credit_accounts y credit_statement de la 0008/0009. */
  view(name: 'credit_accounts' | 'credit_statement'): CloudRow[] {
    const sales = this.sales();
    const payments = this.creditPayments();
    if (name === 'credit_accounts') {
      return creditAccounts(sales, payments, this.customers()).map((a) => ({
        doc_type: a.docType, doc_number: a.docNumber, name: a.name || null, charged_cents: a.chargedCents, refunded_cents: a.refundedCents,
        paid_cents: a.paidCents, balance_cents: a.balanceCents, limit_cents: a.limitCents ?? null, last_at: a.lastAt || null,
        oldest_unpaid_at: a.oldestUnpaidAt ?? null,
      }));
    }
    return this.customers().flatMap((c) => creditStatement(sales, payments, c).map((e) => ({
      doc_type: c.docType, doc_number: c.docNumber, at: e.at, kind: e.kind, detail: e.detail,
      charge_cents: e.chargeCents, credit_cents: e.creditCents, balance_cents: e.balanceCents,
    })));
  }

  async call(fn: string, args: Record<string, unknown>): Promise<CloudResult<unknown>> {
    try {
      switch (fn) {
        case 'register_sale': return ok(this.registerSale(args));
        case 'void_sale': return ok(this.voidSale(args));
        case 'return_items': return ok(this.returnItems(args));
        case 'open_shift': return ok(this.openShift(args));
        case 'close_shift': return ok(this.closeShift(args));
        case 'register_cash_move': return ok(this.registerCashMove(args));
        case 'register_credit_payment': return ok(this.registerCreditPayment(args));
        case 'set_credit_limit': return ok(this.setCreditLimit(args));
        default: return fail(`función desconocida ${fn}`);
      }
    } catch (e) {
      if (e instanceof Reject) return fail(e.message);
      throw e;
    }
  }

  // ───────────── Stock (pos_move_stock) ─────────────

  private parts(productId: string, qty: number, combo?: { product_id: string; quantity: number }[] | null): { productId: string; qty: number }[] {
    const own = this.t('combo_items').filter((c) => c.combo_id === productId);
    const list = combo?.length ? combo.map((c) => ({ id: c.product_id, quantity: c.quantity })) : own.map((c) => ({ id: String(c.part_id), quantity: Number(c.quantity) }));
    if (!list.length) return [{ productId, qty }];
    return list.map((c) => ({ productId: c.id, qty: round3(qty * c.quantity) }));
  }

  private move(productId: string, type: 'sale' | 'return' | 'void', qty: number, saleId: string, note: string, combo?: { product_id: string; quantity: number }[] | null) {
    for (const part of this.parts(productId, qty, combo)) {
      const p = this.t('products').find((x) => x.id === part.productId);
      if (!p) continue;
      p.stock = round3(Number(p.stock) + part.qty);
      this.t('stock_movements').push({ id: this.db.nextId(), product_id: p.id, type, quantity: part.qty, stock_after: p.stock, sale_id: saleId, note, user_id: this.db.userId, created_at: this.db.nowIso() });
    }
  }

  // ───────────── Venta ─────────────

  private registerSale(a: Record<string, unknown>): CloudRow {
    const lines = a.p_lines as CloudRow[];
    const payments = a.p_payments as CloudRow[];
    if (!Array.isArray(lines) || !lines.length) reject('El carrito está vacío');
    if (!Array.isArray(payments) || !payments.length) reject('Falta el medio de pago');
    // Junta líneas repetidas.
    const byProduct = new Map<string, { qty: number; n: number; discount: CloudRow | null; bulk: CloudRow | null }>();
    for (const l of lines) {
      const q = Number(l.quantity);
      if (!(q > 0)) reject('Cantidad inválida');
      const id = String(l.product_id);
      const d = l.discount && typeof l.discount === 'object' ? (l.discount as CloudRow) : null;
      const cur = byProduct.get(id);
      const bulk = l.bulk && typeof l.bulk === 'object' ? (l.bulk as CloudRow) : null;
      if (cur && (d || cur.discount)) reject('Producto repetido con descuento: júntalo en una sola línea');
      if (cur && (bulk || cur.bulk)) reject('Producto a granel repetido: júntalo en una sola línea');
      byProduct.set(id, { qty: round3((cur?.qty ?? 0) + q), n: (cur?.n ?? 0) + 1, discount: d ?? cur?.discount ?? null, bulk });
    }
    const priced = [...byProduct.entries()].map(([id, l], ord) => {
      const p = this.t('products').find((x) => x.id === id && x.active);
      if (!p) return reject(`Producto no disponible: ${id}`);
      if (p!.unit === 'und' && l.qty !== Math.trunc(l.qty)) reject(`${p!.name} se vende por unidades enteras`);
      const unit = Number(p!.price_cents);
      let qty = l.qty;
      let gross = Math.round(unit * qty);
      let fixed = false;
      let noStock = false;
      if (l.bulk) {
        // pos_bulk_line de la 0030: cantidad y total salen del catálogo.
        const b = sellFromRef(
          { name: String(p!.name), priceCents: unit, unit: p!.unit as 'und' | 'kg', bulk: bulkFromRow(p!.bulk) },
          { form: l.bulk.form as 'weight' | 'amount' | 'portion', quantity: qty, amountCents: Number(l.bulk.amount_cents), portionId: l.bulk.portion_id as string | undefined, count: l.bulk.count == null ? undefined : Number(l.bulk.count) },
        );
        if ('error' in b) return reject(b.error);
        qty = b.quantity;
        gross = b.totalCents;
        fixed = b.form !== 'weight';
        noStock = bulkFromRow(p!.bulk)?.stockControl === 'none';
      }
      let disc = 0;
      let wholesale = false;
      let reason: string | null = null;
      if (l.discount) {
        const d = { kind: l.discount.kind as 'amount' | 'percent', value: Number(l.discount.value), reason: String(l.discount.reason ?? '') };
        const problem = discountProblem(d, gross);
        if (problem) reject(`${p!.name}: ${problem}`);
        disc = discountCents(d, gross);
        reason = d.reason.trim();
      } else if (!fixed) {
        // Precio por mayor: el escalón más alto alcanzado.
        const tier = this.t('wholesale_tiers').filter((t) => t.product_id === id && Number(t.min_qty) <= qty && Number(t.price_cents) < unit)
          .sort((x, y) => Number(y.min_qty) - Number(x.min_qty))[0];
        if (tier) {
          disc = Math.round((unit - Number(tier.price_cents)) * qty);
          wholesale = true;
          reason = `Por mayor: desde ${tier.min_qty} a ${tier.price_cents}`;
        }
      }
      return { id, p: p!, ord: ord + 1, qty, noStock, unit, gross, disc, wholesale, reason, manual: l.discount };
    });
    const grossTotal = priced.reduce((x, l) => x + l.gross, 0);
    const lineDisc = priced.reduce((x, l) => x + l.disc, 0);
    let saleDisc = 0;
    const sd = a.p_sale_discount && typeof a.p_sale_discount === 'object' ? (a.p_sale_discount as CloudRow) : null;
    if (sd) {
      const d = { kind: sd.kind as 'amount' | 'percent', value: Number(sd.value), reason: String(sd.reason ?? '') };
      const problem = discountProblem(d, grossTotal - lineDisc);
      if (problem) reject(`Descuento a la venta: ${problem}`);
      saleDisc = discountCents(d, grossTotal - lineDisc);
    }
    const total = grossTotal - lineDisc - saleDisc;

    // Cliente
    const c = a.p_customer && typeof a.p_customer === 'object' ? (a.p_customer as CloudRow) : null;
    const customerIn: Customer | null = c ? { docType: c.doc_type as Customer['docType'], docNumber: String(c.doc_number ?? '').trim(), ...(c.name ? { name: String(c.name) } : {}) } : null;
    const customerErr = validateCustomer(customerIn, total);
    if (customerErr) reject(customerErr);
    // Pagos
    if (payments.reduce((x, p) => x + Number(p.amount_cents), 0) !== total) reject('Los pagos no cubren el total exacto');
    let customerRow: CloudRow | null = null;
    if (customerIn) {
      customerRow = this.t('customers').find((x) => x.doc_type === customerIn.docType && x.doc_number === customerIn.docNumber) ?? null;
      const name = customerIn.name?.trim() || null;
      if (customerRow) {
        if (name) customerRow.name = name;
      } else {
        customerRow = { id: this.db.nextId(), doc_type: customerIn.docType, doc_number: customerIn.docNumber, name, credit_limit_cents: null, created_at: this.db.nowIso() };
        this.t('customers').push(customerRow);
      }
    }
    if (payments.some((p) => p.method === 'fiado')) {
      const who: Customer | null = customerRow ? { docType: customerRow.doc_type as Customer['docType'], docNumber: String(customerRow.doc_number), ...(customerRow.name ? { name: String(customerRow.name) } : {}) } : null;
      const balance = creditBalance(this.sales(), this.creditPayments(), who ?? { docType: 'NONE', docNumber: '' });
      const problem = creditSaleProblem(payments.map((p) => ({ method: p.method as 'fiado', amountCents: Number(p.amount_cents) })), who, balance, customerRow?.credit_limit_cents == null ? undefined : Number(customerRow.credit_limit_cents));
      if (problem) reject(problem);
    }

    const sub = Math.round(total / 1.18);
    const sale: CloudRow = {
      id: this.db.nextId(), number: ++this.saleSeq, created_at: this.db.nowIso(), cashier_id: this.db.userId, cashier_name: this.who(),
      customer_id: customerRow?.id ?? null, gross_cents: grossTotal, subtotal_cents: sub, tax_cents: total - sub, total_cents: total, status: 'completed',
      discount_kind: sd ? sd.kind : null, discount_value: sd ? Number(sd.value) : null, discount_reason: sd ? String(sd.reason).trim() : null,
      discount_cents: saleDisc, discount_by: sd || priced.some((l) => l.manual) ? this.db.userId : null, discount_via_pin: false,
      voided_at: null, voided_by: null, void_reason: null,
    };
    this.t('sales').push(sale);
    for (const l of priced) {
      const combo = this.t('combo_items').filter((x) => x.combo_id === l.id).sort((x, y) => String(x.part_id).localeCompare(String(y.part_id))).map((x) => ({ product_id: x.part_id, quantity: x.quantity }));
      if (!l.noStock) this.move(l.id, 'sale', -l.qty, String(sale.id), `Venta #${sale.number}`);
      this.t('sale_items').push({
        id: this.db.nextId(), sale_id: sale.id, line_no: l.ord, product_id: l.id, barcode: l.p.barcode, name: l.p.name, unit: l.p.unit,
        unit_price_cents: l.unit, quantity: l.qty, line_total_cents: l.gross,
        discount_kind: l.disc > 0 ? (l.wholesale ? 'amount' : l.manual?.kind ?? 'amount') : null,
        discount_value: l.disc > 0 ? (l.wholesale ? l.disc : Number(l.manual?.value)) : null,
        discount_reason: l.reason, discount_cents: l.disc, promotion_id: null, wholesale: l.wholesale,
        unit_cost_cents: l.p.cost_cents ?? null, combo: combo.length ? combo : null, no_stock: l.noStock,
      });
    }
    for (const p of payments) {
      this.t('payments').push({
        id: this.db.nextId(), sale_id: sale.id, method: p.method, amount_cents: p.amount_cents, received_cents: p.received_cents ?? null,
        change_cents: p.change_cents ?? null, reference: typeof p.reference === 'string' && p.reference.trim() ? p.reference.trim() : null,
      });
    }
    return clone(sale);
  }

  private saleRow(id: unknown): CloudRow {
    return this.t('sales').find((s) => s.id === id) ?? reject('Venta no encontrada');
  }

  private saleObject(row: CloudRow): Sale {
    return this.sales().find((s) => s.id === row.id)!;
  }

  private voidSale(a: Record<string, unknown>): CloudRow {
    const reason = String(a.p_reason ?? '').trim();
    if (reason.length < 3) reject('Escribe el motivo de la anulación');
    if (reason.length > 200) reject('El motivo es muy largo (máx. 200 caracteres)');
    const row = this.saleRow(a.p_sale_id);
    if (row.status === 'voided') reject(`La venta #${row.number} ya estaba anulada`);
    const sale = this.saleObject(row);
    for (const [productId, left] of returnableQty(sale)) {
      if (left <= 0) continue;
      const item = this.t('sale_items').find((i) => i.sale_id === row.id && i.product_id === productId);
      if (item?.no_stock === true) continue;
      this.move(productId, 'void', left, String(row.id), `Anulación venta #${row.number}: ${reason}`, item?.combo as { product_id: string; quantity: number }[] | null);
    }
    Object.assign(row, { status: 'voided', voided_at: this.db.nowIso(), voided_by: this.db.userId, void_reason: reason });
    return clone(row);
  }

  private returnItems(a: Record<string, unknown>): CloudRow {
    const reason = String(a.p_reason ?? '').trim();
    if (reason.length < 3) reject('Escribe el motivo de la devolución');
    if (reason.length > 200) reject('El motivo es muy largo (máx. 200 caracteres)');
    const row = this.saleRow(a.p_sale_id);
    const sale = this.saleObject(row);
    const wanted = (a.p_lines as CloudRow[]).map((l) => ({ productId: String(l.product_id), quantity: Number(l.quantity) }));
    const plan = planReturn(sale, wanted);
    if ('error' in plan) reject(plan.error);
    const method = String(a.p_refund_method);
    if (method === 'fiado') {
      const left = saleCreditCents(sale) - saleCreditRefundCents(sale);
      if (left <= 0) reject('Esta venta no fue fiada: devuelve con otro medio');
      if (plan.refundCents > left) reject(`Solo se fiaron ${formatPEN(left)} en esta venta: devuelve el resto con otro medio`);
    }
    const ret: CloudRow = { id: this.db.nextId(), sale_id: row.id, created_at: this.db.nowIso(), reason, refund_method: method, refund_cents: plan.refundCents, user_id: this.db.userId, via_pin: false };
    this.t('sale_returns').push(ret);
    for (const l of plan.lines) {
      this.t('sale_return_items').push({ id: this.db.nextId(), return_id: ret.id, product_id: l.productId, name: l.name, quantity: l.quantity, amount_cents: l.amountCents });
      const item = this.t('sale_items').find((i) => i.sale_id === row.id && i.product_id === l.productId);
      if (item?.no_stock === true) continue;
      this.move(l.productId, 'return', l.quantity, String(row.id), `Devolución venta #${row.number}: ${reason}`, item?.combo as { product_id: string; quantity: number }[] | null);
    }
    return clone(ret);
  }

  // ───────────── Turnos y efectivo ─────────────

  openShiftRow(): CloudRow | undefined {
    return this.t('cash_shifts').find((s) => s.closed_at == null);
  }

  private openShift(a: Record<string, unknown>): CloudRow {
    const f = a.p_opening_float_cents;
    if (typeof f !== 'number' || f < 0) reject('Fondo inicial inválido');
    if (this.openShiftRow()) reject('Ya hay un turno abierto: ciérralo primero');
    const s: CloudRow = {
      id: this.db.nextId(), opened_at: this.db.nowIso(), opened_by: this.db.userId, opened_by_name: this.who(), opening_float_cents: f,
      closed_at: null, closed_by: null, closed_by_name: null, counted_cents: null, expected_cents: null, difference_cents: null, sales_count: null,
      note: null, count: null, credit_cash_cents: null, moves_in_cents: null, moves_out_cents: null,
    };
    this.t('cash_shifts').push(s);
    return clone(s);
  }

  expectedNow(s: CloudRow, atIso: string) {
    return shiftCash(this.sales(), Number(s.opening_float_cents), String(s.opened_at), atIso + '￿', this.creditPayments(), this.cashMoves().filter((m) => m.shiftId === s.id));
  }

  private closeShift(a: Record<string, unknown>): CloudRow {
    const counted = a.p_counted_cents;
    if (typeof counted !== 'number' || counted < 0) reject('Monto contado inválido');
    const note = typeof a.p_note === 'string' ? a.p_note.trim() : '';
    if (note.length > 200) reject('La nota es muy larga (máx. 200 caracteres)');
    const count = a.p_count && typeof a.p_count === 'object' ? (a.p_count as Record<string, number>) : null;
    if (count && countTotal(count) !== counted) reject('El conteo por billetes y monedas no suma lo contado');
    const s = this.openShiftRow() ?? reject('No hay un turno abierto');
    const at = this.db.nowIso();
    const e = this.expectedNow(s, at);
    if (counted !== e.expectedCents && note.length < 3) reject('Hay diferencia: escribe una nota (por ejemplo, qué pasó)');
    Object.assign(s, {
      closed_at: at, closed_by: this.db.userId, closed_by_name: this.who(), counted_cents: counted, expected_cents: e.expectedCents,
      difference_cents: counted - e.expectedCents, sales_count: e.salesCount, note: note || null,
      count: count && Object.keys(count).length ? count : null, credit_cash_cents: e.creditCashCents, moves_in_cents: e.movesInCents, moves_out_cents: e.movesOutCents,
    });
    return clone(s);
  }

  private registerCashMove(a: Record<string, unknown>): CloudRow {
    const s = this.openShiftRow() ?? reject('Abre un turno para registrar efectivo');
    const at = this.db.nowIso();
    const problem = cashMoveProblem({ direction: String(a.p_direction), amountCents: Number(a.p_amount_cents), reason: String(a.p_reason ?? '') }, this.expectedNow(s, at).expectedCents);
    if (problem) reject(problem);
    const m: CloudRow = { id: this.db.nextId(), shift_id: s.id, direction: a.p_direction, amount_cents: a.p_amount_cents, reason: String(a.p_reason).trim(), user_id: this.db.userId, user_name: this.who(), created_at: at, supplier_payment_id: null };
    this.t('cash_moves').push(m);
    return clone(m);
  }

  // ───────────── Fiado ─────────────

  private customerRow(a: Record<string, unknown>): CloudRow {
    return this.t('customers').find((c) => c.doc_type === a.p_doc_type && c.doc_number === String(a.p_doc_number ?? '').trim()) ?? reject('Cliente no encontrado');
  }

  private registerCreditPayment(a: Record<string, unknown>): CloudRow {
    const c = this.customerRow(a);
    const balance = creditBalance(this.sales(), this.creditPayments(), { docType: c.doc_type as Customer['docType'], docNumber: String(c.doc_number) });
    const problem = creditPaymentProblem(Number(a.p_amount_cents), a.p_method as 'efectivo', balance);
    if (problem) reject(problem);
    const p: CloudRow = {
      id: this.db.nextId(), customer_id: c.id, created_at: this.db.nowIso(), amount_cents: a.p_amount_cents, method: a.p_method,
      reference: a.p_reference ?? null, note: a.p_note ?? null, user_id: this.db.userId, user_name: this.who(),
    };
    this.t('credit_payments').push(p);
    return clone(p);
  }

  private setCreditLimit(a: Record<string, unknown>): CloudRow {
    const limit = a.p_limit_cents as number | null;
    if (limit != null && limit < 0) reject('Tope de fiado inválido');
    const c = this.customerRow(a);
    c.credit_limit_cents = limit;
    return clone(c);
  }
}
