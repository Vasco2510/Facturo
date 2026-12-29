import { labelOrId } from './productProfile';
import { localDayKey } from './closing';
import { paymentLabel } from './payment';
import { linePaidCents } from './returns';
import type { Cents, Product, Sale, StockMovement } from './types';

/** BOM para que Excel abra el archivo como UTF-8 (tildes y ñ bien). */
export const BOM = '﻿';
const SEP = ';';

/**
 * Una celda de CSV. Pone comillas si hace falta y antepone ' a lo que empiece con = + - @
 * para que Excel no lo ejecute como fórmula (un nombre de cliente podría traer eso).
 */
export function csvCell(v: string | number | null | undefined): string {
  if (v == null) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(SEP);
}

/** Montos con punto decimal y dos decimales, sin "S/", para que se puedan sumar. */
export const amount = (c: Cents) => (c / 100).toFixed(2);

function dateParts(iso: string): [string, string] {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return [localDayKey(iso), `${p(d.getHours())}:${p(d.getMinutes())}`];
}

const inRange = (iso: string, from: string, to: string, dayOf: (iso: string) => string) => {
  const d = dayOf(iso);
  return d >= from && d <= to;
};

export const SALES_HEADER = ['fecha', 'hora', 'venta', 'estado', 'cajero', 'doc_tipo', 'doc_numero', 'cliente', 'codigo', 'producto', 'cantidad', 'precio_unit', 'total_linea', 'descuento', 'total_venta', 'medios_pago', 'devuelto'];

/** Ventas del rango [from, to] (días "AAAA-MM-DD", inclusive), una fila por línea vendida. */
export function salesToCsv(sales: Sale[], from: string, to: string, dayOf = localDayKey, parts = dateParts): string {
  return salesListToCsv(sales.filter((s) => inRange(s.createdAt, from, to, dayOf)), parts);
}

/** Exactamente las ventas dadas (por ejemplo, lo que encontró la búsqueda, bloque 103), mismo formato, por número. */
export function salesListToCsv(sales: Sale[], parts = dateParts): string {
  const rows = [csvRow(SALES_HEADER)];
  const chosen = [...sales].sort((a, b) => a.number - b.number);
  for (const s of chosen) {
    const [fecha, hora] = parts(s.createdAt);
    const pays = s.payments.map((p) => `${paymentLabel(p.method)} ${amount(p.amountCents)}`).join(' + ');
    const returned = new Map<string, number>();
    for (const r of s.returns ?? []) for (const l of r.lines) returned.set(l.productId, (returned.get(l.productId) ?? 0) + l.quantity);
    const paid = linePaidCents(s);
    for (const [i, l] of s.lines.entries()) {
      rows.push(
        csvRow([
          fecha, hora, s.number, s.status === 'voided' ? 'anulada' : 'vigente', s.cashier,
          s.customer?.docType ?? '', s.customer?.docNumber ?? '', s.customer?.name ?? '',
          l.barcode, l.name, l.quantity, amount(l.unitPriceCents), amount(l.lineTotalCents), amount(l.lineTotalCents - paid[i]), amount(s.totalCents), pays,
          returned.get(l.productId) ?? 0,
        ]),
      );
    }
  }
  return BOM + rows.join('\r\n') + '\r\n';
}

export const KARDEX_HEADER = ['fecha', 'hora', 'codigo', 'producto', 'tipo', 'cantidad', 'saldo', 'usuario', 'venta', 'nota'];
const TYPE: Record<StockMovement['type'], string> = { sale: 'venta', purchase: 'ingreso', adjustment: 'ajuste', return: 'devolucion', void: 'anulacion' };

/** Movimientos de stock del rango, del más antiguo al más nuevo. */
export function movementsToCsv(movements: StockMovement[], products: Product[], sales: Sale[], from: string, to: string, dayOf = localDayKey, parts = dateParts): string {
  const prod = new Map(products.map((p) => [p.id, p]));
  const saleNo = new Map(sales.map((s) => [s.id, s.number]));
  const rows = [csvRow(KARDEX_HEADER)];
  const chosen = movements.filter((m) => inRange(m.createdAt, from, to, dayOf)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const m of chosen) {
    const [fecha, hora] = parts(m.createdAt);
    const p = prod.get(m.productId);
    rows.push(csvRow([fecha, hora, p?.barcode ?? '', labelOrId(p, m.productId), TYPE[m.type], m.quantity, m.stockAfter, m.user, m.saleId ? saleNo.get(m.saleId) ?? '' : '', m.note ?? '']));
  }
  return BOM + rows.join('\r\n') + '\r\n';
}
