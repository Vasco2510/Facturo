import { formatPEN } from './money';
import { paymentLabel } from './payment';
import { discountLabel, isAutoDiscount } from './discount';
import { refundedCents, saleDiscountCents } from './returns';
import type { Settings } from './settings';
import type { CreditPayment } from './credit';
import type { Sale } from './types';

/** Aviso fijo: hasta tener facturación electrónica (bloque 30), el ticket no es un comprobante SUNAT. */
export const TICKET_DISCLAIMER = 'Ticket interno. No es comprobante de pago.';

export interface TicketModel {
  header: string[]; // nombre, RUC, dirección, teléfono (los que existan) y el encabezado propio
  logo: string | null;
  title: string; // "Ticket N° 000007"
  meta: string[]; // fecha, cajero, cliente
  lines: { qty: string; name: string; unit: string; total: string; discount?: string }[];
  totals: { label: string; value: string; strong?: boolean }[];
  payments: string[];
  notes: string[]; // anulada, devoluciones
  footer: string[];
}

/** Nombre del negocio (el legal, no el corto de la cabecera), RUC, dirección y teléfono: los que existan. */
function businessHeader(settings: Settings): string[] {
  return [settings.businessName, settings.ruc && `RUC ${settings.ruc}`, settings.address, settings.phone && `Tel. ${settings.phone}`].filter(Boolean) as string[];
}

const qtyText = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, ''));

export function ticketModel(sale: Sale, settings: Settings, formatDate = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })): TicketModel {
  const header = [...businessHeader(settings), settings.texts.ticketHeader.trim()].filter(Boolean);
  const c = sale.customer;
  const meta = [`Fecha: ${formatDate(sale.createdAt)}`, `Cajero: ${sale.cashier}`, c ? `Cliente: ${c.docType} ${c.docNumber}${c.name ? ' · ' + c.name : ''}` : 'Cliente: sin documento'];
  const payments = sale.payments.flatMap((p) => {
    const out = [`${paymentLabel(p.method)}: ${formatPEN(p.amountCents)}${p.reference ? ` (op. ${p.reference})` : ''}`];
    if (p.receivedCents != null && p.receivedCents !== p.amountCents) out.push(`  Recibido ${formatPEN(p.receivedCents)} · Vuelto ${formatPEN(p.changeCents ?? 0)}`);
    return out;
  });
  const notes: string[] = [];
  if (sale.status === 'voided') notes.push(`*** VENTA ANULADA${sale.voided ? ': ' + sale.voided.reason : ''} ***`);
  const refunded = refundedCents(sale);
  if (refunded > 0) notes.push(`Devuelto: ${formatPEN(refunded)}`);
  const discount = saleDiscountCents(sale);
  return {
    header,
    logo: settings.logo,
    title: `Ticket N° ${String(sale.number).padStart(6, '0')}`,
    meta,
    lines: sale.lines.map((l) => ({
      qty: qtyText(l.quantity),
      name: l.name,
      unit: formatPEN(l.unitPriceCents),
      total: formatPEN(l.lineTotalCents - (l.discount?.cents ?? 0)),
      ...(l.discount
        ? { discount: isAutoDiscount(l.discount) ? `${l.discount.reason} (−${formatPEN(l.discount.cents)})` : `Desc. ${discountLabel(l.discount)} (−${formatPEN(l.discount.cents)}): ${l.discount.reason}` }
        : {}),
    })),
    totals: [
      ...(discount > 0
        ? [
            { label: 'Subtotal', value: formatPEN(sale.totalCents + discount) },
            ...(sale.discount ? [{ label: `Desc. venta ${discountLabel(sale.discount)}`, value: `−${formatPEN(sale.discount.cents)}` }] : []),
            { label: 'Ahorro total', value: formatPEN(discount) },
          ]
        : []),
      { label: 'Op. gravada', value: formatPEN(sale.subtotalCents) },
      { label: 'IGV 18%', value: formatPEN(sale.taxCents) },
      { label: 'TOTAL', value: formatPEN(sale.totalCents), strong: true },
    ],
    payments,
    notes,
    // Agradecimiento, redes o WhatsApp y pie propio (bloque 144); los vacíos no salen. El aviso fijo va siempre al final.
    footer: [settings.ticketFooter.trim(), settings.texts.ticketSocial.trim(), settings.texts.ticketNote.trim(), TICKET_DISCLAIMER].filter(Boolean),
  };
}

/** Comprobante de un abono de fiado (bloque 60): cuánto pagó, con qué y cuánto queda. */
export function creditReceiptModel(
  p: CreditPayment,
  customer: { name?: string },
  balanceAfterCents: number,
  settings: Settings,
  formatDate = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }),
): TicketModel {
  const header = businessHeader(settings);
  return {
    header,
    logo: settings.logo,
    title: 'Comprobante de abono',
    meta: [`Fecha: ${formatDate(p.at)}`, `Atendió: ${p.user}`, `Cliente: ${p.docType} ${p.docNumber}${customer.name ? ' · ' + customer.name : ''}`],
    lines: [],
    totals: [
      { label: 'Abono', value: formatPEN(p.amountCents), strong: true },
      { label: 'Saldo pendiente', value: formatPEN(Math.max(balanceAfterCents, 0)) },
      ...(balanceAfterCents < 0 ? [{ label: 'Saldo a favor', value: formatPEN(-balanceAfterCents) }] : []),
    ],
    payments: [`${paymentLabel(p.method)}: ${formatPEN(p.amountCents)}${p.reference ? ` (op. ${p.reference})` : ''}`, ...(p.note ? [p.note] : [])],
    notes: balanceAfterCents <= 0 ? ['Cuenta al día. ¡Gracias!'] : [],
    footer: ['Comprobante interno de pago a cuenta.', TICKET_DISCLAIMER],
  };
}
