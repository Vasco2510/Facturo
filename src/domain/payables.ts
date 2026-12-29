/**
 * Cuentas por pagar (bloque 127): lo que se le debe a cada proveedor por los comprobantes a crédito.
 *
 * - Una deuda nace al aplicar un comprobante a crédito con montos (factura, boleta o nota de venta; la guía no trae
 *   montos). Un borrador todavía no es deuda (la mercadería no entró) y un anulado deja de serlo; los pagos que tenía
 *   se conservan como registro, pero ya no cuentan en ningún saldo.
 * - Se paga en partes, con su medio de pago. El efectivo sale de la caja: el repositorio deja una salida en el turno
 *   abierto (`CashMove` con `supplierPaymentId`), así el cierre y lo que debería haber en caja ya la cuentan. Esa
 *   salida no es un gasto del día: la compra ya se contó al aplicar el comprobante.
 * - Avisos: vencidos (la fecha de vencimiento ya pasó y queda saldo) y por vencer (vence dentro de `soonDays`, hoy
 *   incluido).
 *
 * Funciones puras: «hoy» llega como parámetro (AAAA-MM-DD de Lima) para que las pruebas no dependan del reloj.
 */
import { daysBetween } from './expiry';
import { formatPEN } from './money';
import { PAYMENT_METHODS } from './payment';
import { hasAmounts, purchaseDocReference, supplierKeyOf, type PurchaseDoc } from './purchaseDocs';
import type { Cents, PaymentMethod } from './types';

export type SupplierPayMethod = Exclude<PaymentMethod, 'fiado'>;

export const SUPPLIER_PAY_METHODS: { id: SupplierPayMethod; label: string }[] = PAYMENT_METHODS.filter((m) => m.id !== 'fiado').map((m) => ({ id: m.id as SupplierPayMethod, label: m.label }));

export interface SupplierPayment {
  id: string;
  /** El comprobante de compra que se paga. */
  docId: string;
  at: string; // ISO
  amountCents: Cents;
  method: SupplierPayMethod;
  /** N° de operación de la transferencia, Yape, Plin o tarjeta. */
  reference?: string;
  note?: string;
  user: string;
  /** Solo en efectivo: la salida de caja que dejó en el turno. */
  cashMoveId?: string;
}

/** Días hacia adelante que cuentan como «por vencer» (hoy incluido). */
export const DEFAULT_SOON_DAYS = 7;
export const SUPPLIER_PAY_REFERENCE_MAX = 60;
export const SUPPLIER_PAY_NOTE_MAX = 200;

export type PayableStatus = 'vencido' | 'por_vencer' | 'al_dia' | 'pagado' | 'sin_vencimiento';

export const PAYABLE_STATUS_LABELS: Record<PayableStatus, string> = {
  vencido: 'Vencido',
  por_vencer: 'Por vencer',
  al_dia: 'Al día',
  pagado: 'Pagado',
  sin_vencimiento: 'Sin vencimiento',
};

/** ¿Es una deuda con el proveedor? Aplicado, a crédito y con montos. */
export function isPayable(doc: Pick<PurchaseDoc, 'status' | 'condition' | 'type' | 'totalCents'>): boolean {
  return doc.status === 'aplicado' && doc.condition === 'credito' && hasAmounts(doc.type) && doc.totalCents > 0;
}

/** Lo pagado de un comprobante. */
export function paidCents(docId: string, payments: SupplierPayment[]): Cents {
  return payments.reduce((t, p) => (p.docId === docId ? t + p.amountCents : t), 0);
}

export interface PayableDoc {
  doc: PurchaseDoc;
  paidCents: Cents;
  balanceCents: Cents;
  /** Días que faltan para el vencimiento (negativo = vencido hace tantos días); null sin fecha. */
  daysLeft: number | null;
  status: PayableStatus;
  payments: SupplierPayment[];
}

function statusOf(balance: Cents, daysLeft: number | null, soonDays: number): PayableStatus {
  if (balance <= 0) return 'pagado';
  if (daysLeft == null) return 'sin_vencimiento';
  if (daysLeft < 0) return 'vencido';
  if (daysLeft < soonDays) return 'por_vencer';
  return 'al_dia';
}

/**
 * Cada comprobante por pagar con lo pagado, el saldo y su estado. Primero los vencidos (el más atrasado primero),
 * luego por fecha de vencimiento; los pagados al final. `includePaid: false` deja solo los que tienen saldo.
 */
export function payableDocs(docs: PurchaseDoc[], payments: SupplierPayment[], today: string, opts: { soonDays?: number; includePaid?: boolean } = {}): PayableDoc[] {
  const soonDays = opts.soonDays ?? DEFAULT_SOON_DAYS;
  const out: PayableDoc[] = [];
  for (const doc of docs) {
    if (!isPayable(doc)) continue;
    const mine = payments.filter((p) => p.docId === doc.id).sort((a, b) => a.at.localeCompare(b.at));
    const paid = mine.reduce((t, p) => t + p.amountCents, 0);
    const balanceCents = Math.max(0, doc.totalCents - paid);
    const daysLeft = doc.dueOn ? daysBetween(today, doc.dueOn) : null;
    const status = statusOf(balanceCents, daysLeft, soonDays);
    if (status === 'pagado' && opts.includePaid === false) continue;
    out.push({ doc, paidCents: paid, balanceCents, daysLeft, status, payments: mine });
  }
  const rank = (p: PayableDoc) => (p.status === 'pagado' ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b) || (a.doc.dueOn ?? '9999').localeCompare(b.doc.dueOn ?? '9999') || a.doc.issuedOn.localeCompare(b.doc.issuedOn));
}

/** Saldo de un comprobante (0 si no es deuda). */
export function docBalance(doc: PurchaseDoc, payments: SupplierPayment[]): Cents {
  if (!isPayable(doc)) return 0;
  return Math.max(0, doc.totalCents - paidCents(doc.id, payments));
}

export interface SupplierBalance {
  /** `supplierKeyOf`: el RUC o el nombre. */
  key: string;
  name: string;
  ruc: string;
  /** Comprobantes con saldo. */
  docCount: number;
  totalCents: Cents;
  paidCents: Cents;
  balanceCents: Cents;
  overdueCents: Cents;
  dueSoonCents: Cents;
  /** El vencimiento más cercano entre los que tienen saldo. */
  nextDueOn: string | null;
}

/** Saldo por proveedor (solo los que deben algo): primero el que más tiene vencido, luego el de mayor saldo. */
export function supplierBalances(docs: PurchaseDoc[], payments: SupplierPayment[], today: string, soonDays = DEFAULT_SOON_DAYS): SupplierBalance[] {
  const by = new Map<string, SupplierBalance>();
  for (const p of payableDocs(docs, payments, today, { soonDays, includePaid: false })) {
    const key = supplierKeyOf(p.doc);
    const b = by.get(key) ?? { key, name: p.doc.supplierName || '(sin nombre)', ruc: p.doc.supplierRuc, docCount: 0, totalCents: 0, paidCents: 0, balanceCents: 0, overdueCents: 0, dueSoonCents: 0, nextDueOn: null };
    b.docCount++;
    b.totalCents += p.doc.totalCents;
    b.paidCents += p.paidCents;
    b.balanceCents += p.balanceCents;
    if (p.status === 'vencido') b.overdueCents += p.balanceCents;
    if (p.status === 'por_vencer') b.dueSoonCents += p.balanceCents;
    if (p.doc.dueOn && (!b.nextDueOn || p.doc.dueOn < b.nextDueOn)) b.nextDueOn = p.doc.dueOn;
    by.set(key, b);
  }
  return [...by.values()].sort((a, b) => b.overdueCents - a.overdueCents || b.balanceCents - a.balanceCents || a.name.localeCompare(b.name, 'es'));
}

export interface PayablesAlert {
  level: 'vencido' | 'por_vencer';
  docId: string;
  message: string;
}

export interface PayablesSummary {
  balanceCents: Cents;
  overdue: { count: number; cents: Cents };
  dueSoon: { count: number; cents: Cents };
  /** Un aviso por comprobante vencido o por vencer, en el orden de `payableDocs`. */
  alerts: PayablesAlert[];
}

const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

function whenText(daysLeft: number): string {
  if (daysLeft === 0) return 'vence hoy';
  if (daysLeft === 1) return 'vence mañana';
  if (daysLeft > 1) return `vence en ${daysLeft} días`;
  return daysLeft === -1 ? 'venció ayer' : `venció hace ${-daysLeft} días`;
}

/** Texto del aviso: «Factura F001-7 de Distribuidora SAC: debes S/ 50.00, venció hace 3 días (12/12/2026)». */
export function payableAlertText(p: Pick<PayableDoc, 'doc' | 'balanceCents' | 'daysLeft'>): string {
  const who = p.doc.supplierName ? ` de ${p.doc.supplierName}` : '';
  const when = p.daysLeft == null || !p.doc.dueOn ? '' : `, ${whenText(p.daysLeft)} (${dayLabel(p.doc.dueOn)})`;
  return `${purchaseDocReference(p.doc)}${who}: debes ${formatPEN(p.balanceCents)}${when}`;
}

/** Totales y avisos de vencidos y por vencer. */
export function payablesSummary(docs: PurchaseDoc[], payments: SupplierPayment[], today: string, soonDays = DEFAULT_SOON_DAYS): PayablesSummary {
  const list = payableDocs(docs, payments, today, { soonDays, includePaid: false });
  const sum = (s: PayableStatus) => list.filter((p) => p.status === s);
  const overdue = sum('vencido');
  const dueSoon = sum('por_vencer');
  return {
    balanceCents: list.reduce((t, p) => t + p.balanceCents, 0),
    overdue: { count: overdue.length, cents: overdue.reduce((t, p) => t + p.balanceCents, 0) },
    dueSoon: { count: dueSoon.length, cents: dueSoon.reduce((t, p) => t + p.balanceCents, 0) },
    alerts: list.filter((p) => p.status === 'vencido' || p.status === 'por_vencer').map((p) => ({ level: p.status as 'vencido' | 'por_vencer', docId: p.doc.id, message: payableAlertText(p) })),
  };
}

export interface SupplierPaymentInput {
  amountCents: number;
  method: string;
  reference?: string;
  note?: string;
}

/**
 * Por qué no se puede registrar el pago, o null. `cashAvailableCents`: lo que debería haber en la caja del turno
 * abierto (null = no hay turno abierto); solo se mira si el pago es en efectivo.
 */
export function supplierPaymentProblem(doc: PurchaseDoc, input: SupplierPaymentInput, balanceCents: Cents, cashAvailableCents: Cents | null): string | null {
  if (!isPayable(doc)) {
    if (doc.status === 'borrador') return 'Primero aplica el comprobante: un borrador todavía no es deuda';
    if (doc.status === 'anulado') return 'El comprobante está anulado: no hay nada que pagar';
    if (doc.condition !== 'credito') return 'El comprobante es al contado: se pagó al recibirlo';
    return 'Este comprobante no tiene montos que pagar';
  }
  if (!SUPPLIER_PAY_METHODS.some((m) => m.id === input.method)) return 'Elige el medio de pago';
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return 'Monto inválido';
  if (balanceCents <= 0) return 'Este comprobante ya está pagado';
  if (input.amountCents > balanceCents) return `El saldo es ${formatPEN(balanceCents)}: no se puede pagar más`;
  if ((input.reference ?? '').trim().length > SUPPLIER_PAY_REFERENCE_MAX) return `La referencia es muy larga (máx. ${SUPPLIER_PAY_REFERENCE_MAX} caracteres)`;
  if ((input.note ?? '').trim().length > SUPPLIER_PAY_NOTE_MAX) return `La nota es muy larga (máx. ${SUPPLIER_PAY_NOTE_MAX} caracteres)`;
  if (input.method === 'efectivo') {
    if (cashAvailableCents == null) return 'En efectivo el dinero sale de la caja: abre un turno o elige otro medio';
    if (input.amountCents > cashAvailableCents) return `En la caja debería haber ${formatPEN(Math.max(0, cashAvailableCents))}: no alcanza para ese pago`;
  }
  return null;
}

/** Motivo de la salida de caja (máx. 120 caracteres, como cualquier salida): «Pago a proveedor: Factura F001-7 · Distribuidora SAC». */
export function supplierCashMoveReason(doc: Pick<PurchaseDoc, 'type' | 'number' | 'supplierName'>): string {
  const text = `Pago a proveedor: ${purchaseDocReference(doc)}${doc.supplierName ? ` · ${doc.supplierName}` : ''}`;
  return text.length > 120 ? text.slice(0, 119) + '…' : text;
}

export const supplierPayMethodLabel = (m: SupplierPayMethod) => SUPPLIER_PAY_METHODS.find((x) => x.id === m)?.label ?? m;

/** Texto de la bitácora: «Pagó S/ 50.00 (Efectivo) de Factura F001-7 de Distribuidora SAC; queda S/ 68.00». */
export function supplierPaymentText(doc: Pick<PurchaseDoc, 'type' | 'number' | 'supplierName'>, p: Pick<SupplierPayment, 'amountCents' | 'method' | 'reference'>, leftCents: Cents): string {
  const ref = p.reference ? ` ${p.reference}` : '';
  const who = doc.supplierName ? ` de ${doc.supplierName}` : '';
  return `Pagó ${formatPEN(p.amountCents)} (${supplierPayMethodLabel(p.method)}${ref}) de ${purchaseDocReference(doc)}${who}; ${leftCents > 0 ? `queda ${formatPEN(leftCents)}` : 'quedó pagado'}`;
}

/** Pagos guardados con datos raros (respaldo viejo o editado a mano): solo los que tienen forma de pago. */
export function normalizeSupplierPayments(raw: unknown): SupplierPayment[] {
  if (!Array.isArray(raw)) return [];
  const out: SupplierPayment[] = [];
  for (const x of raw as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object') continue;
    if (typeof x.id !== 'string' || typeof x.docId !== 'string' || typeof x.at !== 'string') continue;
    if (typeof x.amountCents !== 'number' || !Number.isInteger(x.amountCents) || x.amountCents <= 0) continue;
    if (!SUPPLIER_PAY_METHODS.some((m) => m.id === x.method)) continue;
    out.push({
      id: x.id,
      docId: x.docId,
      at: x.at,
      amountCents: x.amountCents,
      method: x.method as SupplierPayMethod,
      user: typeof x.user === 'string' ? x.user : '',
      ...(typeof x.reference === 'string' && x.reference ? { reference: x.reference } : {}),
      ...(typeof x.note === 'string' && x.note ? { note: x.note } : {}),
      ...(typeof x.cashMoveId === 'string' && x.cashMoveId ? { cashMoveId: x.cashMoveId } : {}),
    });
  }
  return out;
}
