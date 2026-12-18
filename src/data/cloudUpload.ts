/**
 * Subir los datos de este equipo a la nube (bloque 177). Lógica pura y sin red: arma las filas de cada tipo a partir del
 * estado local (o de un respaldo `.json`) y las manda por partes a un `UploadPort`; la base real es `import_history`
 * (migración 0027, solo el dueño) y las pruebas usan la base falsa (`testing/fakeCloudImport.ts`).
 *
 * Reglas:
 * - Orden por dependencias: configuración → proveedores → clientes → productos → combos → historial de precios →
 *   promociones → teclas rápidas → turnos → efectivo → ventas → comprobantes → kardex → pagos a proveedores → abonos →
 *   fotos. (Las ventas van antes que el kardex y los comprobantes antes que el kardex porque los movimientos las citan.)
 * - Idempotente por id: cada fila lleva su id (uuid del equipo; uno que no lo sea se pasa a un uuid fijo con
 *   `cloudUuid`). Lo que ya está en la nube se salta; repetir la carga no duplica.
 * - Lo que ya existe con OTRO id pero la misma clave natural (proveedor por nombre, producto por código) se reapunta:
 *   la base devuelve su id de la nube y las filas que dependen de él lo usan (`IdMaps`).
 * - Historia fiel: las ventas llevan los precios, costos, descuentos, fecha y número de entonces; nada se recalcula ni
 *   mueve el stock (cada producto sube con el stock que tenía y el kardex llega como historia).
 * - Por partes, con avance, y un resumen por tipo (subidos / saltados / con error). Un error en una fila no frena las
 *   demás; si la conexión falla varias veces seguidas se detiene y se puede repetir sin duplicar.
 * - Usuarios del Equipo, bitácora, versiones de la apariencia, ventas en espera y PIN no suben: las cuentas se
 *   invitan desde Equipo y lo demás nace de nuevo en la nube.
 */
import type { CashMove } from '../domain/cashMoves';
import type { CreditPayment } from '../domain/credit';
import type { SupplierPayment } from '../domain/payables';
import type { PurchaseDoc } from '../domain/purchaseDocs';
import type { Promotion } from '../domain/promotions';
import type { Settings } from '../domain/settings';
import type { CashShift } from '../domain/shifts';
import type { Supplier } from '../domain/suppliers';
import type { Customer, PriceChange, Product, Sale, StockMovement } from '../domain/types';
import type { CloudRow } from './cloudDb';
import { bulkToRow, profileToRow } from './cloudRows';

// ───────────── Tipos ─────────────

/** Los tipos que se mandan a `import_history` (el mismo nombre que usa la función SQL). */
export type ImportKind =
  | 'suppliers' | 'customers' | 'products' | 'combos' | 'price_changes' | 'promotions' | 'shifts' | 'cash_moves' | 'sales'
  | 'purchase_docs' | 'movements' | 'supplier_payments' | 'credit_payments' | 'purchase_doc_photos';

/** Las etapas de la carga (algunas no son filas de `import_history`: la configuración, las teclas y las fotos). */
export type UploadKind = 'settings' | ImportKind | 'quick_keys' | 'product_photos';

export interface UploadStage {
  kind: UploadKind;
  label: string;
}

/** En este orden se sube. */
export const UPLOAD_STAGES: UploadStage[] = [
  { kind: 'settings', label: 'Configuración y apariencia' },
  { kind: 'suppliers', label: 'Proveedores' },
  { kind: 'customers', label: 'Clientes' },
  { kind: 'products', label: 'Productos' },
  { kind: 'combos', label: 'Combos' },
  { kind: 'price_changes', label: 'Historial de precios' },
  { kind: 'promotions', label: 'Promociones' },
  { kind: 'quick_keys', label: 'Teclas rápidas' },
  { kind: 'shifts', label: 'Turnos de caja' },
  { kind: 'cash_moves', label: 'Entradas y salidas de efectivo' },
  { kind: 'sales', label: 'Ventas' },
  { kind: 'purchase_docs', label: 'Comprobantes de compra' },
  { kind: 'movements', label: 'Movimientos de stock' },
  { kind: 'supplier_payments', label: 'Pagos a proveedores' },
  { kind: 'credit_payments', label: 'Abonos de fiado' },
  { kind: 'product_photos', label: 'Fotos de productos' },
  { kind: 'purchase_doc_photos', label: 'Fotos de comprobantes' },
];

/** Lo que la base devuelve por cada tanda. */
export interface ImportResult {
  uploaded: number;
  skipped: number;
  /** id del equipo → id de la nube, de lo que ya existía con otro id (mismo nombre o código). */
  mapped: Record<string, string>;
  errors: { id: string; message: string }[];
}

/** Lo que la carga necesita de la nube. La real está en `cloudUploadPort.ts`; las pruebas usan una falsa. */
export interface UploadPort {
  importRows(kind: ImportKind, rows: CloudRow[]): Promise<ImportResult>;
  /** La configuración con el logo; sin teclas rápidas (esas suben cuando ya están los productos). */
  saveSettings(settings: Settings): Promise<void>;
  setQuickKeys(keys: { product_id: string; label: string | null }[]): Promise<void>;
  /** 'skipped' si ese producto ya tenía foto. */
  productPhoto(productId: string, dataUrl: string): Promise<'uploaded' | 'skipped'>;
  /** Sube el archivo y deja su ruta en el comprobante. 'skipped' si ya tenía foto. */
  purchasePhoto(docId: string, dataUrl: string): Promise<'uploaded' | 'skipped'>;
}

/** Los datos a subir: el estado local o el de un respaldo, más las fotos. */
export interface UploadSource {
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  movements: StockMovement[];
  priceChanges: PriceChange[];
  settings: Settings;
  shifts: CashShift[];
  promotions: Promotion[];
  suppliers: Supplier[];
  creditPayments: CreditPayment[];
  cashMoves: CashMove[];
  purchaseDocs: PurchaseDoc[];
  supplierPayments: SupplierPayment[];
  photos?: Record<string, string>;
  purchasePhotos?: Record<string, string>;
}

export interface UploadOptions {
  /** Subir también la configuración y la apariencia (por defecto sí). */
  includeSettings?: boolean;
  /** Filas por llamada; por defecto según el tipo. */
  chunkSize?: number;
  /** Se llama tras cada tanda. */
  onProgress?: (p: UploadProgress) => void;
  /** Devolver true detiene la carga entre tandas (lo hecho queda; se puede continuar repitiéndola). */
  shouldStop?: () => boolean;
}

export interface UploadProgress {
  kind: UploadKind;
  label: string;
  /** Filas de esta etapa ya procesadas y el total de la etapa. */
  done: number;
  total: number;
  /** Lo mismo, de toda la carga. */
  overallDone: number;
  overallTotal: number;
}

export interface UploadError {
  id: string;
  message: string;
}

export interface KindSummary {
  kind: UploadKind;
  label: string;
  total: number;
  uploaded: number;
  skipped: number;
  failed: number;
  /** Los primeros errores (`MAX_ERRORS_SHOWN`); el total está en `failed`. */
  errors: UploadError[];
}

export interface UploadSummary {
  kinds: KindSummary[];
  uploaded: number;
  skipped: number;
  failed: number;
  /** Por qué se detuvo antes de terminar (conexión caída, o «Detener»); undefined si llegó al final. */
  stopped?: string;
}

export const MAX_ERRORS_SHOWN = 20;
/** Tandas seguidas que pueden fallar de golpe (sin conexión) antes de detener la carga. */
const MAX_CONSECUTIVE_FAILURES = 3;

const CHUNK: Partial<Record<UploadKind, number>> = { sales: 40, products: 100, movements: 200, purchase_docs: 50 };
const DEFAULT_CHUNK = 100;

// ───────────── Ids ─────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un id del equipo como uuid de la nube: uno válido queda igual; otro se convierte siempre en el mismo uuid. */
export function cloudUuid(id: string): string {
  if (UUID.test(id)) return id.toLowerCase();
  // Cuatro hashes FNV-1a de 32 bits con semillas distintas: 128 bits, estables entre cargas y navegadores.
  const words = [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca6b].map((seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  });
  const hex = words.map((w) => w.toString(16).padStart(8, '0')).join('');
  // Versión 4 y variante 10xx, para que Postgres lo acepte como uuid.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Cómo se reapuntan los ids cuando la nube ya tenía lo mismo con otro id. */
export class IdMaps {
  private maps: Record<'products' | 'suppliers', Map<string, string>> = { products: new Map(), suppliers: new Map() };

  add(kind: 'products' | 'suppliers', mapped: Record<string, string>): void {
    for (const [from, to] of Object.entries(mapped)) this.maps[kind].set(from, to);
  }

  product(id: string): string {
    const u = cloudUuid(id);
    return this.maps.products.get(u) ?? u;
  }

  supplier(id: string | undefined): string | null {
    if (!id) return null;
    const u = cloudUuid(id);
    return this.maps.suppliers.get(u) ?? u;
  }
}

// ───────────── Filas de cada tipo ─────────────

const nz = <T>(v: T | undefined | null): T | null => (v === undefined || v === null ? null : v);

export function supplierRows(src: UploadSource): CloudRow[] {
  return src.suppliers.map((s) => ({ id: cloudUuid(s.id), name: s.name, phone: nz(s.phone), note: nz(s.note), lead_days: nz(s.leadDays) }));
}

export function customerRows(src: UploadSource): CloudRow[] {
  return src.customers
    .filter((c) => c.docType !== 'NONE' && c.docNumber.trim() !== '')
    .map((c) => ({ doc_type: c.docType, doc_number: c.docNumber, name: nz(c.name), credit_limit_cents: nz(c.creditLimitCents) }));
}

/** Un combo no lleva stock propio (el de sus partes manda); los demás suben con el stock que tenían. */
export function productRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  return src.products.map((p) => ({
    id: cloudUuid(p.id),
    barcode: p.barcode,
    name: p.name,
    price_cents: p.priceCents,
    cost_cents: nz(p.costCents),
    stock: p.combo?.length ? 0 : p.stock,
    unit: p.unit,
    active: p.active,
    category: nz(p.category),
    plu: nz(p.plu),
    min_stock: p.minStock,
    supplier_id: maps.supplier(p.supplierId),
    alt_barcodes: p.altBarcodes ?? [],
    wholesale: (p.wholesale ?? []).map((t) => ({ min_qty: t.minQty, price_cents: t.priceCents })),
    bulk: p.bulk && p.unit === 'kg' ? bulkToRow(p.bulk) : null,
    ...profileToRow(p),
  }));
}

export function comboRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  return src.products
    .filter((p) => p.combo?.length)
    .map((p) => ({ id: maps.product(p.id), combo: (p.combo ?? []).map((c) => ({ product_id: maps.product(c.productId), quantity: c.quantity })) }));
}

export function priceChangeRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  return src.priceChanges.map((c) => ({
    id: cloudUuid(c.id), product_id: maps.product(c.productId), old_price_cents: c.oldPriceCents, new_price_cents: c.newPriceCents,
    user_name: c.user, created_at: c.createdAt,
  }));
}

export function promotionRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  return src.promotions.map((p) => ({
    id: cloudUuid(p.id), product_id: maps.product(p.productId), kind: p.kind, n: p.n, m: nz(p.m), price_cents: nz(p.priceCents),
    from_day: nz(p.from), to_day: nz(p.to), active: p.active,
  }));
}

export function shiftRows(src: UploadSource): CloudRow[] {
  return src.shifts.map((s) => ({
    id: cloudUuid(s.id),
    opened_at: s.openedAt,
    opened_by_name: s.openedBy,
    opening_float_cents: s.openingFloatCents,
    ...(s.closed
      ? {
          closed_at: s.closed.at, closed_by_name: s.closed.by, counted_cents: s.closed.countedCents, expected_cents: s.closed.expectedCents,
          sales_count: s.closed.salesCount, note: nz(s.closed.note), count: nz(s.closed.count),
        }
      : {}),
  }));
}

export function cashMoveRows(src: UploadSource): CloudRow[] {
  return src.cashMoves.map((m) => ({
    id: cloudUuid(m.id), shift_id: cloudUuid(m.shiftId), direction: m.direction, amount_cents: m.amountCents, reason: m.reason,
    user_name: m.user, created_at: m.at,
  }));
}

/** La venta tal como se hizo: precios, costos, descuentos, fecha y número de entonces. */
export function saleRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  const unitOf = new Map(src.products.map((p) => [p.id, p.unit]));
  return src.sales.map((s) => {
    const row: CloudRow = {
      id: cloudUuid(s.id),
      number: s.number,
      created_at: s.createdAt,
      cashier_name: s.cashier,
      customer: s.customer && s.customer.docType !== 'NONE' ? { doc_type: s.customer.docType, doc_number: s.customer.docNumber, name: nz(s.customer.name) } : null,
      subtotal_cents: s.subtotalCents,
      tax_cents: s.taxCents,
      total_cents: s.totalCents,
      gross_cents: s.lines.reduce((n, l) => n + l.lineTotalCents, 0),
      status: s.status,
      lines: s.lines.map((l) => ({
        product_id: maps.product(l.productId),
        barcode: l.barcode,
        name: l.name,
        unit: unitOf.get(l.productId) ?? 'und',
        unit_price_cents: l.unitPriceCents,
        quantity: l.quantity,
        line_total_cents: l.lineTotalCents,
        unit_cost_cents: nz(l.unitCostCents),
        combo: l.combo?.length ? l.combo.map((c) => ({ product_id: maps.product(c.productId), quantity: c.quantity })) : null,
        ...(l.discount
          ? {
              discount_kind: l.discount.kind, discount_value: l.discount.value, discount_reason: l.discount.reason, discount_cents: l.discount.cents,
              promotion_id: l.discount.promotionId ? cloudUuid(l.discount.promotionId) : null, wholesale: l.discount.wholesale === true,
            }
          : {}),
      })),
      payments: s.payments.map((p) => ({
        method: p.method, amount_cents: p.amountCents, received_cents: nz(p.receivedCents), change_cents: nz(p.changeCents), reference: nz(p.reference),
      })),
    };
    if (s.voided) Object.assign(row, { voided_at: s.voided.at, voided_by_name: s.voided.user, void_reason: s.voided.reason });
    if (s.discount) {
      Object.assign(row, {
        discount_kind: s.discount.kind, discount_value: s.discount.value, discount_reason: s.discount.reason, discount_cents: s.discount.cents,
        discount_by_name: s.discount.user,
      });
    }
    if (s.returns?.length) {
      row.returns = s.returns.map((r) => ({
        id: cloudUuid(r.id), created_at: r.at, user_name: r.user, reason: r.reason, refund_method: r.refundMethod, refund_cents: r.refundCents,
        lines: r.lines.map((l) => ({ product_id: maps.product(l.productId), name: l.name, quantity: l.quantity, amount_cents: l.amountCents })),
      }));
    }
    return row;
  });
}

export function purchaseDocRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  const movementById = new Map(src.movements.map((m) => [m.id, m]));
  return src.purchaseDocs.map((d) => {
    const firstMove = d.applied?.movementIds.map((id) => movementById.get(id)).find((m) => m?.receipt?.id);
    return {
      id: cloudUuid(d.id),
      type: d.type,
      supplier_ruc: d.supplierRuc,
      supplier_name: d.supplierName,
      supplier_id: maps.supplier(d.supplierId),
      number: d.number,
      issued_on: d.issuedOn || null,
      condition: d.condition,
      due_on: d.condition === 'credito' ? nz(d.dueOn) : null,
      base_cents: d.baseCents,
      igv_cents: d.igvCents,
      total_cents: d.totalCents,
      lines_include_igv: d.linesIncludeIgv,
      note: nz(d.note),
      status: d.status,
      created_at: d.createdAt,
      created_by_name: d.createdBy,
      updated_at: d.updatedAt,
      applied_at: d.applied?.at ?? null,
      applied_by_name: d.applied?.user ?? null,
      receipt_id: firstMove?.receipt?.id ? cloudUuid(firstMove.receipt.id) : null,
      voided_at: d.voided?.at ?? null,
      voided_by_name: d.voided?.user ?? null,
      void_reason: d.voided?.reason ?? null,
      lines: d.lines.map((l) => ({ product_id: maps.product(l.productId), quantity: l.quantity, unit_cost_cents: l.unitCostCents, amount_cents: nz(l.amountCents) })),
    };
  });
}

export function movementRows(src: UploadSource, maps: IdMaps): CloudRow[] {
  return src.movements.map((m) => ({
    id: cloudUuid(m.id),
    product_id: maps.product(m.productId),
    type: m.type,
    quantity: m.quantity,
    stock_after: m.stockAfter,
    sale_id: m.saleId ? cloudUuid(m.saleId) : null,
    note: nz(m.note),
    user_name: m.user,
    created_at: m.createdAt,
    receipt_id: m.receipt ? cloudUuid(m.receipt.id) : null,
    supplier: nz(m.receipt?.supplier),
    document: nz(m.receipt?.document),
    purchase_doc_id: m.receipt?.purchaseDocId ? cloudUuid(m.receipt.purchaseDocId) : null,
    expires_on: nz(m.expiresOn),
    waste_reason: nz(m.waste?.reason),
    unit_cost_cents: nz(m.waste?.unitCostCents ?? m.supplierReturn?.unitCostCents),
    supplier_return_id: m.supplierReturn ? cloudUuid(m.supplierReturn.id) : null,
    return_supplier: nz(m.supplierReturn?.supplier),
    return_document: nz(m.supplierReturn?.document),
    return_reason: nz(m.supplierReturn?.reason),
  }));
}

export function supplierPaymentRows(src: UploadSource): CloudRow[] {
  return src.supplierPayments.map((p) => ({
    id: cloudUuid(p.id), doc_id: cloudUuid(p.docId), created_at: p.at, amount_cents: p.amountCents, method: p.method, reference: nz(p.reference),
    note: nz(p.note), user_name: p.user, cash_move_id: p.cashMoveId ? cloudUuid(p.cashMoveId) : null,
  }));
}

export function creditPaymentRows(src: UploadSource): CloudRow[] {
  return src.creditPayments.map((p) => ({
    id: cloudUuid(p.id), doc_type: p.docType, doc_number: p.docNumber, created_at: p.at, amount_cents: p.amountCents, method: p.method,
    reference: nz(p.reference), note: nz(p.note), user_name: p.user,
  }));
}

// ───────────── Plan y carga ─────────────

/** Cuántas filas tiene cada etapa (para mostrar «se subirán…» y calcular el avance). */
export function planUpload(src: UploadSource, opts: Pick<UploadOptions, 'includeSettings'> = {}): { kind: UploadKind; label: string; total: number }[] {
  const photos = src.photos ?? {};
  const known = new Set(src.products.map((p) => p.id));
  const docIds = new Set(src.purchaseDocs.map((d) => d.id));
  const purchasePhotos = src.purchasePhotos ?? {};
  const count: Record<UploadKind, number> = {
    settings: opts.includeSettings === false ? 0 : 1,
    suppliers: src.suppliers.length,
    customers: customerRows(src).length,
    products: src.products.length,
    combos: src.products.filter((p) => p.combo?.length).length,
    price_changes: src.priceChanges.length,
    promotions: src.promotions.length,
    quick_keys: src.settings.quickKeys.length && opts.includeSettings !== false ? 1 : 0,
    shifts: src.shifts.length,
    cash_moves: src.cashMoves.length,
    sales: src.sales.length,
    purchase_docs: src.purchaseDocs.length,
    movements: src.movements.length,
    supplier_payments: src.supplierPayments.length,
    credit_payments: src.creditPayments.length,
    product_photos: Object.keys(photos).filter((id) => known.has(id)).length,
    purchase_doc_photos: Object.keys(purchasePhotos).filter((id) => docIds.has(id)).length,
  };
  return UPLOAD_STAGES.map((s) => ({ kind: s.kind, label: s.label, total: count[s.kind] })).filter((s) => s.total > 0);
}

const errorText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'No se pudo conectar con la nube');

/**
 * Sube todo en orden. Nunca lanza: lo que falla queda en el resumen. Se puede repetir las veces que haga falta.
 */
export async function runUpload(src: UploadSource, port: UploadPort, opts: UploadOptions = {}): Promise<UploadSummary> {
  const plan = planUpload(src, opts);
  const overallTotal = plan.reduce((n, s) => n + s.total, 0);
  const maps = new IdMaps();
  const summary: UploadSummary = { kinds: [], uploaded: 0, skipped: 0, failed: 0 };
  let overallDone = 0;
  let consecutive = 0;

  for (const stage of plan) {
    const k: KindSummary = { kind: stage.kind, label: stage.label, total: stage.total, uploaded: 0, skipped: 0, failed: 0, errors: [] };
    summary.kinds.push(k);
    let done = 0;
    const progress = () => opts.onProgress?.({ kind: stage.kind, label: stage.label, done, total: stage.total, overallDone, overallTotal });
    const fail = (id: string, message: string) => {
      k.failed++;
      if (k.errors.length < MAX_ERRORS_SHOWN) k.errors.push({ id, message });
    };
    const advance = (n: number) => {
      done += n;
      overallDone += n;
      progress();
    };
    /** Una tanda: true si salió (con o sin errores de fila), false si la conexión falló. */
    const attempt = async (ids: string[], call: () => Promise<void>): Promise<boolean> => {
      try {
        await call();
        consecutive = 0;
        advance(ids.length);
        return true;
      } catch (e) {
        consecutive++;
        const message = errorText(e);
        for (const id of ids) fail(id, message);
        advance(ids.length);
        if (consecutive >= MAX_CONSECUTIVE_FAILURES) summary.stopped = `Se detuvo porque la nube no respondió: ${message}`;
        return false;
      }
    };
    progress();

    if (stage.kind === 'settings') {
      await attempt(['configuración'], async () => {
        await port.saveSettings({ ...src.settings, quickKeys: [] });
        k.uploaded++;
      });
    } else if (stage.kind === 'quick_keys') {
      await attempt(['teclas rápidas'], async () => {
        await port.setQuickKeys(src.settings.quickKeys.map((q) => ({ product_id: maps.product(q.productId), label: q.label ?? null })));
        k.uploaded++;
      });
    } else if (stage.kind === 'product_photos' || stage.kind === 'purchase_doc_photos') {
      const isProduct = stage.kind === 'product_photos';
      const valid = new Set((isProduct ? src.products : src.purchaseDocs).map((x) => x.id));
      const files = Object.entries((isProduct ? src.photos : src.purchasePhotos) ?? {}).filter(([id]) => valid.has(id));
      for (const [id, dataUrl] of files) {
        if (summary.stopped) break;
        if (opts.shouldStop?.()) {
          summary.stopped = 'Detenida por quien la inició';
          break;
        }
        await attempt([id], async () => {
          const r = isProduct ? await port.productPhoto(maps.product(id), dataUrl) : await port.purchasePhoto(cloudUuid(id), dataUrl);
          if (r === 'uploaded') k.uploaded++;
          else k.skipped++;
        });
      }
    } else {
      const rows = rowsFor(stage.kind, src, maps);
      const size = opts.chunkSize ?? CHUNK[stage.kind] ?? DEFAULT_CHUNK;
      for (let i = 0; i < rows.length; i += size) {
        if (summary.stopped) break;
        if (opts.shouldStop?.()) {
          summary.stopped = 'Detenida por quien la inició';
          break;
        }
        const chunk = rows.slice(i, i + size);
        await attempt(chunk.map(rowId), async () => {
          const r = await port.importRows(stage.kind as ImportKind, chunk);
          k.uploaded += r.uploaded;
          k.skipped += r.skipped;
          for (const e of r.errors) fail(e.id, e.message);
          if (stage.kind === 'suppliers' || stage.kind === 'products') maps.add(stage.kind, r.mapped);
        });
      }
    }
    summary.uploaded += k.uploaded;
    summary.skipped += k.skipped;
    summary.failed += k.failed;
    if (summary.stopped) break;
  }
  return summary;
}

function rowId(r: CloudRow): string {
  return String(r.id ?? r.doc_number ?? '?');
}

function rowsFor(kind: UploadKind, src: UploadSource, maps: IdMaps): CloudRow[] {
  switch (kind) {
    case 'suppliers': return supplierRows(src);
    case 'customers': return customerRows(src);
    case 'products': return productRows(src, maps);
    case 'combos': return comboRows(src, maps);
    case 'price_changes': return priceChangeRows(src, maps);
    case 'promotions': return promotionRows(src, maps);
    case 'shifts': return shiftRows(src);
    case 'cash_moves': return cashMoveRows(src);
    case 'sales': return saleRows(src, maps);
    case 'purchase_docs': return purchaseDocRows(src, maps);
    case 'movements': return movementRows(src, maps);
    case 'supplier_payments': return supplierPaymentRows(src);
    case 'credit_payments': return creditPaymentRows(src);
    default: return [];
  }
}

// ───────────── Textos ─────────────

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('es-PE')} ${n === 1 ? one : many}`;

/** Una línea por etapa: «Productos: 120 subidos, 3 ya estaban, 1 con error». */
export function kindLine(k: KindSummary): string {
  const parts = [`${k.uploaded.toLocaleString('es-PE')} subidos`];
  if (k.skipped) parts.push(`${k.skipped.toLocaleString('es-PE')} ya estaban`);
  if (k.failed) parts.push(`${plural(k.failed, 'con error', 'con error')}`);
  return `${k.label}: ${parts.join(', ')}`;
}

export function summaryText(s: UploadSummary): string {
  const head = s.stopped
    ? s.stopped
    : s.failed
      ? 'Terminó con errores: lo que falló se puede corregir y repetir la carga (lo ya subido no se duplica).'
      : 'Listo: todo quedó en la nube.';
  const total = `Subidos ${s.uploaded.toLocaleString('es-PE')}, ya estaban ${s.skipped.toLocaleString('es-PE')}, con error ${s.failed.toLocaleString('es-PE')}.`;
  return [head, total, ...s.kinds.map(kindLine)].join('\n');
}

/** El plan en una frase, para confirmar antes de subir. */
export function planText(plan: { label: string; total: number }[]): string {
  return plan.map((p) => `${p.total.toLocaleString('es-PE')} · ${p.label.toLowerCase()}`).join('\n');
}
