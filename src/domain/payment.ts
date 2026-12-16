import type { Cents, Payment, PaymentMethod } from './types';

export const PAYMENT_METHODS: { id: PaymentMethod; label: string; needsReference: boolean }[] = [
  { id: 'efectivo', label: 'Efectivo', needsReference: false },
  { id: 'tarjeta', label: 'Tarjeta', needsReference: false },
  { id: 'yape', label: 'Yape', needsReference: true },
  { id: 'plin', label: 'Plin', needsReference: true },
  { id: 'transferencia', label: 'Transferencia', needsReference: true },
  { id: 'fiado', label: 'Fiado', needsReference: false },
];

export function paymentLabel(method: PaymentMethod): string {
  return PAYMENT_METHODS.find((m) => m.id === method)?.label ?? method;
}

/** Arma un pago único que cubre el total. Lanza Error con mensaje para la caja si no es válido. */
export function buildSinglePayment(
  method: PaymentMethod,
  totalCents: Cents,
  opts: { receivedCents?: Cents | null; reference?: string } = {},
): Payment {
  if (method === 'efectivo') {
    const received = opts.receivedCents ?? totalCents;
    if (received < totalCents) throw new Error('El monto recibido es menor al total');
    return { method, amountCents: totalCents, receivedCents: received, changeCents: received - totalCents };
  }
  const ref = opts.reference?.trim();
  return ref ? { method, amountCents: totalCents, reference: ref } : { method, amountCents: totalCents };
}

/** Sugerencias de billetes para cobrar rápido en efectivo (S/ 10, 20, 50, 100, 200). */
export function quickCashOptions(totalCents: Cents): Cents[] {
  const bills = [1000, 2000, 5000, 10000, 20000];
  const opts = new Set<Cents>([totalCents]);
  for (const b of bills) {
    const v = Math.ceil(totalCents / b) * b;
    if (v > totalCents) opts.add(v);
  }
  return [...opts].sort((a, b) => a - b).slice(0, 5);
}

export function paymentsCover(payments: Payment[], totalCents: Cents): boolean {
  return payments.reduce((acc, p) => acc + p.amountCents, 0) === totalCents;
}

/** Una línea de pago tal como la llena el cajero. `amountCents` null = "lo que falta". */
export interface PaymentDraft {
  method: PaymentMethod;
  amountCents: Cents | null;
  receivedCents?: Cents | null; // solo efectivo; vacío = exacto
  reference?: string;
}

/**
 * Convierte las líneas del diálogo en pagos que suman exactamente el total.
 * Reglas: a lo más una línea sin monto (toma el resto), una sola línea de efectivo,
 * y el vuelto solo sale del efectivo. Lanza Error con un mensaje para la caja.
 */
export function buildPayments(drafts: PaymentDraft[], totalCents: Cents): Payment[] {
  if (!drafts.length) throw new Error('Agrega un medio de pago');
  if (drafts.filter((d) => d.method === 'efectivo').length > 1) throw new Error('Usa una sola línea de efectivo');
  const open = drafts.filter((d) => d.amountCents == null);
  if (open.length > 1) throw new Error('Indica el monto de cada medio, salvo uno que toma el resto');
  for (const d of drafts) {
    if (d.amountCents != null && (!Number.isInteger(d.amountCents) || d.amountCents <= 0)) {
      throw new Error(`Monto inválido en ${paymentLabel(d.method)}`);
    }
  }
  const fixed = drafts.reduce((acc, d) => acc + (d.amountCents ?? 0), 0);
  const rest = totalCents - fixed;
  if (open.length === 1 && rest <= 0) throw new Error(rest === 0 ? 'Sobra una línea de pago: ya se cubrió el total' : `Los montos superan el total por ${formatCents(-rest)}`);
  if (open.length === 0 && rest > 0) throw new Error(`Falta cobrar ${formatCents(rest)}`);
  if (open.length === 0 && rest < 0) throw new Error(`Los montos superan el total por ${formatCents(-rest)}`);
  return drafts.map((d) => {
    const amount = d.amountCents ?? rest;
    if (d.method === 'efectivo') {
      const received = d.receivedCents ?? amount;
      if (received < amount) throw new Error('El efectivo recibido es menor a su monto');
      return { method: d.method, amountCents: amount, receivedCents: received, changeCents: received - amount };
    }
    const ref = d.reference?.trim();
    return ref ? { method: d.method, amountCents: amount, reference: ref } : { method: d.method, amountCents: amount };
  });
}

function formatCents(c: Cents): string {
  return `S/ ${(c / 100).toFixed(2)}`;
}
