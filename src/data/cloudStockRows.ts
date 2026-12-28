/**
 * Filas de la base ↔ tipos de la app para inventario, compras, equipo y bitácora (bloque 176). Funciones puras: las
 * prueba `cloudStockRows.test.ts` y las usan `SupabaseRepository` y la base falsa de las pruebas.
 */
import type { ActivityEntry, ActivityKind } from '../domain/activity';
import { isPermissionId, type PermissionId, type Role } from '../domain/permissions';
import type { PurchaseDoc, PurchaseDocInput, PurchaseDocLine, PurchaseDocStatus, PurchaseDocType } from '../domain/purchaseDocs';
import { cleanIntake } from '../domain/invoiceInbox';
import type { SupplierPayMethod, SupplierPayment } from '../domain/payables';
import type { SupplierReturnReason } from '../domain/supplierReturns';
import type { MovementType, StockMovement } from '../domain/types';
import type { User } from '../domain/users';
import type { WasteReason } from '../domain/waste';
import type { CloudRow } from './cloudDb';
import { isoOf, type NameOf } from './cloudRows';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
const numOrUndef = (v: unknown): number | undefined => (v == null || v === '' ? undefined : num(v));
/** Fecha `date` de Postgres (AAAA-MM-DD, o un timestamp) a AAAA-MM-DD. */
const dayOf = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');

/**
 * En la nube el hash del PIN nunca sale de la base: `listUsers` pone esta marca cuando el usuario tiene PIN (la app
 * solo mira si hay PIN). No es un hash: no sirve para revisar nada fuera de la base.
 */
export const CLOUD_PIN_MARK = 'pin-en-la-nube';
/** Las invitaciones pendientes vienen de `team_members()` con este prefijo en el id. */
export const INVITE_PREFIX = 'invitacion:';

// ───────────── Kardex ─────────────

/** Una fila de `stock_movements` (0001 + recepción 0004/0008, merma 0009, devolución a proveedor 0010, comprobante 0021). */
export function movementFromRow(r: CloudRow, nameOf: NameOf): StockMovement {
  const m: StockMovement = {
    id: String(r.id),
    productId: String(r.product_id),
    type: String(r.type) as MovementType,
    quantity: num(r.quantity),
    stockAfter: num(r.stock_after),
    user: nameOf(r.user_id),
    createdAt: isoOf(r.created_at),
  };
  const saleId = str(r.sale_id);
  if (saleId) m.saleId = saleId;
  const note = str(r.note);
  if (note) m.note = note;
  const receiptId = str(r.receipt_id);
  if (receiptId) {
    m.receipt = { id: receiptId };
    const supplier = str(r.supplier);
    if (supplier) m.receipt.supplier = supplier;
    const document = str(r.document);
    if (document) m.receipt.document = document;
    const docId = str(r.purchase_doc_id);
    if (docId) m.receipt.purchaseDocId = docId;
  }
  const exp = dayOf(r.expires_on);
  if (exp) m.expiresOn = exp;
  const cost = numOrUndef(r.unit_cost_cents);
  const waste = str(r.waste_reason);
  if (waste) m.waste = { reason: waste as WasteReason, ...(cost != null ? { unitCostCents: cost } : {}) };
  const returnId = str(r.supplier_return_id);
  if (returnId) {
    const document = str(r.return_document);
    m.supplierReturn = {
      id: returnId,
      supplier: String(r.return_supplier ?? ''),
      ...(document ? { document } : {}),
      reason: String(r.return_reason) as SupplierReturnReason,
      ...(cost != null ? { unitCostCents: cost } : {}),
    };
  }
  return m;
}

// ───────────── Comprobantes de compra ─────────────

/** Un comprobante (fila de `purchase_docs`), sus líneas y los ingresos que generó al aplicarse. */
export function purchaseDocFromRows(d: CloudRow, lines: CloudRow[], movementIds: string[]): PurchaseDoc {
  const doc: PurchaseDoc = {
    id: String(d.id),
    type: String(d.type) as PurchaseDocType,
    supplierRuc: String(d.supplier_ruc ?? ''),
    supplierName: String(d.supplier_name ?? ''),
    number: String(d.number ?? ''),
    issuedOn: dayOf(d.issued_on),
    condition: d.condition === 'credito' ? 'credito' : 'contado',
    baseCents: num(d.base_cents ?? 0),
    igvCents: num(d.igv_cents ?? 0),
    totalCents: num(d.total_cents ?? 0),
    linesIncludeIgv: d.lines_include_igv === true,
    lines: [...lines]
      .sort((a, b) => num(a.position) - num(b.position))
      .map((l): PurchaseDocLine => {
        const amount = numOrUndef(l.amount_cents);
        const exp = dayOf(l.expires_on);
        return { productId: String(l.product_id), quantity: num(l.quantity), unitCostCents: num(l.unit_cost_cents), ...(amount != null ? { amountCents: amount } : {}), ...(exp ? { expiresOn: exp } : {}) };
      }),
    hasPhoto: typeof d.photo_path === 'string' && d.photo_path !== '',
    status: String(d.status ?? 'borrador') as PurchaseDocStatus,
    createdAt: isoOf(d.created_at),
    createdBy: str(d.created_by_name) ?? 'Usuario de la nube',
    updatedAt: isoOf(d.updated_at ?? d.created_at),
  };
  const supplierId = str(d.supplier_id);
  if (supplierId) doc.supplierId = supplierId;
  const due = dayOf(d.due_on);
  if (due) doc.dueOn = due;
  const note = str(d.note);
  if (note) doc.note = note;
  if (d.applied_at) doc.applied = { at: isoOf(d.applied_at), user: str(d.applied_by_name) ?? 'Usuario de la nube', movementIds };
  if (d.voided_at) doc.voided = { at: isoOf(d.voided_at), user: str(d.voided_by_name) ?? 'Usuario de la nube', reason: String(d.void_reason ?? '') };
  const intake = d.intake ? cleanIntake(d.intake) : null;
  if (intake) doc.intake = intake;
  return doc;
}

/** Lo que recibe `save_purchase_draft` (0021), desde un borrador ya limpio (`cleanPurchaseDoc`). */
export function purchaseDraftArg(id: string | undefined, doc: Omit<PurchaseDocInput, 'id'>): CloudRow {
  return {
    ...(id ? { id } : {}),
    type: doc.type,
    supplier_ruc: doc.supplierRuc ?? '',
    supplier_name: doc.supplierName ?? '',
    supplier_id: doc.supplierId ?? null,
    number: doc.number ?? '',
    issued_on: doc.issuedOn ?? '',
    condition: doc.condition ?? 'contado',
    due_on: doc.dueOn ?? null,
    base_cents: doc.baseCents ?? 0,
    igv_cents: doc.igvCents ?? 0,
    total_cents: doc.totalCents ?? 0,
    lines_include_igv: doc.linesIncludeIgv ?? null,
    lines: (doc.lines ?? []).map((l) => ({ product_id: l.productId, quantity: l.quantity, unit_cost_cents: l.unitCostCents, amount_cents: l.amountCents ?? null, expires_on: l.expiresOn ?? null })),
    note: doc.note ?? null,
  };
}

/** Una fila de `supplier_payments` (0021). */
export function supplierPaymentFromRow(r: CloudRow): SupplierPayment {
  const p: SupplierPayment = {
    id: String(r.id),
    docId: String(r.doc_id),
    at: isoOf(r.created_at),
    amountCents: num(r.amount_cents),
    method: String(r.method) as SupplierPayMethod,
    user: str(r.user_name) ?? 'Usuario de la nube',
  };
  const reference = str(r.reference);
  if (reference) p.reference = reference;
  const note = str(r.note);
  if (note) p.note = note;
  const move = str(r.cash_move_id);
  if (move) p.cashMoveId = move;
  return p;
}

// ───────────── Equipo ─────────────

/** Una fila de `team_members()` (0026). El rol viejo `cajero` es vendedor; el PIN solo como marca. */
export function userFromTeamRow(r: CloudRow): User {
  const raw = String(r.role ?? '');
  const role: Role = raw === 'owner' || raw === 'admin' ? raw : 'vendedor';
  const perms = Array.isArray(r.permissions) ? r.permissions.filter((p): p is PermissionId => typeof p === 'string' && isPermissionId(p)) : [];
  const u: User = {
    id: String(r.id),
    name: String(r.display_name ?? ''),
    role,
    permissions: [...new Set(perms)],
    pinHash: r.has_pin === true ? CLOUD_PIN_MARK : null,
    active: r.active === true,
    createdAt: isoOf(r.created_at),
  };
  const email = str(r.email);
  if (email) u.email = email;
  if (r.invited === true) u.invited = true;
  return u;
}

/** Id de la invitación (uuid) a partir del id que ve la app, o null si no es una invitación. */
export function inviteIdOf(userId: string): string | null {
  return userId.startsWith(INVITE_PREFIX) ? userId.slice(INVITE_PREFIX.length) : null;
}

// ───────────── Bitácora ─────────────

const KINDS: ActivityKind[] = ['precio', 'stock', 'anulacion', 'devolucion', 'descuento', 'promocion', 'turno', 'producto', 'configuracion', 'seguridad', 'respaldo', 'fiado', 'equipo'];

/** Una fila de la vista `activity` (0005/0006): at, user_name, kind, detail. */
export function activityFromRow(r: CloudRow): ActivityEntry {
  const kind = KINDS.includes(r.kind as ActivityKind) ? (r.kind as ActivityKind) : 'producto';
  return { at: isoOf(r.at), user: str(r.user_name) ?? 'Sistema', kind, detail: String(r.detail ?? '') };
}
