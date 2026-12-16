import { describe, expect, it } from 'vitest';
import { formatPEN } from './money';
import { DEFAULT_SETTINGS } from './settings';
import { TICKET_DISCLAIMER, creditReceiptModel, ticketModel } from './ticket';
import type { Sale } from './types';

const sale: Sale = {
  id: 's', number: 7, createdAt: '2026-12-16T15:00:00Z', cashier: 'Ana', customer: { docType: 'DNI', docNumber: '12345678', name: 'Rosa' },
  lines: [{ productId: 'p', barcode: '1', name: 'Leche', unitPriceCents: 450, quantity: 2, lineTotalCents: 900 }],
  subtotalCents: 763, taxCents: 137, totalCents: 900, status: 'completed',
  payments: [{ method: 'efectivo', amountCents: 400, receivedCents: 1000, changeCents: 600 }, { method: 'yape', amountCents: 500, reference: '991' }],
};

describe('ticket', () => {
  const t = ticketModel(sale, { ...DEFAULT_SETTINGS, businessName: 'Bodega Rosa', ruc: '20123456789', phone: '' }, () => '16/12/26 10:00');
  it('cabecera con los datos que existan y número correlativo', () => {
    expect(t.header).toEqual(['Bodega Rosa', 'RUC 20123456789']);
    expect(t.title).toBe('Ticket N° 000007');
    expect(t.meta).toEqual(['Fecha: 16/12/26 10:00', 'Cajero: Ana', 'Cliente: DNI 12345678 · Rosa']);
  });
  it('líneas, IGV, pagos con vuelto y referencia', () => {
    expect(t.lines[0]).toMatchObject({ qty: '2', name: 'Leche' });
    expect(t.totals.map((x) => x.label)).toEqual(['Op. gravada', 'IGV 18%', 'TOTAL']);
    expect(t.payments).toHaveLength(3);
    expect(t.payments[1]).toContain('Vuelto');
    expect(t.payments[2]).toContain('op. 991');
  });
  it('siempre aclara que no es comprobante y marca anuladas', () => {
    expect(t.footer.at(-1)).toBe(TICKET_DISCLAIMER);
    const v = ticketModel({ ...sale, status: 'voided', voided: { reason: 'error', user: 'A', at: '' } }, DEFAULT_SETTINGS, () => '');
    expect(v.notes[0]).toContain('ANULADA');
  });
});

describe('comprobante de abono (bloque 60)', () => {
  const settings = { ...DEFAULT_SETTINGS, businessName: 'Bodega Rosa', ruc: '', phone: '' };
  const p = { id: 'p', docType: 'DNI' as const, docNumber: '12345678', at: '2026-12-16T15:00:00Z', amountCents: 2000, method: 'yape' as const, reference: '771', note: 'pagó su hijo', user: 'Ana' };
  it('dice cuánto pagó, con qué y cuánto queda', () => {
    const t = creditReceiptModel(p, { name: 'Rosa' }, 1550, settings, () => '16/12/26 10:00');
    expect(t.title).toBe('Comprobante de abono');
    expect(t.meta).toEqual(['Fecha: 16/12/26 10:00', 'Atendió: Ana', 'Cliente: DNI 12345678 · Rosa']);
    expect(t.totals.map((x) => [x.label, x.value])).toEqual([['Abono', formatPEN(2000)], ['Saldo pendiente', formatPEN(1550)]]);
    expect(t.payments).toEqual([`Yape: ${formatPEN(2000)} (op. 771)`, 'pagó su hijo']);
    expect(t.lines).toEqual([]);
    expect(t.notes).toEqual([]);
    expect(t.footer).toContain(TICKET_DISCLAIMER);
  });
  it('al quedar al día lo dice', () => {
    const t = creditReceiptModel({ ...p, reference: undefined, note: undefined }, {}, 0, settings, () => 'x');
    expect(t.notes).toEqual(['Cuenta al día. ¡Gracias!']);
    expect(t.meta[2]).toBe('Cliente: DNI 12345678');
  });
});

