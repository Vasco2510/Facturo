/**
 * Inventario, compras, equipo y bitácora de la base falsa (bloque 176): imita las funciones de las migraciones
 * 0002–0011, 0018, 0021 y 0026 que usa `SupabaseRepository`. Como `fakeCloudCash.ts`, decide montos y mensajes con las
 * reglas del dominio de la app (las mismas del backend local); las reglas reales de la base las prueban las pruebas
 * SQL (`supabase/tests`). Lo que importa aquí: que el repositorio llame bien, lea bien lo que vuelve y se porte igual
 * que el backend local (pruebas de contrato).
 */
import { bulkPricePlan, type BulkPriceInput } from '../../domain/bulkPrice';
import { pinProblem } from '../../domain/pin';
import { categoryCountNote, categoryCountPlan } from '../../domain/categoryCount';
import { localDayKey } from '../../domain/closing';
import { receiptNote } from '../../domain/inventory';
import { docBalance, supplierCashMoveReason, supplierPaymentProblem } from '../../domain/payables';
import { can, deactivateProblem, defaultPermissions, permissionById, userChangeProblem, type PermissionId, type Role } from '../../domain/permissions';
import {
  costUpdateOffers,
  purchaseDocProblem,
  purchaseDocReference,
  purchaseDocText,
  purchaseVoidNote,
  voidPurchaseProblem,
  type PurchaseDoc,
} from '../../domain/purchaseDocs';
import { roundQty } from '../../domain/scale';
import { supplierReturnNote, supplierReturnProblem, type SupplierReturnReason } from '../../domain/supplierReturns';
import { buildUser, userChangeText, userNameProblem, type User } from '../../domain/users';
import { wasteNote, wasteProblem, type WasteReason } from '../../domain/waste';
import type { CloudResult, CloudRow } from '../cloudDb';
import { productFromRow } from '../cloudRows';
import { purchaseDocFromRows, supplierPaymentFromRow } from '../cloudStockRows';
import type { FakeCloudDb } from './fakeCloudDb';

const clone = <T>(v: T): T => structuredClone(v);
const ok = <T>(data: T): Promise<CloudResult<T>> => Promise.resolve({ data, error: null });
const fail = (message: string): Promise<CloudResult<unknown>> => Promise.resolve({ data: null, error: { message, code: 'P0001' } });

class Reject extends Error {}
function reject(m: string): never {
  throw new Reject(m);
}

export const STOCK_FUNCTIONS = [
  'add_stock_movement', 'register_receipt', 'register_waste', 'return_to_supplier', 'apply_category_count', 'bulk_change_prices', 'apply_suggested_prices',
  'apply_import', 'save_purchase_draft', 'delete_purchase_draft', 'set_purchase_doc_photo', 'set_purchase_intake', 'apply_purchase_doc', 'void_purchase_doc',
  'register_supplier_payment', 'team_members', 'save_team_member', 'deactivate_team_member', 'set_user_pin', 'check_my_pin',
  'authorize_action', 'save_team_invite', 'cancel_team_invite', 'claim_business_owner', 'quick_register_product', 'quick_register_product_via',
];

/** Un perfil de la base falsa (profiles + user_pins + el correo de auth.users). */
export interface FakeMember {
  role: Role;
  permissions: PermissionId[];
  active: boolean;
  email: string;
  pin: string | null;
  failures: number;
  lockedUntil: number | null;
  createdAt: string;
}

interface Invite { id: string; email: string; name: string; role: Role; permissions: PermissionId[]; createdAt: string }

export class FakeStock {
  members = new Map<string, FakeMember>();
  invites: Invite[] = [];
  /** Permisos de un solo uso (action_grants): quién lo pidió y para qué permiso. */
  grants: { requester: string; permission: PermissionId }[] = [];

  constructor(private db: FakeCloudDb) {
    this.members.set('u-duena', { role: 'owner', permissions: defaultPermissions('owner'), active: true, email: 'duena@tienda.test', pin: null, failures: 0, lockedUntil: null, createdAt: '2026-12-01T12:00:00.000Z' });
  }

  private t(name: string): CloudRow[] {
    return (this.db.tables[name] ??= []);
  }

  private who(id = this.db.userId): string {
    return this.db.team.find((m) => m.id === id)?.display_name ?? 'Sistema';
  }

  /** Para las pruebas: otra persona del equipo. */
  addMember(id: string, name: string, role: Role, over: Partial<FakeMember> = {}): void {
    this.db.team.push({ id, display_name: name });
    this.members.set(id, { role, permissions: defaultPermissions(role), active: true, email: `${id}@tienda.test`, pin: null, failures: 0, lockedUntil: null, createdAt: this.db.nowIso(), ...over });
  }

  /** Los usuarios como los ve la app (sin PIN), para las reglas del dominio. */
  users(): User[] {
    return [...this.members.entries()].map(([id, m]) => ({ id, name: this.who(id), role: m.role, permissions: [...m.permissions], pinHash: m.pin ? 'x' : null, active: m.active, createdAt: m.createdAt }));
  }

  private me(): User {
    const u = this.users().find((x) => x.id === this.db.userId && x.active);
    if (!u) reject('Usuario sin perfil en la tienda');
    return u!;
  }

  private log(kind: string, detail: string) {
    this.t('activity_log').push({ id: this.db.nextId(), at: this.db.nowIso(), user_id: this.db.userId, kind, detail });
  }

  /** La vista `activity`: las anotaciones y los movimientos de stock a mano. */
  activity(): CloudRow[] {
    const name = (id: unknown) => this.db.team.find((m) => m.id === id)?.display_name ?? 'Sistema';
    const notes = this.t('activity_log').map((a) => ({ at: a.at, user_name: name(a.user_id), kind: a.kind, detail: a.detail }));
    const products = new Map(this.t('products').map((p) => [p.id, p]));
    const stock = this.t('stock_movements').filter((m) => m.type === 'purchase' || m.type === 'adjustment').map((m) => ({
      at: m.created_at, user_name: name(m.user_id), kind: 'stock',
      detail: `${m.type === 'purchase' ? 'Ingreso' : 'Ajuste'} ${Number(m.quantity) > 0 ? '+' : ''}${m.quantity} de ${products.get(m.product_id)?.name ?? '?'} (queda ${m.stock_after})${m.note ? ` · ${m.note}` : ''}`,
    }));
    return [...notes, ...stock];
  }

  async call(fn: string, args: Record<string, unknown>): Promise<CloudResult<unknown>> {
    // Todo o nada, como una transacción: si algo falla, la base queda como estaba.
    const before = clone(this.db.tables);
    try {
      return ok(clone(this.run(fn, args)));
    } catch (e) {
      this.db.tables = before;
      if (e instanceof Reject) return fail(e.message);
      throw e;
    }
  }

  private run(fn: string, a: Record<string, unknown>): unknown {
    switch (fn) {
      case 'add_stock_movement': return this.addStock(a);
      case 'register_receipt': return this.receipt(a);
      case 'register_waste': return this.waste(a);
      case 'return_to_supplier': return this.supplierReturn(a);
      case 'apply_category_count': return this.categoryCount(a);
      case 'bulk_change_prices': return this.bulk(a);
      case 'apply_suggested_prices': return this.suggested(a);
      case 'apply_import': return this.applyImport(a);
      case 'save_purchase_draft': return this.saveDraft(a);
      case 'delete_purchase_draft': return this.deleteDraft(a);
      case 'set_purchase_doc_photo': return this.setPhoto(a);
      case 'set_purchase_intake': return this.setIntake(a);
      case 'apply_purchase_doc': return this.applyDoc(a);
      case 'void_purchase_doc': return this.voidDoc(a);
      case 'register_supplier_payment': return this.payment(a);
      case 'team_members': return this.teamMembers();
      case 'save_team_member': return this.saveMember(a);
      case 'deactivate_team_member': return this.deactivate(a);
      case 'set_user_pin': return this.setPin(a);
      case 'check_my_pin': return this.checkPin(a);
      case 'authorize_action': return this.authorize(a);
      case 'save_team_invite': return this.saveInvite(a);
      case 'cancel_team_invite': return this.cancelInvite(a);
      case 'claim_business_owner': return this.claim();
      case 'quick_register_product': return this.quickRegister(a);
      case 'quick_register_product_via': return this.quickRegister(a, 'caja');
      default: return reject(`función desconocida ${fn}`);
    }
  }

  // ───────────── Stock ─────────────

  private product(id: unknown): CloudRow {
    return this.t('products').find((p) => p.id === id) ?? reject('Producto no encontrado');
  }

  /** pos_move_stock con los campos extra del movimiento. */
  private move(productId: unknown, type: string, qty: number, note: string | null, extra: CloudRow = {}): CloudRow {
    const p = this.product(productId);
    p.stock = roundQty(Number(p.stock) + qty);
    const m: CloudRow = {
      id: this.db.nextId(), product_id: p.id, type, quantity: roundQty(qty), stock_after: p.stock, sale_id: null, note, user_id: this.db.userId, created_at: this.db.nowIso(),
      receipt_id: null, supplier: null, document: null, expires_on: null, waste_reason: null, unit_cost_cents: null,
      supplier_return_id: null, return_supplier: null, return_document: null, return_reason: null, purchase_doc_id: null, ...extra,
    };
    this.t('stock_movements').push(m);
    return m;
  }

  private addStock(a: Record<string, unknown>): CloudRow {
    const q = Number(a.p_quantity);
    const p = this.product(a.p_product_id);
    if (p.unit === 'und' && q !== Math.trunc(q)) reject('Este producto se cuenta en unidades enteras');
    const note = typeof a.p_note === 'string' ? a.p_note.trim() : '';
    if (a.p_type === 'adjustment' && !note) reject('Escribe el motivo del ajuste');
    return this.move(a.p_product_id, String(a.p_type), q, note || null);
  }

  private receipt(a: Record<string, unknown>): CloudRow[] {
    const id = this.db.nextId();
    const supplier = (a.p_supplier as string | null) ?? null;
    const document = (a.p_document as string | null) ?? null;
    const note = receiptNote(supplier ?? undefined, document ?? undefined);
    const lines = [...(a.p_lines as CloudRow[])].sort((x, y) => String(x.product_id).localeCompare(String(y.product_id)));
    return lines.map((l) => this.move(l.product_id, 'purchase', Number(l.quantity), note, { receipt_id: id, supplier, document, expires_on: l.expires_on ?? null }));
  }

  private waste(a: Record<string, unknown>): CloudRow {
    const p = this.product(a.p_product_id);
    const problem = wasteProblem({ quantity: Number(a.p_quantity), reason: String(a.p_reason), note: (a.p_note as string) ?? undefined }, p.unit as 'und');
    if (problem) reject(problem);
    return this.move(p.id, 'adjustment', -Number(a.p_quantity), wasteNote(a.p_reason as WasteReason, (a.p_note as string) ?? undefined), {
      waste_reason: a.p_reason, unit_cost_cents: p.cost_cents ?? null,
    });
  }

  private supplierReturn(a: Record<string, unknown>): string {
    const lines = (a.p_lines as CloudRow[]).map((l) => ({ productId: String(l.product_id), quantity: Number(l.quantity) }));
    const input = { supplier: String(a.p_supplier ?? ''), document: (a.p_document as string) ?? undefined, reason: String(a.p_reason), note: (a.p_note as string) ?? undefined, lines };
    const problem = supplierReturnProblem(input, this.t('products').map(productFromRow));
    if (problem) reject(problem);
    const id = this.db.nextId();
    const note = supplierReturnNote(input.supplier, input.document, input.reason as SupplierReturnReason, input.note);
    for (const l of lines) {
      const p = this.product(l.productId);
      this.move(p.id, 'adjustment', -l.quantity, note, {
        supplier_return_id: id, return_supplier: input.supplier.trim(), return_document: input.document?.trim() || null, return_reason: input.reason, unit_cost_cents: p.cost_cents ?? null,
      });
    }
    this.log('producto', note);
    return id;
  }

  private categoryCount(a: Record<string, unknown>): CloudRow[] {
    const entries = (a.p_counts as CloudRow[]).map((e) => ({ productId: String(e.product_id), counted: Number(e.counted), ...(e.system_seen != null ? { systemSeen: Number(e.system_seen) } : {}) }));
    const plan = categoryCountPlan(this.t('products').map(productFromRow), String(a.p_category), entries);
    const err = plan.rows.find((r) => r.error);
    if (err) reject(`Cantidad inválida de ${err.name}`);
    const note = categoryCountNote(String(a.p_category), String(a.p_reason));
    for (const r of plan.rows) if (r.diff !== 0) this.move(r.productId, 'adjustment', r.diff, note);
    this.log('producto', `${note} · ${plan.withDiff} ajustes`);
    return plan.rows.map((r) => ({ product_id: r.productId, name: r.name, system_stock: r.system, counted: r.counted, diff: r.diff }));
  }

  private bulk(a: Record<string, unknown>): CloudRow[] {
    const scope: BulkPriceInput['scope'] = a.p_scope === 'category' ? { kind: 'category', category: String(a.p_category) }
      : a.p_scope === 'supplier' ? { kind: 'supplier', supplierId: String(a.p_supplier) } : { kind: 'all' };
    const plan = bulkPricePlan(this.db.catalogRows().map(productFromRow), { scope, mode: a.p_mode as 'percent', value: Number(a.p_value) });
    if (a.p_apply) {
      if (!plan.apply.length) reject(plan.rows.length ? 'Ningún producto se puede cambiar: revisa los avisos' : 'Ningún precio cambia con ese ajuste');
      for (const r of plan.apply) {
        const p = this.product(r.productId);
        this.t('price_changes').push({ id: this.db.nextId(), product_id: p.id, old_price_cents: p.price_cents, new_price_cents: r.newCents, user_id: this.db.userId, created_at: this.db.nowIso() });
        p.price_cents = r.newCents;
      }
      this.log('producto', `Cambio de precios en lote: ${plan.apply.length} productos`);
    }
    return plan.rows.map((r) => ({ product_id: r.productId, name: r.name, old_price_cents: r.oldCents, new_price_cents: r.newCents, problem: r.problem ?? null }));
  }

  /** apply_suggested_prices (0033): pone precio a productos activos o no, con su cambio de precio y una línea en la bitácora. */
  private suggested(a: Record<string, unknown>): number {
    const changes = (a.p_changes as CloudRow[]) ?? [];
    if (!changes.length) reject('No hay precios para cambiar');
    for (const c of changes) {
      const cents = Number(c.price_cents);
      if (!Number.isInteger(cents) || cents < 10) reject('El precio quedaría en cero o negativo');
      this.product(c.product_id);
    }
    for (const c of changes) {
      const p = this.product(c.product_id);
      this.t('price_changes').push({ id: this.db.nextId(), product_id: p.id, old_price_cents: p.price_cents, new_price_cents: Number(c.price_cents), user_id: this.db.userId, created_at: this.db.nowIso() });
      p.price_cents = Number(c.price_cents);
    }
    this.log('producto', String(a.p_note ?? '').trim() || `Precio sugerido desde el costo: ${changes.length} productos`);
    return changes.length;
  }

  private applyImport(a: Record<string, unknown>): string[] {
    const ids = ((a.p_products as CloudRow[]) ?? []).map((x) => this.db.saveProduct(x));
    for (const m of (a.p_moves as CloudRow[]) ?? []) {
      try {
        this.addStock({ p_product_id: m.product_id, p_type: m.type, p_quantity: m.quantity, p_note: m.note });
      } catch (e) {
        if (e instanceof Reject) reject(`Fila ${m.line} (${m.barcode}): ${e.message}`);
        throw e;
      }
    }
    if (typeof a.p_summary === 'string' && a.p_summary.trim()) this.log('producto', a.p_summary.trim());
    return ids;
  }

  // ───────────── Comprobantes ─────────────

  private docRow(id: unknown): CloudRow {
    return this.t('purchase_docs').find((d) => d.id === id) ?? reject('Comprobante no encontrado');
  }

  /** Un comprobante como lo ve la app. */
  doc(id: unknown): PurchaseDoc {
    const d = this.docRow(id);
    const moves = this.t('stock_movements').filter((m) => m.purchase_doc_id === d.id && m.type === 'purchase').map((m) => String(m.id));
    return purchaseDocFromRows(d, this.t('purchase_doc_lines').filter((l) => l.doc_id === d.id), moves);
  }

  private saveDraft(a: Record<string, unknown>): CloudRow {
    const x = a.p_doc as CloudRow;
    const fields: CloudRow = {
      type: x.type, supplier_ruc: x.supplier_ruc ?? '', supplier_name: x.supplier_name ?? '', supplier_id: x.supplier_id ?? null, number: x.number ?? '',
      issued_on: x.issued_on || null, condition: x.condition ?? 'contado', due_on: x.condition === 'credito' ? x.due_on || null : null,
      base_cents: x.base_cents ?? 0, igv_cents: x.igv_cents ?? 0, total_cents: x.total_cents ?? 0,
      lines_include_igv: typeof x.lines_include_igv === 'boolean' ? x.lines_include_igv : x.type !== 'factura', note: x.note ?? null, updated_at: this.db.nowIso(),
    };
    let d: CloudRow;
    if (typeof x.id === 'string') {
      d = this.docRow(x.id);
      if (d.status !== 'borrador') reject(`El comprobante ya está ${d.status}: no se puede editar`);
      Object.assign(d, fields);
    } else {
      d = { id: this.db.nextId(), ...fields, photo_path: null, status: 'borrador', created_at: this.db.nowIso(), created_by: this.db.userId, created_by_name: this.who(),
        applied_at: null, applied_by_name: null, receipt_id: null, voided_at: null, voided_by_name: null, void_reason: null };
      this.t('purchase_docs').push(d);
    }
    this.db.tables.purchase_doc_lines = this.t('purchase_doc_lines').filter((l) => l.doc_id !== d.id);
    ((x.lines as CloudRow[]) ?? []).forEach((l, i) => this.t('purchase_doc_lines').push({
      doc_id: d.id, position: i + 1, product_id: l.product_id, quantity: l.quantity, unit_cost_cents: l.unit_cost_cents, amount_cents: l.amount_cents ?? null,
      expires_on: l.expires_on ?? null,
    }));
    return d;
  }

  /** Bloque 262 (0040): la lectura de la factura de un borrador. */
  private setIntake(a: Record<string, unknown>): CloudRow {
    const d = this.docRow(a.p_id);
    if (d.status !== 'borrador') reject(`El comprobante ya está ${d.status}: no se puede editar`);
    const x = a.p_intake;
    if (x === null || typeof x !== 'object' || Array.isArray(x)) reject('Lectura de factura inválida');
    if (JSON.stringify(x).length > 200_000) reject('La lectura de la factura es demasiado grande');
    d.intake = structuredClone(x);
    return d;
  }

  private deleteDraft(a: Record<string, unknown>): null {
    const d = this.docRow(a.p_id);
    if (d.status !== 'borrador') reject('Solo se descarta un borrador; un comprobante aplicado se anula');
    this.db.tables.purchase_docs = this.t('purchase_docs').filter((x) => x !== d);
    this.db.tables.purchase_doc_lines = this.t('purchase_doc_lines').filter((l) => l.doc_id !== d.id);
    return null;
  }

  private setPhoto(a: Record<string, unknown>): CloudRow {
    const d = this.docRow(a.p_id);
    const path = (a.p_path as string | null) ?? null;
    if (path === null) {
      if (d.photo_path && d.status !== 'borrador') reject('La foto de un comprobante aplicado es su respaldo: no se quita');
    } else {
      if (!path.startsWith(`${d.id}/`)) reject('Foto: ruta inválida');
      if (!this.db.files.has(`purchase-docs/${path}`)) reject('Primero sube la foto');
    }
    d.photo_path = path;
    return d;
  }

  private applyDoc(a: Record<string, unknown>): CloudRow {
    const d = this.docRow(a.p_id);
    if (d.status === 'aplicado') reject('Este comprobante ya está aplicado: no se aplica dos veces');
    if (d.status === 'anulado') reject('Este comprobante está anulado: regístralo de nuevo si corresponde');
    const doc = this.doc(d.id);
    const products = this.t('products').map(productFromRow);
    const docs = this.t('purchase_docs').map((x) => this.doc(x.id));
    const problem = purchaseDocProblem(doc, { products, docs, today: localDayKey(this.db.nowIso()) });
    if (problem) reject(`No se puede aplicar: ${problem}`);
    const receipt = this.db.nextId();
    const ref = purchaseDocReference(doc);
    const note = receiptNote(doc.supplierName, ref);
    for (const l of doc.lines) this.move(l.productId, 'purchase', l.quantity, note, { receipt_id: receipt, supplier: doc.supplierName || null, document: ref, purchase_doc_id: d.id, expires_on: l.expiresOn ?? null });
    const wanted = new Set((a.p_update_costs as string[]) ?? []);
    for (const o of costUpdateOffers(doc, products)) if (wanted.has(o.productId) && o.changed) this.product(o.productId).cost_cents = o.newCents;
    Object.assign(d, { status: 'aplicado', applied_at: this.db.nowIso(), applied_by_name: this.who(), receipt_id: receipt, updated_at: this.db.nowIso() });
    this.log('producto', `Aplicó ${purchaseDocText(doc)}`);
    return d;
  }

  private voidDoc(a: Record<string, unknown>): CloudRow {
    const d = this.docRow(a.p_id);
    const doc = this.doc(d.id);
    const reason = String(a.p_reason ?? '');
    const problem = voidPurchaseProblem(doc, reason);
    if (problem) reject(problem);
    const note = purchaseVoidNote(doc, reason.trim());
    for (const m of this.t('stock_movements').filter((x) => x.purchase_doc_id === d.id && x.type === 'purchase')) this.move(m.product_id, 'adjustment', -Number(m.quantity), note);
    Object.assign(d, { status: 'anulado', voided_at: this.db.nowIso(), voided_by_name: this.who(), void_reason: reason.trim(), updated_at: this.db.nowIso() });
    return d;
  }

  private payment(a: Record<string, unknown>): CloudRow {
    const doc = this.doc(a.p_doc_id);
    const payments = this.t('supplier_payments').map(supplierPaymentFromRow);
    const shift = this.db.cash.openShiftRow();
    const at = this.db.nowIso();
    const cash = shift ? this.db.cash.expectedNow(shift, at).expectedCents : null;
    const input = { amountCents: Number(a.p_amount_cents), method: String(a.p_method), reference: (a.p_reference as string) ?? undefined, note: (a.p_note as string) ?? undefined };
    const problem = supplierPaymentProblem(doc, input, docBalance(doc, payments), cash);
    if (problem) reject(problem);
    const id = this.db.nextId();
    let move: string | null = null;
    if (input.method === 'efectivo' && shift) {
      move = this.db.nextId();
      this.t('cash_moves').push({ id: move, shift_id: shift.id, direction: 'out', amount_cents: input.amountCents, reason: supplierCashMoveReason(doc), user_id: this.db.userId, user_name: this.who(), created_at: at, supplier_payment_id: id });
    }
    const p: CloudRow = { id, doc_id: doc.id, created_at: at, amount_cents: input.amountCents, method: input.method, reference: input.reference ?? null, note: input.note ?? null, user_id: this.db.userId, user_name: this.who(), cash_move_id: move };
    this.t('supplier_payments').push(p);
    return p;
  }

  // ───────────── Equipo ─────────────

  private teamMembers(): CloudRow[] {
    const me = this.me();
    const manager = can(me, 'gestionar_equipo');
    const people = [...this.members.entries()]
      .filter(([id, m]) => m.active || id === me.id || manager)
      .map(([id, m]) => ({ id, display_name: this.who(id), role: m.role, permissions: [...m.permissions], active: m.active, has_pin: m.pin != null, created_at: m.createdAt, email: id === me.id || manager ? m.email : null, invited: false }));
    const invites = manager ? this.invites.map((i) => ({ id: `invitacion:${i.id}`, display_name: i.name, role: i.role, permissions: [...i.permissions], active: false, has_pin: false, created_at: i.createdAt, email: i.email, invited: true })) : [];
    return [...people, ...invites].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
  }

  private saveMember(a: Record<string, unknown>): CloudRow {
    const actor = this.me();
    const users = this.users();
    const id = String(a.p_id);
    const before = users.find((u) => u.id === id);
    if (!before) reject('No existe ese usuario: primero invítalo en Supabase Auth');
    const role = (a.p_role === 'cajero' ? 'vendedor' : a.p_role) as Role;
    const next = buildUser({ name: String(a.p_name), role, ...(a.p_permissions ? { permissions: a.p_permissions as PermissionId[] } : {}), ...(a.p_active != null ? { active: Boolean(a.p_active) } : {}) }, before!, { id, now: this.db.nowIso() });
    const problem = userNameProblem(next.name, users, id) ?? userChangeProblem(actor, users, next);
    if (problem) reject(problem);
    const m = this.members.get(id)!;
    Object.assign(m, { role: next.role, permissions: next.role === 'owner' ? defaultPermissions('owner') : next.permissions, active: next.active });
    this.db.team.find((t) => t.id === id)!.display_name = next.name;
    const text = userChangeText(before!, next);
    if (text) this.log('equipo', text);
    return { id };
  }

  private deactivate(a: Record<string, unknown>): CloudRow {
    const problem = deactivateProblem(this.me(), this.users(), String(a.p_id));
    if (problem) reject(problem);
    this.members.get(String(a.p_id))!.active = false;
    return { id: a.p_id };
  }

  private setPin(a: Record<string, unknown>): null {
    const actor = this.me();
    const id = String(a.p_user_id);
    const target = this.users().find((u) => u.id === id) ?? reject('No existe ese usuario');
    if (id !== actor.id) {
      const problem = userChangeProblem(actor, this.users(), target);
      if (problem) reject('No puedes cambiar el PIN de ese usuario');
    }
    const pin = String(a.p_pin ?? '');
    const pinBad = pinProblem(pin); // mismas reglas que pos_pin_problem (0038)
    if (pinBad) reject(pinBad);
    Object.assign(this.members.get(id)!, { pin, failures: 0, lockedUntil: null });
    this.log('equipo', id === actor.id ? `${actor.name} cambió su PIN` : `Cambió el PIN de ${target.name}`);
    return null;
  }

  /** El bloqueo de user_pins: 5 errados → 1 minuto. Devuelve los segundos que faltan, o null si ya puede intentar. */
  private wrongPin(m: FakeMember, now: number): number | null {
    const failures = (m.lockedUntil != null ? 0 : m.failures) + 1;
    if (failures >= 5) {
      Object.assign(m, { failures: 0, lockedUntil: now + 60_000 });
      return 60;
    }
    Object.assign(m, { failures, lockedUntil: null });
    return null;
  }

  private checkPin(a: Record<string, unknown>): CloudRow[] {
    this.me();
    const m = this.members.get(this.db.userId)!;
    const now = Date.parse(this.db.nowIso());
    if (!m.pin) return [{ result: 'sin_pin', attempts_left: 0, wait_seconds: 0 }];
    if (m.lockedUntil != null && m.lockedUntil > now) return [{ result: 'bloqueado', attempts_left: 0, wait_seconds: Math.ceil((m.lockedUntil - now) / 1000) }];
    if (a.p_pin === m.pin) {
      Object.assign(m, { failures: 0, lockedUntil: null });
      return [{ result: 'ok', attempts_left: 5, wait_seconds: 0 }];
    }
    const wait = this.wrongPin(m, now);
    return [wait ? { result: 'bloqueado', attempts_left: 0, wait_seconds: wait } : { result: 'errado', attempts_left: 5 - m.failures, wait_seconds: 0 }];
  }

  private authorize(a: Record<string, unknown>): CloudRow[] {
    const cur = this.me();
    const perm = String(a.p_permission) as PermissionId;
    const label = permissionById(perm).label.toLocaleLowerCase('es-PE');
    const no = (error: string) => [{ ok: false, authorized_by: null, error }];
    const u = this.users().find((x) => x.id === a.p_authorizer);
    if (!u || !u.active) return no('Ese usuario no existe o está desactivado');
    if (!can(u, perm)) return no(`${u.name} no tiene permiso para ${label}`);
    if (u.id === cur.id) return [{ ok: true, authorized_by: u.name, error: null }];
    const m = this.members.get(u.id)!;
    const now = Date.parse(this.db.nowIso());
    if (!m.pin) return no(`${u.name} aún no tiene PIN: debe entrar una vez para crearlo`);
    if (m.lockedUntil != null && m.lockedUntil > now) {
      const s = Math.ceil((m.lockedUntil - now) / 1000);
      return no(`Demasiados PIN errados. Espera ${s} segundo${s === 1 ? '' : 's'} para volver a intentar.`);
    }
    if (a.p_pin === m.pin) {
      Object.assign(m, { failures: 0, lockedUntil: null });
      this.grants = this.grants.filter((g) => !(g.requester === cur.id && g.permission === perm));
      this.grants.push({ requester: cur.id, permission: perm });
      this.log('seguridad', `${u.name} autorizó con su PIN «${label}» para ${cur.name}`);
      return [{ ok: true, authorized_by: `${u.name} (pidió ${cur.name})`, error: null }];
    }
    if (this.wrongPin(m, now)) return no('Demasiados PIN errados. Espera 60 segundos para volver a intentar.');
    const left = 5 - m.failures;
    return no(`PIN de ${u.name} incorrecto. Quedan ${left} intento${left === 1 ? '' : 's'}.`);
  }

  /** pos_use_grant: gasta el permiso de un solo uso de quien llama. */
  private useGrant(perm: PermissionId): boolean {
    const i = this.grants.findIndex((g) => g.requester === this.db.userId && g.permission === perm);
    if (i < 0) return false;
    this.grants.splice(i, 1);
    return true;
  }

  private saveInvite(a: Record<string, unknown>): CloudRow {
    const actor = this.me();
    if (!can(actor, 'gestionar_equipo')) reject('No tienes permiso para gestionar el equipo');
    const role = String(a.p_role) as Role;
    if (role === 'owner') reject('Un dueño nuevo se invita como administrador; después le cambias el rol');
    const email = String(a.p_email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reject('Ese correo no parece válido');
    const id = (a.p_id as string | null) ?? null;
    const permissions = (a.p_permissions as PermissionId[] | null) ?? defaultPermissions(role);
    const next: User = { id: id ?? 'nuevo', name: String(a.p_name).trim().replace(/\s+/g, ' '), role, permissions, pinHash: null, active: true, createdAt: '' };
    const others = [...this.users(), ...this.invites.filter((i) => i.id !== id).map((i) => ({ id: i.id, name: i.name } as User))];
    const problem = userNameProblem(next.name, others, id ?? undefined) ?? userChangeProblem(actor, this.users(), next);
    if (problem) reject(problem);
    if ([...this.members.values()].some((m) => m.email === email)) reject('Ese correo ya tiene cuenta: búscalo en la lista del equipo');
    if (this.invites.some((i) => i.email === email && i.id !== id)) reject('Ese correo ya tiene una invitación pendiente');
    let inv = id ? this.invites.find((i) => i.id === id) : undefined;
    if (id && !inv) reject('Esa invitación ya no está pendiente');
    if (inv) Object.assign(inv, { email, name: next.name, role, permissions });
    else {
      inv = { id: this.db.nextId(), email, name: next.name, role, permissions: [...permissions], createdAt: this.db.nowIso() };
      this.invites.push(inv);
      this.log('equipo', `Invitó a ${inv.name} con el correo ${email}`);
    }
    return { id: inv.id, email, display_name: inv.name, role, permissions };
  }

  private cancelInvite(a: Record<string, unknown>): null {
    if (!can(this.me(), 'gestionar_equipo')) reject('No tienes permiso para gestionar el equipo');
    const before = this.invites.length;
    this.invites = this.invites.filter((i) => i.id !== a.p_id);
    if (this.invites.length === before) reject('Esa invitación ya no está pendiente');
    return null;
  }

  /** Para las pruebas: la persona invitada crea su cuenta (handle_new_user + claim_business_owner). */
  acceptInvite(email: string, userId: string): void {
    const i = this.invites.find((x) => x.email === email) ?? reject('Sin invitación');
    this.invites = this.invites.filter((x) => x !== i);
    this.db.team.push({ id: userId, display_name: i.name });
    this.members.set(userId, { role: i.role, permissions: [...i.permissions], active: false, email, pin: null, failures: 0, lockedUntil: null, createdAt: this.db.nowIso() });
  }

  private claim(): CloudRow {
    const m = this.members.get(this.db.userId);
    if (!m) reject('Usuario de la nube no encontrado');
    return { id: this.db.userId, display_name: this.who(), role: m!.role, active: m!.active, became_owner: false, invited: false };
  }

  private quickRegister(a: Record<string, unknown>, via: string | null = null): string {
    const me = this.me();
    const x = a.p_product as CloudRow;
    if (!(Number(x.price_cents) > 0)) reject('Precio inválido');
    if (!can(me, 'productos') && !this.useGrant('productos')) reject('Registrar un producto pide la autorización de alguien con «Ver y editar productos»');
    return this.db.saveProduct({ barcode: x.barcode, name: x.name, price_cents: x.price_cents, unit: 'und', active: true, category: x.category ?? null, stock: x.stock ?? 0, stock_note: 'Stock inicial' }, via);
  }
}
