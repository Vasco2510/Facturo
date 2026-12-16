import { localDayKey } from './closing';
import { BOM, amount, csvRow } from './csv';
import type { Cents, Sale } from './types';

/**
 * Devoluciones y anulaciones por motivo (bloque 93), en días locales [from, to]: una devolución cuenta el día en que
 * se hizo y una anulación, el día en que se anuló. Los motivos se agrupan sin importar mayúsculas, tildes ni espacios
 * de más ("No le gustó" = "no le gusto "); se muestra el texto de la vez más reciente.
 */
export type ReasonKind = 'devolucion' | 'anulacion';

export interface ReasonRow {
  kind: ReasonKind;
  reason: string;
  count: number;
  amountCents: Cents; // reembolsado (devolución) o total de la venta (anulación)
}

export interface ReturnedProduct {
  productId: string;
  name: string;
  quantity: number;
  times: number; // devoluciones que lo incluyen
  amountCents: Cents;
}

export interface ReasonsReport {
  returns: { count: number; amountCents: Cents };
  voids: { count: number; amountCents: Cents };
  reasons: ReasonRow[];
  products: ReturnedProduct[];
}

export const REASON_KIND_LABEL: Record<ReasonKind, string> = { devolucion: 'Devolución', anulacion: 'Anulación' };

export function reasonKey(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function reasonsReport(sales: Sale[], from: string, to: string, dayOf: (iso: string) => string = localDayKey): ReasonsReport {
  const inRange = (iso: string) => {
    const d = dayOf(iso);
    return d >= from && d <= to;
  };
  const groups = new Map<string, ReasonRow & { lastAt: string }>();
  const add = (kind: ReasonKind, reason: string, at: string, cents: Cents) => {
    const text = reason.replace(/\s+/g, ' ').trim() || 'Sin motivo';
    const k = kind + ':' + reasonKey(text);
    const g = groups.get(k);
    if (!g) groups.set(k, { kind, reason: text, count: 1, amountCents: cents, lastAt: at });
    else {
      g.count++;
      g.amountCents += cents;
      if (at > g.lastAt) Object.assign(g, { reason: text, lastAt: at });
    }
  };
  const products = new Map<string, ReturnedProduct & { lastAt: string }>();
  const out: ReasonsReport = { returns: { count: 0, amountCents: 0 }, voids: { count: 0, amountCents: 0 }, reasons: [], products: [] };
  for (const s of sales) {
    for (const r of s.returns ?? []) {
      if (!inRange(r.at)) continue;
      out.returns.count++;
      out.returns.amountCents += r.refundCents;
      add('devolucion', r.reason, r.at, r.refundCents);
      for (const l of r.lines) {
        const p = products.get(l.productId) ?? { productId: l.productId, name: l.name, quantity: 0, times: 0, amountCents: 0, lastAt: r.at };
        p.quantity = Math.round((p.quantity + l.quantity) * 1000) / 1000;
        p.times++;
        p.amountCents += l.amountCents;
        if (r.at >= p.lastAt) Object.assign(p, { name: l.name, lastAt: r.at });
        products.set(l.productId, p);
      }
    }
    if (s.status === 'voided' && s.voided && inRange(s.voided.at)) {
      out.voids.count++;
      out.voids.amountCents += s.totalCents;
      add('anulacion', s.voided.reason, s.voided.at, s.totalCents);
    }
  }
  out.reasons = [...groups.values()]
    .map(({ lastAt: _, ...r }) => r)
    .sort((a, b) => b.count - a.count || b.amountCents - a.amountCents || a.kind.localeCompare(b.kind) || a.reason.localeCompare(b.reason, 'es'));
  out.products = [...products.values()]
    .map(({ lastAt: _, ...p }) => p)
    .sort((a, b) => b.times - a.times || b.amountCents - a.amountCents || a.name.localeCompare(b.name, 'es'));
  return out;
}

export const REASONS_HEADER = ['tipo', 'motivo', 'veces', 'monto'];

export function reasonsToCsv(r: ReasonsReport): string {
  return BOM + [csvRow(REASONS_HEADER), ...r.reasons.map((x) => csvRow([REASON_KIND_LABEL[x.kind], x.reason, x.count, amount(x.amountCents)]))].join('\r\n') + '\r\n';
}
