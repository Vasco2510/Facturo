/**
 * Registros financieros (bloque 130, Etapa E): lo que entra y sale de la caja y del banco, por categoría, para el flujo de
 * caja, el IGV y la renta de los bloques siguientes.
 *
 * - Los registros a mano se guardan; corregir guarda el antes (`history`) y anular deja el registro marcado: nunca se borra.
 * - Las ventas, los abonos de fiado, las compras al contado y los pagos a proveedores ya están en la app: entran solos
 *   (`autoFinanceEntries`), se calculan cada vez y no se guardan. Cada uno tiene un id fijo (`auto:…`), así que nunca se
 *   cuentan dos veces; si alguien corrige uno a mano, el registro guardado lo reemplaza (`source`).
 */
import { localDayKey } from './closing';
import type { CreditPayment } from './credit';
import { isValidDay } from './expiry';
import { formatPEN } from './money';
import type { SupplierPayment } from './payables';
import type { PurchaseDoc } from './purchaseDocs';
import type { Cents, PaymentMethod, Sale } from './types';

export type FinanceKind = 'ingreso' | 'egreso';
export type FinanceAccount = 'caja' | 'banco';

export const FINANCE_CATEGORIES = [
  { id: 'ventas', label: 'Ventas', kind: 'ingreso' },
  { id: 'otros_ingresos', label: 'Otros ingresos', kind: 'ingreso' },
  { id: 'prestamos', label: 'Préstamos', kind: 'ambos' },
  { id: 'compras', label: 'Compras de mercadería', kind: 'egreso' },
  { id: 'sueldos', label: 'Sueldos y pagos a empleados', kind: 'egreso' },
  { id: 'alquiler', label: 'Alquiler del local', kind: 'egreso' },
  { id: 'servicios', label: 'Servicios (luz, agua, internet)', kind: 'egreso' },
  { id: 'igv', label: 'IGV', kind: 'egreso' },
  { id: 'renta', label: 'Impuesto a la renta', kind: 'egreso' },
  { id: 'otros_tributos', label: 'Otros tributos', kind: 'egreso' },
  { id: 'extraordinarios', label: 'Pagos extraordinarios', kind: 'egreso' },
  { id: 'retiro_dueno', label: 'Retiro del dueño', kind: 'egreso' },
] as const satisfies readonly { id: string; label: string; kind: FinanceKind | 'ambos' }[];

export type FinanceCategory = (typeof FINANCE_CATEGORIES)[number]['id'];

export const FINANCE_ACCOUNT_LABEL: Record<FinanceAccount, string> = { caja: 'Caja', banco: 'Banco' };
export const FINANCE_NOTE_MAX = 200;
export const FINANCE_RECEIPT_MAX = 40;
/** Tope de un registro: S/ 10 millones (un error de tipeo no se cuela en el flujo de caja). */
export const FINANCE_MAX_CENTS = 1_000_000_000;

const categoryOf = (id: string) => FINANCE_CATEGORIES.find((c) => c.id === id);
export const financeCategoryLabel = (id: string): string => categoryOf(id)?.label ?? id;
export const isFinanceCategory = (id: unknown): id is FinanceCategory => typeof id === 'string' && !!categoryOf(id);

/** Lo que se escribe en el formulario (o lo que se corrige). */
export interface FinanceInput {
  day: string; // AAAA-MM-DD de Lima
  kind: FinanceKind;
  category: FinanceCategory;
  amountCents: Cents;
  account: FinanceAccount;
  note?: string;
  /** Comprobante opcional: «Recibo luz 12345», «F001-77». */
  receipt?: string;
  /** Id del registro automático que este reemplaza (al corregir uno que entró solo). */
  source?: string;
}

export interface FinanceChange {
  at: string;
  user: string;
  before: FinanceInput;
}

export interface FinanceEntry extends FinanceInput {
  id: string;
  createdAt: string;
  user: string;
  status: 'activo' | 'anulado';
  /** Cada corrección guarda cómo estaba antes, la más vieja primero. */
  history?: FinanceChange[];
  voided?: { at: string; user: string; reason: string };
}

/** Un registro que entró solo (venta, abono, compra, pago a proveedor): se calcula, no se guarda. */
export interface AutoFinanceEntry extends FinanceInput {
  id: string;
  auto: true;
  /** Texto de dónde sale: «Ventas del día en efectivo», «Factura F001-7». */
  origin: string;
}

export type LedgerEntry = (FinanceEntry & { auto?: false }) | AutoFinanceEntry;

/** Por qué no se puede guardar, o null. */
export function financeProblem(input: FinanceInput): string | null {
  if (!isValidDay(input.day)) return 'Elige una fecha válida';
  if (input.kind !== 'ingreso' && input.kind !== 'egreso') return 'Indica si es ingreso o egreso';
  const cat = categoryOf(input.category);
  if (!cat) return 'Elige una categoría';
  if (cat.kind !== 'ambos' && cat.kind !== input.kind) return `«${cat.label}» es ${cat.kind === 'ingreso' ? 'un ingreso' : 'un egreso'}`;
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return 'El monto debe ser mayor que cero';
  if (input.amountCents > FINANCE_MAX_CENTS) return 'El monto es demasiado grande';
  if (input.account !== 'caja' && input.account !== 'banco') return 'Elige caja o banco';
  if ((input.note ?? '').trim().length > FINANCE_NOTE_MAX) return `La nota puede tener hasta ${FINANCE_NOTE_MAX} caracteres`;
  if ((input.receipt ?? '').trim().length > FINANCE_RECEIPT_MAX) return `El comprobante puede tener hasta ${FINANCE_RECEIPT_MAX} caracteres`;
  if (input.source !== undefined && !input.source.startsWith('auto:')) return 'Origen inválido';
  return null;
}

/** Solo los campos del formulario, con los textos limpios y sin vacíos. */
export function cleanFinanceInput(input: FinanceInput): FinanceInput {
  const note = input.note?.trim().replace(/\s+/g, ' ') ?? '';
  const receipt = input.receipt?.trim().replace(/\s+/g, ' ') ?? '';
  return {
    day: input.day, kind: input.kind, category: input.category, amountCents: input.amountCents, account: input.account,
    ...(note ? { note } : {}), ...(receipt ? { receipt } : {}), ...(input.source ? { source: input.source } : {}),
  };
}

function assertOk(input: FinanceInput): FinanceInput {
  const clean = cleanFinanceInput(input);
  const problem = financeProblem(clean);
  if (problem) throw new Error(problem);
  return clean;
}

export function newFinanceEntry(input: FinanceInput, meta: { id: string; at: string; user: string }): FinanceEntry {
  return { ...assertOk(input), id: meta.id, createdAt: meta.at, user: meta.user, status: 'activo' };
}

/** Corrige un registro guardando cómo estaba. Un anulado ya no se corrige. */
export function correctFinanceEntry(entry: FinanceEntry, input: FinanceInput, meta: { at: string; user: string }): FinanceEntry {
  if (entry.status === 'anulado') throw new Error('El registro está anulado: ya no se corrige');
  const next = assertOk({ ...input, ...(entry.source ? { source: entry.source } : {}) });
  const before = cleanFinanceInput(entry);
  if (JSON.stringify(before) === JSON.stringify(next)) throw new Error('No cambiaste nada');
  const { note: _n, receipt: _r, ...base } = entry;
  return { ...base, ...next, history: [...(entry.history ?? []), { at: meta.at, user: meta.user, before }] };
}

export function voidFinanceEntry(entry: FinanceEntry, reason: string, meta: { at: string; user: string }): FinanceEntry {
  if (entry.status === 'anulado') throw new Error('El registro ya estaba anulado');
  const why = reason.trim().replace(/\s+/g, ' ');
  if (why.length < 3) throw new Error('Escribe por qué se anula');
  if (why.length > FINANCE_NOTE_MAX) throw new Error(`El motivo puede tener hasta ${FINANCE_NOTE_MAX} caracteres`);
  return { ...entry, status: 'anulado', voided: { at: meta.at, user: meta.user, reason: why } };
}

/** Datos guardados de antes o de un respaldo: se queda con los registros que tienen forma válida. */
export function normalizeFinanceEntries(raw: unknown): FinanceEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: FinanceEntry[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const e = x as FinanceEntry;
    if (typeof e.id !== 'string' || typeof e.createdAt !== 'string' || typeof e.user !== 'string') continue;
    if (e.status !== 'activo' && e.status !== 'anulado') continue;
    if (financeProblem(cleanFinanceInput(e))) continue;
    out.push(e);
  }
  return out;
}

// ───────────── Lo que entra solo ─────────────

/** Efectivo → caja; tarjeta, Yape, Plin y transferencia → banco; lo fiado no mueve dinero. */
export function accountOfMethod(method: PaymentMethod | string): FinanceAccount | null {
  if (method === 'fiado') return null;
  return method === 'efectivo' ? 'caja' : 'banco';
}

export interface AutoFinanceSource {
  sales: readonly Sale[];
  creditPayments?: readonly CreditPayment[];
  purchaseDocs?: readonly PurchaseDoc[];
  supplierPayments?: readonly SupplierPayment[];
  dayOf?: (iso: string) => string;
}

const DOC_LABEL: Record<PurchaseDoc['type'], string> = { factura: 'Factura', boleta: 'Boleta', nota_venta: 'Nota de venta', guia: 'Guía' };
const docName = (d: PurchaseDoc) => `${DOC_LABEL[d.type]} ${d.number}`.trim();

/**
 * Lo que ya registró la app, como registros por día:
 * - ventas del día por cuenta (lo cobrado menos lo devuelto ese día; las anuladas no cuentan; lo fiado entra cuando se abona);
 * - abonos de fiado del día por cuenta (categoría ventas);
 * - compras al contado aplicadas con montos (el día en que se aplicaron, en caja); las a crédito entran cuando se pagan;
 * - pagos a proveedores (efectivo → caja, lo demás → banco).
 */
export function autoFinanceEntries(src: AutoFinanceSource): AutoFinanceEntry[] {
  const dayOf = src.dayOf ?? localDayKey;
  const sales = new Map<string, number>();
  const add = (map: Map<string, number>, key: string, cents: number) => map.set(key, (map.get(key) ?? 0) + cents);
  for (const s of src.sales) {
    if (s.status === 'voided') continue;
    for (const p of s.payments) {
      const acc = accountOfMethod(p.method);
      if (acc) add(sales, `${dayOf(s.createdAt)}|${acc}`, p.amountCents);
    }
    for (const r of s.returns ?? []) {
      const acc = accountOfMethod(r.refundMethod);
      if (acc) add(sales, `${dayOf(r.at)}|${acc}`, -r.refundCents);
    }
  }
  const abonos = new Map<string, number>();
  for (const c of src.creditPayments ?? []) {
    const acc = accountOfMethod(c.method);
    if (acc) add(abonos, `${dayOf(c.at)}|${acc}`, c.amountCents);
  }
  const out: AutoFinanceEntry[] = [];
  const byDay = (map: Map<string, number>, prefix: string, origin: (acc: FinanceAccount) => string) => {
    for (const [key, cents] of map) {
      const [day, acc] = key.split('|') as [string, FinanceAccount];
      // Un día con más devuelto que vendido queda como egreso de ventas (la plata salió).
      if (cents === 0) continue;
      out.push({ id: `auto:${prefix}:${day}:${acc}`, auto: true, day, kind: cents > 0 ? 'ingreso' : 'egreso', category: 'ventas', amountCents: Math.abs(cents), account: acc, origin: origin(acc) });
    }
  };
  byDay(sales, 'ventas', (acc) => (acc === 'caja' ? 'Ventas del día en efectivo' : 'Ventas del día con tarjeta, Yape, Plin o transferencia'));
  byDay(abonos, 'abonos', (acc) => (acc === 'caja' ? 'Abonos de fiado en efectivo' : 'Abonos de fiado por banco o billetera'));
  for (const d of src.purchaseDocs ?? []) {
    if (d.status !== 'aplicado' || !d.applied || d.condition !== 'contado' || !(d.totalCents > 0)) continue;
    out.push({ id: `auto:compra:${d.id}`, auto: true, day: dayOf(d.applied.at), kind: 'egreso', category: 'compras', amountCents: d.totalCents, account: 'caja', origin: `${docName(d)} al contado` });
  }
  const docs = new Map((src.purchaseDocs ?? []).map((d) => [d.id, d]));
  for (const p of src.supplierPayments ?? []) {
    const d = docs.get(p.docId);
    out.push({
      id: `auto:pago:${p.id}`, auto: true, day: dayOf(p.at), kind: 'egreso', category: 'compras', amountCents: p.amountCents,
      account: accountOfMethod(p.method) ?? 'banco', origin: d ? `Pago de ${docName(d)}` : 'Pago a proveedor',
    });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}

/**
 * Todos los registros juntos, por fecha: los guardados (también los anulados, para verlos) y los automáticos que nadie
 * reemplazó. Un registro guardado con `source` = id automático lo reemplaza, aunque esté anulado (así se «anula» uno que
 * entró solo sin borrarlo).
 */
export function financeLedger(entries: readonly FinanceEntry[], auto: readonly AutoFinanceEntry[]): LedgerEntry[] {
  const replaced = new Set(entries.map((e) => e.source).filter((s): s is string => !!s));
  const all: LedgerEntry[] = [...entries.map((e) => ({ ...e, auto: false as const })), ...auto.filter((a) => !replaced.has(a.id))];
  return all.sort((a, b) => a.day.localeCompare(b.day) || ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '') || a.id.localeCompare(b.id));
}

/** Lo que cuenta en los totales: los automáticos y los guardados activos. */
export const countsInTotals = (e: LedgerEntry): boolean => e.auto === true || e.status === 'activo';

/** Ingresos, egresos y neto de un mes (AAAA-MM), por categoría. */
export function financeTotals(ledger: readonly LedgerEntry[], month: string): {
  inCents: Cents;
  outCents: Cents;
  netCents: Cents;
  byCategory: { category: FinanceCategory; inCents: Cents; outCents: Cents }[];
} {
  const cats = new Map<FinanceCategory, { inCents: number; outCents: number }>();
  let inCents = 0;
  let outCents = 0;
  for (const e of ledger) {
    if (!e.day.startsWith(month) || !countsInTotals(e)) continue;
    const c = cats.get(e.category) ?? { inCents: 0, outCents: 0 };
    if (e.kind === 'ingreso') {
      c.inCents += e.amountCents;
      inCents += e.amountCents;
    } else {
      c.outCents += e.amountCents;
      outCents += e.amountCents;
    }
    cats.set(e.category, c);
  }
  const order = FINANCE_CATEGORIES.map((c) => c.id) as FinanceCategory[];
  return {
    inCents, outCents, netCents: inCents - outCents,
    byCategory: [...cats].map(([category, v]) => ({ category, ...v })).sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category)),
  };
}

/** Texto para la bitácora. */
export function financeEntryText(e: FinanceInput): string {
  return `${e.kind === 'ingreso' ? 'Ingreso' : 'Egreso'} ${financeCategoryLabel(e.category)} ${formatPEN(e.amountCents)} (${FINANCE_ACCOUNT_LABEL[e.account]}, ${e.day})`;
}
