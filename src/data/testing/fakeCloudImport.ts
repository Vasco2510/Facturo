/**
 * `import_history` de la base falsa (bloque 177): imita la función de la migración 0027 sobre las tablas de `FakeCloudDb`.
 * Lo que importa para las pruebas de la carga (`cloudUpload.test.ts`): idempotente por id, reapunta por clave natural
 * (proveedor por nombre, producto por código), una fila mala vuelve en `errors` sin dejar nada a medias, y NO recalcula
 * ni mueve stock. Las reglas reales las prueban `supabase/tests/26_import_history.sql`.
 */
import type { CloudResult, CloudRow } from '../cloudDb';
import type { FakeCloudDb } from './fakeCloudDb';

const clone = <T>(v: T): T => structuredClone(v);
const ok = <T>(data: T): Promise<CloudResult<T>> => Promise.resolve({ data, error: null });
const fail = (message: string): Promise<CloudResult<unknown>> => Promise.resolve({ data: null, error: { message, code: 'P0001' } });

class Reject extends Error {}
const reject = (m: string): never => {
  throw new Reject(m);
};

export const IMPORT_FUNCTIONS = ['import_history'];

const KINDS = ['suppliers', 'customers', 'products', 'combos', 'price_changes', 'promotions', 'shifts', 'cash_moves', 'sales', 'purchase_docs',
  'movements', 'supplier_payments', 'credit_payments', 'purchase_doc_photos'];

export class FakeImport {
  /** Quién llama es el dueño (con false responde como la base a un vendedor). */
  owner = true;
  /** Cuántas tandas llegaron, por tipo (las pruebas miran que el trabajo sea por partes). */
  batches: Record<string, number> = {};
  /** Ids de fila que la base «rechaza» (para probar errores sin armar datos malos). */
  poison = new Set<string>();

  constructor(private db: FakeCloudDb) {}

  private t(name: string): CloudRow[] {
    return (this.db.tables[name] ??= []);
  }

  private has(table: string, id: unknown): boolean {
    return this.t(table).some((r) => r.id === id);
  }

  private needProduct(id: unknown): void {
    if (!this.has('products', id)) reject(`violates foreign key constraint: el producto ${String(id)} no existe`);
  }

  call(args: Record<string, unknown>): Promise<CloudResult<unknown>> {
    if (!this.owner) return fail('Solo el dueño sube datos a la nube');
    const kind = String(args.p_kind);
    const rows = args.p_rows;
    if (!KINDS.includes(kind)) return fail(`Tipo de carga desconocido: ${kind}`);
    if (!Array.isArray(rows)) return fail('La lista de filas es inválida');
    if (rows.length > 500) return fail('Como máximo 500 filas por vez');
    this.batches[kind] = (this.batches[kind] ?? 0) + 1;
    let uploaded = 0;
    let skipped = 0;
    const mapped: Record<string, string> = {};
    const errors: { id: string; message: string }[] = [];
    for (const x of rows as CloudRow[]) {
      try {
        if (this.poison.has(String(x.id))) reject('fila rechazada por la prueba');
        const r = this.one(kind, clone(x));
        if (r.status === 'uploaded') uploaded++;
        else skipped++;
        if (r.mappedTo) mapped[String(x.id)] = r.mappedTo;
      } catch (e) {
        if (!(e instanceof Reject)) throw e;
        errors.push({ id: String(x.id ?? x.doc_number ?? '?'), message: e.message });
      }
    }
    return ok({ uploaded, skipped, mapped, errors });
  }

  private one(kind: string, x: CloudRow): { status: 'uploaded' | 'skipped'; mappedTo?: string } {
    const up = { status: 'uploaded' as const };
    const skip = { status: 'skipped' as const };
    switch (kind) {
      case 'suppliers': {
        if (this.has('suppliers', x.id)) return skip;
        const key = (s: unknown) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
        const other = this.t('suppliers').find((s) => key(s.name) === key(x.name));
        if (other) return { status: 'skipped', mappedTo: String(other.id) };
        this.t('suppliers').push({ id: x.id, name: String(x.name).replace(/\s+/g, ' ').trim(), phone: x.phone ?? null, note: x.note ?? null, created_at: this.db.nowIso() });
        return up;
      }
      case 'customers': {
        const c = this.t('customers').find((r) => r.doc_type === x.doc_type && r.doc_number === x.doc_number);
        if (c) {
          c.name = c.name || x.name || null;
          c.credit_limit_cents = c.credit_limit_cents ?? x.credit_limit_cents ?? null;
          return skip;
        }
        this.db.addCustomer({ doc_type: String(x.doc_type), doc_number: String(x.doc_number), name: (x.name as string | null) ?? null, credit_limit_cents: (x.credit_limit_cents as number | null) ?? null });
        return up;
      }
      case 'products': {
        if (this.has('products', x.id)) return skip;
        const other = this.t('products').find((p) => p.barcode === x.barcode);
        const viaCode = this.t('product_codes').find((c) => c.code === x.barcode);
        if (other) return { status: 'skipped', mappedTo: String(other.id) };
        if (viaCode) return { status: 'skipped', mappedTo: String(viaCode.product_id) };
        if (typeof x.price_cents !== 'number') reject('null value in column "price_cents" violates not-null constraint');
        const supplier = this.has('suppliers', x.supplier_id) ? x.supplier_id : null;
        this.t('products').push({
          id: x.id, barcode: x.barcode, name: x.name, price_cents: x.price_cents, cost_cents: x.cost_cents ?? null, stock: x.stock ?? 0, unit: x.unit ?? 'und',
          active: x.active ?? true, category: x.category ?? null, plu: x.plu ?? null, min_stock: x.min_stock ?? 0, supplier_id: supplier, photo_path: null, created_at: this.db.nowIso(),
        });
        for (const code of ((x.alt_barcodes as string[]) ?? []).slice(0, 5)) {
          if (!this.t('products').some((p) => p.barcode === code) && !this.t('product_codes').some((c) => c.code === code)) {
            this.t('product_codes').push({ code, product_id: x.id, created_at: this.db.nowIso() });
          }
        }
        for (const w of (x.wholesale as CloudRow[]) ?? []) this.t('wholesale_tiers').push({ product_id: x.id, min_qty: w.min_qty, price_cents: w.price_cents });
        return up;
      }
      case 'combos': {
        if (this.t('combo_items').some((c) => c.combo_id === x.id)) return skip;
        this.needProduct(x.id);
        for (const c of x.combo as CloudRow[]) this.needProduct(c.product_id);
        for (const c of x.combo as CloudRow[]) this.t('combo_items').push({ combo_id: x.id, part_id: c.product_id, quantity: c.quantity });
        return up;
      }
      case 'price_changes': {
        if (this.has('price_changes', x.id)) return skip;
        this.needProduct(x.product_id);
        this.t('price_changes').push({ id: x.id, product_id: x.product_id, old_price_cents: x.old_price_cents, new_price_cents: x.new_price_cents, user_id: null, user_name: x.user_name, created_at: x.created_at });
        return up;
      }
      case 'promotions': {
        if (this.has('promotions', x.id)) return skip;
        this.needProduct(x.product_id);
        this.t('promotions').push({ ...x, created_by: this.db.userId, created_at: this.db.nowIso() });
        return up;
      }
      case 'shifts': {
        if (this.has('cash_shifts', x.id)) return skip;
        const closed = !!x.closed_at;
        this.t('cash_shifts').push({
          id: x.id, opened_at: x.opened_at, opened_by_name: x.opened_by_name, opening_float_cents: x.opening_float_cents, closed_at: x.closed_at ?? null,
          closed_by_name: x.closed_by_name ?? null, counted_cents: x.counted_cents ?? null, expected_cents: x.expected_cents ?? null,
          difference_cents: closed ? Number(x.counted_cents) - Number(x.expected_cents) : null, sales_count: x.sales_count ?? null, note: x.note ?? null, count: x.count ?? null,
        });
        return up;
      }
      case 'cash_moves': {
        if (this.has('cash_moves', x.id)) return skip;
        if (!this.has('cash_shifts', x.shift_id)) reject('violates foreign key constraint: el turno no existe');
        this.t('cash_moves').push({ id: x.id, shift_id: x.shift_id, direction: x.direction, amount_cents: x.amount_cents, reason: x.reason, user_name: x.user_name, created_at: x.created_at });
        return up;
      }
      case 'sales': {
        if (this.has('sales', x.id)) return skip;
        const lines = (x.lines as CloudRow[]) ?? [];
        for (const l of lines) this.needProduct(l.product_id);
        const taken = this.t('sales').some((s) => s.number === x.number);
        const max = Math.max(0, ...this.t('sales').map((s) => Number(s.number)));
        const number = taken ? max + 1 : x.number;
        const customer = x.customer as CloudRow | null;
        let customerId: unknown = null;
        if (customer) {
          let c = this.t('customers').find((r) => r.doc_type === customer.doc_type && r.doc_number === customer.doc_number);
          if (!c) {
            this.db.addCustomer({ doc_type: String(customer.doc_type), doc_number: String(customer.doc_number), name: (customer.name as string | null) ?? null });
            c = this.t('customers')[this.t('customers').length - 1];
          }
          customerId = c.id;
        }
        const { lines: _l, payments, returns, customer: _c, ...sale } = x;
        this.t('sales').push({ ...sale, number, customer_id: customerId, merged_from_number: taken ? x.number : null });
        lines.forEach((l, i) => this.t('sale_items').push({ ...l, id: this.db.nextId(), sale_id: x.id, line_no: i + 1 }));
        for (const p of (payments as CloudRow[]) ?? []) this.t('payments').push({ ...p, id: this.db.nextId(), sale_id: x.id });
        for (const r of (returns as CloudRow[]) ?? []) {
          this.t('sale_returns').push({ id: r.id, sale_id: x.id, created_at: r.created_at, reason: r.reason, refund_method: r.refund_method, refund_cents: r.refund_cents, user_name: r.user_name });
          for (const l of (r.lines as CloudRow[]) ?? []) this.t('sale_return_items').push({ ...l, id: this.db.nextId(), return_id: r.id });
        }
        return up;
      }
      case 'purchase_docs': {
        if (this.has('purchase_docs', x.id)) return skip;
        const lines = (x.lines as CloudRow[]) ?? [];
        for (const l of lines) this.needProduct(l.product_id);
        const { lines: _l, ...doc } = x;
        this.t('purchase_docs').push({ ...doc, photo_path: null });
        lines.forEach((l, i) => this.t('purchase_doc_lines').push({ ...l, doc_id: x.id, position: i + 1 }));
        return up;
      }
      case 'movements': {
        if (this.has('stock_movements', x.id)) return skip;
        this.needProduct(x.product_id);
        if (x.sale_id && !this.has('sales', x.sale_id)) reject('violates foreign key constraint: la venta no existe');
        // Historia: nunca toca products.stock.
        this.t('stock_movements').push({ ...x });
        return up;
      }
      case 'supplier_payments': {
        if (this.has('supplier_payments', x.id)) return skip;
        if (!this.has('purchase_docs', x.doc_id)) reject('violates foreign key constraint: el comprobante no existe');
        const move = this.t('cash_moves').find((m) => m.id === x.cash_move_id);
        this.t('supplier_payments').push({ ...x, cash_move_id: move ? move.id : null });
        if (move && !move.supplier_payment_id) move.supplier_payment_id = x.id;
        return up;
      }
      case 'credit_payments': {
        if (this.has('credit_payments', x.id)) return skip;
        const c = this.t('customers').find((r) => r.doc_type === x.doc_type && r.doc_number === x.doc_number);
        if (!c) return reject(`El cliente ${String(x.doc_type)} ${String(x.doc_number)} no está en la nube`);
        this.t('credit_payments').push({ id: x.id, customer_id: c.id, created_at: x.created_at, amount_cents: x.amount_cents, method: x.method, reference: x.reference ?? null, note: x.note ?? null, user_name: x.user_name });
        return up;
      }
      case 'purchase_doc_photos': {
        const d = this.t('purchase_docs').find((r) => r.id === x.id);
        if (!d) return reject('El comprobante no está en la nube');
        if (d.photo_path) return skip;
        d.photo_path = x.photo_path;
        return up;
      }
      default:
        return reject(`Tipo de carga desconocido: ${kind}`);
    }
  }
}
