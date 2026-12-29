import { formatPEN } from './money';
import { invoiceFromParsed, unitCosts, type InvoiceRead } from './invoiceCosts';
import { parseInvoiceText } from './invoiceText';
import type { SupplierCodes } from './productMatch';
import { productLabel } from './productProfile';
import { centsText, emptyPurchaseForm, setDocType, type PurchaseForm, type PurchaseFormLine } from './purchaseDraft';
import { PURCHASE_STATUS_LABELS, purchaseDocReference, type PurchaseDoc, type PurchaseDocStatus, type PurchaseDocType } from './purchaseDocs';
import { supplierByName, type Supplier } from './suppliers';
import type { Cents, Product } from './types';

/**
 * Almacén › Pedidos (bloque 254, pedido de V45C0 el 2026-12-26): cada factura o boleta del proveedor se lee en dos
 * pasos —un modelo con visión copia la foto a texto y otro, más simple, lo ordena en líneas—, la persona lo revisa y
 * recién al aplicarlo entra al inventario (la parte de aplicar es la de Cuentas › Comprobantes, bloque 125).
 *
 * Si un paso falla no se queda sin nada: sin IA que ordene, el texto se ordena con las reglas de `parseInvoiceText`;
 * sin texto, se intenta la lectura en un solo paso (bloque 241); y siempre queda llenarlo a mano.
 */

export type IntakeOutcome<T> = { ok: true; value: T; via: string } | { ok: false; message: string };

/** Lo que la pantalla le da al flujo (en la app, `ai-proxy`; en las pruebas, funciones falsas). */
export interface IntakePort {
  /** Paso 1: foto → texto (IA con visión). */
  transcribe?: (photo: string) => Promise<IntakeOutcome<string>>;
  /** Paso 2: texto → factura ordenada (IA de texto). */
  order?: (text: string) => Promise<IntakeOutcome<InvoiceRead>>;
  /** Respaldo: foto → factura en un solo paso. */
  direct?: (photo: string) => Promise<IntakeOutcome<InvoiceRead>>;
}

export type IntakeStepId = 'transcribir' | 'ordenar' | 'reglas' | 'directo';

export const INTAKE_STEP_LABELS: Record<IntakeStepId, string> = {
  transcribir: 'Pasar la foto a texto',
  ordenar: 'Ordenar el texto en productos',
  reglas: 'Ordenar el texto sin IA',
  directo: 'Leer la foto en un solo paso',
};

export interface IntakeStepLog {
  step: IntakeStepId;
  ok: boolean;
  /** Quién lo hizo («IA (groq …)») o por qué falló. */
  detail: string;
}

export interface IntakeResult {
  read: InvoiceRead | null;
  transcript: string | null;
  log: IntakeStepLog[];
}

/**
 * Corre la lectura. Bloque 257: primero la foto en un solo paso (con Fireworks Hy4 Flash acierta 20 de 26 líneas de las
 * facturas reales, contra 12 de 25 del lector gratis); si falla, los dos pasos: transcribir → ordenar (IA, o las reglas).
 */
export async function runIntake(photo: string, port: IntakePort, onStep: (s: IntakeStepId) => void = () => {}): Promise<IntakeResult> {
  const log: IntakeStepLog[] = [];
  let transcript: string | null = null;
  if (port.direct) {
    onStep('directo');
    const d = await port.direct(photo);
    log.push({ step: 'directo', ok: d.ok, detail: d.ok ? d.via : d.message });
    if (d.ok) return { read: d.value, transcript, log };
  }
  if (port.transcribe) {
    onStep('transcribir');
    const t = await port.transcribe(photo);
    log.push({ step: 'transcribir', ok: t.ok, detail: t.ok ? t.via : t.message });
    if (t.ok) transcript = t.value;
  }
  if (transcript) {
    if (port.order) {
      onStep('ordenar');
      const o = await port.order(transcript);
      log.push({ step: 'ordenar', ok: o.ok, detail: o.ok ? o.via : o.message });
      if (o.ok) return { read: o.value, transcript, log };
    }
    onStep('reglas');
    const byRules = readFromText(transcript, 'Texto de la foto ordenado sin IA');
    log.push({ step: 'reglas', ok: !!byRules, detail: byRules ? 'Reglas de Facturo' : 'No se encontraron líneas de productos en el texto' });
    if (byRules) return { read: byRules, transcript, log };
  }
  return { read: null, transcript, log };
}

/** Texto (copiado de la foto o pegado) → factura con las reglas sin IA; null si no trae ninguna línea. */
export function readFromText(text: string, via: string, ownRuc?: string): InvoiceRead | null {
  const read = { ...invoiceFromParsed(parseInvoiceText(text, { ownRuc })), via };
  return read.lines.length ? read : null;
}

/** Tipo de comprobante por la serie: F… factura, B… boleta; sin RUC ni serie, nota de venta. */
export function docTypeOf(read: Pick<InvoiceRead, 'number' | 'supplierRuc'>): PurchaseDocType {
  const n = (read.number ?? '').trim().toUpperCase();
  if (/^F[A-Z0-9]{3}-/.test(n)) return 'factura';
  if (/^B[A-Z0-9]{3}-/.test(n)) return 'boleta';
  if (!read.supplierRuc && n) return 'nota_venta';
  return 'factura';
}

export interface PendingLine {
  index: number;
  description: string;
  quantity: number;
  amountCents: Cents | null;
}

export interface IntakeForm {
  form: PurchaseForm;
  /** Líneas de la factura que no se unieron con un producto: la persona las busca o las registra. */
  pending: PendingLine[];
  warnings: string[];
  /** Cuántas líneas se unieron solas. */
  matched: number;
}

/** Costo por unidad con 4 decimales («2.5423»): cabe en la plantilla y el importe manda en la suma. */
const unitCostText = (cents: number) => (cents / 100).toFixed(4).replace(/(\.\d{2}\d*?)0+$/, '$1');

/**
 * Lo leído → la plantilla del comprobante, lista para revisar. Las cantidades quedan en unidades de venta (paquetes ×
 * unidades por paquete, sueltas y bonificación incluidas) y los importes con IGV, para que el stock y el costo que se
 * aplican sean los mismos que muestra Precios y ofertas › Costos.
 */
export function intakeForm(
  read: InvoiceRead,
  products: Product[],
  suppliers: Supplier[],
  today: string,
  opts: { supplierCodes?: SupplierCodes } = {},
): IntakeForm {
  const costs = unitCosts(read, products, opts);
  const byId = new Map(products.map((p) => [p.id, p]));
  let form: PurchaseForm = setDocType(emptyPurchaseForm(today), docTypeOf(read));
  form = {
    ...form,
    supplierRuc: read.supplierRuc ?? '',
    supplierName: read.supplierName ?? '',
    number: (read.number ?? '').trim().toUpperCase(),
    issuedOn: read.issuedOn || today,
    linesIncludeIgv: true,
  };
  const supplier = read.supplierName ? supplierByName(suppliers, read.supplierName) : null;
  if (supplier) form.supplierId = supplier.id;
  const lines: PurchaseFormLine[] = [];
  const pending: PendingLine[] = [];
  let paidCents = 0;
  for (const l of costs.lines) {
    const p = l.productId ? byId.get(l.productId) : undefined;
    if (!p || l.totalUnits <= 0) {
      pending.push({ index: l.index, description: l.description, quantity: l.quantity, amountCents: l.withIgvCents });
      continue;
    }
    const amount = l.free ? 0 : l.withIgvCents;
    if (amount != null) paidCents += amount;
    lines.push({
      productId: p.id,
      name: productLabel(p),
      unit: p.unit,
      quantity: String(Math.round(l.totalUnits * 1000) / 1000),
      unitCost: amount == null ? '' : unitCostText(amount / l.totalUnits),
      amount: amount == null ? '' : centsText(amount, true),
    });
  }
  form.lines = lines;
  if (read.totalCents) form.total = centsText(read.totalCents, true);
  if (read.subtotalCents) form.base = centsText(read.subtotalCents, true);
  if (read.igvCents != null) form.igv = centsText(read.igvCents, true);
  if (!form.total && paidCents && !pending.length) form.total = centsText(paidCents, true);
  const warnings = [...costs.warnings];
  if (pending.length) warnings.push(`${pending.length === 1 ? '1 línea no se unió' : `${pending.length} líneas no se unieron`} con un producto: agrégalas buscándolas o regístralas primero.`);
  return { form, pending, warnings, matched: lines.length };
}

// ---------------------------------------------------------------------------------------------------------------
// La lista de pedidos y su detalle

export interface OrderRow {
  id: string;
  /** Fecha de emisión; si es un borrador sin fecha, el día en que se creó. */
  day: string;
  supplier: string;
  reference: string;
  status: PurchaseDocStatus;
  statusLabel: string;
  items: number;
  totalCents: Cents;
  hasPhoto: boolean;
  /** Ya entró al inventario. */
  inStock: boolean;
}

/** Cada comprobante como una fila de «Pedidos», el más nuevo primero. */
export function orderRows(docs: PurchaseDoc[]): OrderRow[] {
  return docs
    .map((d) => ({
      id: d.id,
      day: d.issuedOn || d.createdAt.slice(0, 10),
      supplier: d.supplierName || d.supplierRuc || 'Proveedor sin nombre',
      reference: purchaseDocReference(d),
      status: d.status,
      statusLabel: PURCHASE_STATUS_LABELS[d.status],
      items: d.lines.length,
      totalCents: d.totalCents,
      hasPhoto: d.hasPhoto,
      inStock: d.status === 'aplicado',
      createdAt: d.createdAt,
    }))
    .sort((a, b) => (a.day === b.day ? b.createdAt.localeCompare(a.createdAt) : b.day.localeCompare(a.day)))
    .map(({ createdAt: _c, ...row }) => row);
}

export interface OrderSummary {
  count: number;
  drafts: number;
  appliedCents: Cents;
  /** Borradores que esperan revisión (lo que falta sumar al inventario). */
  waiting: string;
}

export function orderSummary(docs: PurchaseDoc[]): OrderSummary {
  const drafts = docs.filter((d) => d.status === 'borrador').length;
  const appliedCents = docs.filter((d) => d.status === 'aplicado').reduce((s, d) => s + d.totalCents, 0);
  return {
    count: docs.length,
    drafts,
    appliedCents,
    waiting: drafts === 0 ? 'Nada por revisar' : drafts === 1 ? '1 pedido por revisar' : `${drafts} pedidos por revisar`,
  };
}

export interface OrderDetailLine {
  productId: string;
  name: string;
  quantity: number;
  unit: string;
  /** Importe de la línea como está en el comprobante (o cantidad × costo). */
  amountCents: Cents;
  /** Stock que tenía/tiene ahora el producto (para ver de un vistazo cuánto hay). */
  stockNow: number | null;
}

export interface OrderDetail {
  title: string;
  facts: { label: string; value: string }[];
  lines: OrderDetailLine[];
  /** Unidades que entraron (o entrarían) al inventario. */
  units: number;
}

/** El detalle de un pedido para mostrarlo: datos, productos y qué pasó con el stock. */
export function orderDetail(doc: PurchaseDoc, products: Product[]): OrderDetail {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = doc.lines.map((l) => {
    const p = byId.get(l.productId);
    return {
      productId: l.productId,
      name: p ? productLabel(p) : '(producto que ya no existe)',
      quantity: l.quantity,
      unit: p?.unit ?? 'und',
      amountCents: l.amountCents ?? Math.round(l.unitCostCents * l.quantity),
      stockNow: p ? p.stock : null,
    };
  });
  const facts = [
    { label: 'Proveedor', value: doc.supplierName || '—' },
    { label: 'RUC', value: doc.supplierRuc || '—' },
    { label: 'Emisión', value: doc.issuedOn || '—' },
    { label: 'Condición', value: doc.condition === 'credito' ? `Crédito${doc.dueOn ? ` (vence ${doc.dueOn})` : ''}` : 'Contado' },
    { label: 'Total', value: formatPEN(doc.totalCents) },
    { label: 'Estado', value: PURCHASE_STATUS_LABELS[doc.status] },
  ];
  if (doc.applied) facts.push({ label: 'Al inventario', value: `${doc.applied.at.slice(0, 16).replace('T', ' ')} · ${doc.applied.user}` });
  if (doc.voided) facts.push({ label: 'Anulado', value: `${doc.voided.at.slice(0, 10)} · ${doc.voided.reason}` });
  if (doc.note) facts.push({ label: 'Nota', value: doc.note });
  return { title: purchaseDocReference(doc), facts, lines, units: lines.reduce((s, l) => s + l.quantity, 0) };
}
