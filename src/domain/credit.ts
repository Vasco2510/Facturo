import { amount, BOM, csvRow } from './csv';
import { formatPEN } from './money';
import type { Cents, Customer, DocType, Payment, PaymentMethod, Sale } from './types';

/** Fiado (bloque 58): ventas al crédito a clientes con documento, que se pagan después con abonos. */

/** Un abono: el cliente paga parte o todo lo que debe. El efectivo entra al turno abierto. */
export interface CreditPayment {
  id: string;
  docType: Exclude<DocType, 'NONE'>;
  docNumber: string;
  at: string; // ISO
  amountCents: Cents;
  method: Exclude<PaymentMethod, 'fiado'>;
  reference?: string;
  note?: string;
  user: string;
}

export interface CreditAccount {
  docType: Exclude<DocType, 'NONE'>;
  docNumber: string;
  name: string;
  chargedCents: Cents; // fiado de ventas vigentes
  refundedCents: Cents; // devoluciones descontadas del fiado
  paidCents: Cents; // abonos
  balanceCents: Cents; // lo que debe (negativo = saldo a favor)
  limitCents?: Cents; // tope de fiado, si tiene
  lastAt: string; // último movimiento
  /** Fecha de la venta fiada más antigua que sigue sin pagar (los abonos pagan primero lo más antiguo). Bloque 61. */
  oldestUnpaidAt?: string;
}

export interface StatementEntry {
  at: string;
  kind: 'venta' | 'devolucion' | 'abono';
  detail: string;
  chargeCents: Cents; // aumenta la deuda
  creditCents: Cents; // la baja
  balanceCents: Cents; // saldo después de esta línea
}

export const custKey = (c: { docType: DocType; docNumber: string }) => `${c.docType}:${c.docNumber}`;

/** Fiado de una venta (0 si fue anulada). */
export function saleCreditCents(s: Sale): Cents {
  if (s.status !== 'completed') return 0;
  return s.payments.filter((p) => p.method === 'fiado').reduce((a, p) => a + p.amountCents, 0);
}

/** Devoluciones de una venta reembolsadas descontando del fiado. */
export function saleCreditRefundCents(s: Sale): Cents {
  if (s.status !== 'completed') return 0;
  return (s.returns ?? []).filter((r) => r.refundMethod === 'fiado').reduce((a, r) => a + r.refundCents, 0);
}

/** Cuentas de todos los clientes que alguna vez fiaron, de mayor a menor deuda. */
export function creditAccounts(sales: Sale[], payments: CreditPayment[], customers: Customer[]): CreditAccount[] {
  const map = new Map<string, CreditAccount>();
  const touch = (c: { docType: DocType; docNumber: string }, at: string) => {
    const k = custKey(c);
    let a = map.get(k);
    if (!a) {
      const known = customers.find((x) => custKey(x) === k);
      a = {
        docType: c.docType as CreditAccount['docType'], docNumber: c.docNumber, name: known?.name ?? '',
        chargedCents: 0, refundedCents: 0, paidCents: 0, balanceCents: 0, lastAt: at,
        ...(known?.creditLimitCents != null ? { limitCents: known.creditLimitCents } : {}),
      };
      map.set(k, a);
    }
    if (at > a.lastAt) a.lastAt = at;
    return a;
  };
  for (const s of sales) {
    if (!s.customer || !s.payments.some((p) => p.method === 'fiado')) continue;
    const a = touch(s.customer, s.createdAt);
    a.chargedCents += saleCreditCents(s);
    a.refundedCents += saleCreditRefundCents(s);
    if (!a.name && s.customer.name) a.name = s.customer.name;
  }
  for (const p of payments) touch(p, p.at).paidCents += p.amountCents;
  for (const c of customers) if (c.creditLimitCents != null) touch(c, '');
  const out = [...map.values()];
  const oldest = oldestUnpaid(sales, payments);
  for (const a of out) {
    a.balanceCents = a.chargedCents - a.refundedCents - a.paidCents;
    const at = oldest.get(custKey(a));
    if (at && a.balanceCents > 0) a.oldestUnpaidAt = at;
  }
  return out.sort((x, y) => y.balanceCents - x.balanceCents || x.name.localeCompare(y.name, 'es'));
}

/**
 * Antigüedad (bloque 61): por cliente, la venta fiada más antigua que no alcanzan a cubrir los abonos.
 * Cada venta cuenta lo fiado menos lo devuelto a fiado; los abonos se aplican de la más antigua a la más nueva.
 */
export function oldestUnpaid(sales: Sale[], payments: CreditPayment[]): Map<string, string> {
  const charges = new Map<string, { at: string; cents: Cents }[]>();
  for (const s of sales) {
    if (!s.customer) continue;
    const cents = saleCreditCents(s) - saleCreditRefundCents(s);
    if (cents <= 0) continue;
    const k = custKey(s.customer);
    const list = charges.get(k) ?? [];
    list.push({ at: s.createdAt, cents });
    charges.set(k, list);
  }
  const paid = new Map<string, Cents>();
  for (const p of payments) paid.set(custKey(p), (paid.get(custKey(p)) ?? 0) + p.amountCents);
  const out = new Map<string, string>();
  for (const [k, list] of charges) {
    let left = paid.get(k) ?? 0;
    for (const c of list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
      if (left >= c.cents) {
        left -= c.cents;
        continue;
      }
      out.set(k, c.at);
      break;
    }
  }
  return out;
}

/** Días desde la deuda más antigua sin pagar, según el día local de hoy. */
export function debtAgeDays(a: CreditAccount, today: string, dayOf: (iso: string) => string): number | null {
  if (!a.oldestUnpaidAt) return null;
  return Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(dayOf(a.oldestUnpaidAt) + 'T00:00:00Z')) / 86_400_000);
}

export const DEBT_AGE_FILTERS = [15, 30, 60] as const;

export function creditBalance(sales: Sale[], payments: CreditPayment[], c: { docType: DocType; docNumber: string }): Cents {
  const k = custKey(c);
  let b = 0;
  for (const s of sales) if (s.customer && custKey(s.customer) === k) b += saleCreditCents(s) - saleCreditRefundCents(s);
  for (const p of payments) if (custKey(p) === k) b -= p.amountCents;
  return b;
}

/** Estado de cuenta de un cliente, del más antiguo al más reciente, con el saldo después de cada línea. */
export function creditStatement(sales: Sale[], payments: CreditPayment[], c: { docType: DocType; docNumber: string }): StatementEntry[] {
  const k = custKey(c);
  const rows: Omit<StatementEntry, 'balanceCents'>[] = [];
  for (const s of sales) {
    if (!s.customer || custKey(s.customer) !== k) continue;
    const charged = saleCreditCents(s);
    if (charged > 0) rows.push({ at: s.createdAt, kind: 'venta', detail: `Venta #${s.number}`, chargeCents: charged, creditCents: 0 });
    if (s.status !== 'completed') continue;
    for (const r of s.returns ?? []) {
      if (r.refundMethod === 'fiado') rows.push({ at: r.at, kind: 'devolucion', detail: `Devolución de la venta #${s.number}`, chargeCents: 0, creditCents: r.refundCents });
    }
  }
  for (const p of payments) {
    if (custKey(p) !== k) continue;
    rows.push({ at: p.at, kind: 'abono', detail: `Abono (${p.method}${p.reference ? ` ${p.reference}` : ''})${p.note ? ` · ${p.note}` : ''}`, chargeCents: 0, creditCents: p.amountCents });
  }
  // Empate de marca de tiempo (mismo milisegundo): primero el cargo, luego el abono y al final la devolución, siempre igual.
  const rank = { venta: 0, abono: 1, devolucion: 2 } as const;
  rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : rank[a.kind] - rank[b.kind]));
  let bal = 0;
  return rows.map((r) => ({ ...r, balanceCents: (bal += r.chargeCents - r.creditCents) }));
}

/**
 * Reglas del fiado al cobrar: cliente con documento y nombre, una sola línea de fiado y, si el cliente
 * tiene tope, que lo que ya debe más este fiado no lo pase. Devuelve el mensaje para la caja, o null.
 */
export function creditSaleProblem(payments: Payment[], customer: Customer | null, balanceCents: Cents, limitCents: Cents | undefined): string | null {
  const lines = payments.filter((p) => p.method === 'fiado');
  if (!lines.length) return null;
  if (lines.length > 1) return 'Usa una sola línea de fiado';
  if (!customer || customer.docType === 'NONE' || !customer.docNumber.trim()) return 'Para fiar, ingresa el documento del cliente';
  if (!customer.name?.trim()) return 'Para fiar, escribe el nombre del cliente';
  const after = balanceCents + lines[0].amountCents;
  if (limitCents != null && after > limitCents) {
    return `Pasa el tope de fiado de ${formatPEN(limitCents)}: ya debe ${formatPEN(Math.max(balanceCents, 0))}`;
  }
  return null;
}

/** Valida un abono contra lo que el cliente debe. */
export function creditPaymentProblem(amountCents: Cents, method: PaymentMethod, balanceCents: Cents): string | null {
  if (method === 'fiado') return 'Un abono no se paga con fiado';
  if (!Number.isInteger(amountCents) || amountCents <= 0) return 'Monto del abono inválido';
  if (balanceCents <= 0) return 'Este cliente no debe nada';
  if (amountCents > balanceCents) return `El abono pasa lo que debe (${formatPEN(balanceCents)})`;
  return null;
}

export const CREDIT_HEADER = ['documento', 'numero', 'cliente', 'fiado', 'devuelto', 'abonado', 'saldo', 'tope', 'ultimo_movimiento', 'dias_deuda_mas_antigua'];

export function creditToCsv(accounts: CreditAccount[], today?: string, dayOf: (iso: string) => string = (iso) => iso.slice(0, 10)): string {
  const rows = [csvRow(CREDIT_HEADER)];
  for (const a of accounts) {
    rows.push(csvRow([a.docType, a.docNumber, a.name, amount(a.chargedCents), amount(a.refundedCents), amount(a.paidCents), amount(a.balanceCents), a.limitCents == null ? '' : amount(a.limitCents), a.lastAt ? a.lastAt.slice(0, 10) : '', today ? String(debtAgeDays(a, today, dayOf) ?? '') : '']));
  }
  return BOM + rows.join('\r\n') + '\r\n';
}
