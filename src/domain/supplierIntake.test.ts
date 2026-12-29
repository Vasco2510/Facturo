import { describe, expect, it } from 'vitest';
import type { InvoiceRead } from './invoiceCosts';
import { costUpdateOffers, purchaseDocChecks, type PurchaseDoc } from './purchaseDocs';
import { buildPurchaseDraft } from './purchaseDraft';
import { docTypeOf, intakeForm, orderDetail, orderRows, orderSummary, readFromText, runIntake, type IntakePort } from './supplierIntake';
import type { Product } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id,
  barcode: `77500000000${id.padStart(2, '0')}`,
  name,
  priceCents: 300,
  stock: 10,
  unit: 'und',
  active: true,
  minStock: 0,
  ...extra,
});
const catalog = [prod('1', 'Gaseosa Inca Kola 500 ml', { costCents: 190 }), prod('2', 'Galleta soda Field', { costCents: 70 })];

const TEXTO = `
DISTRIBUIDORA LOS ANDES S.A.C.
R.U.C. N° 20601234565
FACTURA ELECTRÓNICA
F001 - 00012345
Fecha de Emisión: 15/11/2026
CANT.  UNIDAD  DESCRIPCIÓN                    V. UNITARIO   IMPORTE
12     NIU     GASEOSA INCA KOLA 500ML         1.6949        20.34
24     NIU     GALLETA SODA FIELD 6PK          0.8475        20.34
OP. GRAVADA                 S/ 40.68
I.G.V. (18%)                S/ 7.32
IMPORTE TOTAL               S/ 48.00
`;

const READ: InvoiceRead = {
  supplierName: 'DISTRIBUIDORA LOS ANDES S.A.C.',
  supplierRuc: '20601234565',
  number: 'F001-12345',
  issuedOn: '2026-11-15',
  pricesIncludeIgv: false,
  subtotalCents: 4068,
  igvCents: 732,
  totalCents: 4800,
  lines: [
    { description: 'GASEOSA INCA KOLA 500ML X12', quantity: 1, unitLabel: 'PQ', amountCents: 1695 },
    { description: 'GASEOSA INCA KOLA 500ML BONIF.', quantity: 2, unitLabel: 'UND', amountCents: 0 },
    { description: 'GALLETA SODA FIELD', quantity: 24, unitLabel: 'NIU', amountCents: 2034 },
    { description: 'CHOCOLATE SUBLIME 30G', quantity: 6, unitLabel: 'NIU', amountCents: 339 },
  ],
  via: 'IA (prueba)',
};

const ok = <T,>(value: T, via = 'IA (prueba)') => async () => ({ ok: true as const, value, via });
const no = (message: string) => async () => ({ ok: false as const, message });

describe('lectura en dos pasos con respaldos (bloque 254)', () => {
  it('transcribe y ordena con IA; avisa cada paso', async () => {
    const steps: string[] = [];
    const r = await runIntake('foto', { transcribe: ok(TEXTO), order: ok(READ) }, (s) => steps.push(s));
    expect(r.read).toBe(READ);
    expect(r.transcript).toBe(TEXTO);
    expect(steps).toEqual(['transcribir', 'ordenar']);
    expect(r.log.every((l) => l.ok)).toBe(true);
  });

  it('si la IA no ordena el texto, lo ordenan las reglas sin IA', async () => {
    const r = await runIntake('foto', { transcribe: ok(TEXTO), order: no('ocupado'), direct: no('ocupado') });
    expect(r.read?.via).toBe('Texto de la foto ordenado sin IA');
    expect(r.read?.lines.length).toBe(2);
    expect(r.log.map((l) => [l.step, l.ok])).toEqual([['directo', false], ['transcribir', true], ['ordenar', false], ['reglas', true]]);
  });

  it('bloque 257: primero lee la foto en un solo paso; sin nada, queda a mano', async () => {
    const steps: string[] = [];
    const direct = await runIntake('foto', { transcribe: ok(TEXTO), order: ok(READ), direct: ok(READ) }, (s) => steps.push(s));
    expect(direct.read).toBe(READ);
    expect(direct.transcript).toBeNull();
    expect(steps).toEqual(['directo']);
    const fallback = await runIntake('foto', { transcribe: no('Tarea desconocida'), direct: no('sin cupo') });
    expect(fallback.log.map((l) => [l.step, l.ok])).toEqual([['directo', false], ['transcribir', false]]);
    const port: IntakePort = {};
    expect(await runIntake('foto', port)).toEqual({ read: null, transcript: null, log: [] });
    expect(readFromText('hola', 'x')).toBeNull();
  });
});

describe('lo leído → plantilla del pedido', () => {
  const r = intakeForm(READ, catalog, [{ id: 's1', name: 'Distribuidora Los Andes S.A.C.' } as never], '2026-12-26');

  it('cabecera: tipo por la serie, proveedor de la lista, importes con IGV', () => {
    expect(r.form).toMatchObject({ type: 'factura', supplierRuc: '20601234565', supplierId: 's1', number: 'F001-12345', issuedOn: '2026-11-15', total: '48.00', linesIncludeIgv: true });
    expect(docTypeOf({ number: 'B002-9' })).toBe('boleta');
    expect(docTypeOf({ number: '0045' })).toBe('nota_venta');
  });

  it('cantidades en unidades de venta, bonificación aparte a S/ 0 y lo que no se unió queda pendiente', () => {
    expect(r.form.lines.map((l) => [l.productId, l.quantity, l.amount])).toEqual([
      ['1', '12', '20.00'],
      ['1', '2', '0.00'],
      ['2', '24', '24.00'],
    ]);
    expect(r.pending).toEqual([{ index: 3, description: 'CHOCOLATE SUBLIME 30G', quantity: 6, amountCents: 400 }]);
    expect(r.matched).toBe(3);
    expect(r.warnings.at(-1)).toContain('1 línea no se unió');
  });

  it('el borrador se guarda y la bonificación baja el costo ofrecido', () => {
    const built = buildPurchaseDraft(r.form);
    expect('input' in built).toBe(true);
    if (!('input' in built)) return;
    const doc = { ...built.input, lines: built.input.lines, type: 'factura', linesIncludeIgv: true } as Pick<PurchaseDoc, 'type' | 'lines' | 'linesIncludeIgv'>;
    const offers = costUpdateOffers(doc, catalog);
    // S/ 20.00 por 12 + 2 de regalo = S/ 1.43 cada una (sin la bonificación serían S/ 1.67).
    expect(offers.find((o) => o.productId === '1')?.newCents).toBe(143);
    expect(offers.find((o) => o.productId === '2')?.newCents).toBe(100);
  });
});

describe('lista y detalle de pedidos', () => {
  const doc = (id: string, over: Partial<PurchaseDoc>): PurchaseDoc => ({
    id,
    type: 'factura',
    supplierRuc: '20601234565',
    supplierName: 'Los Andes',
    number: 'F001-1',
    issuedOn: '2026-12-20',
    condition: 'contado',
    baseCents: 0,
    igvCents: 0,
    totalCents: 4800,
    linesIncludeIgv: true,
    lines: [{ productId: '1', quantity: 12, unitCostCents: 167, amountCents: 2000 }],
    hasPhoto: true,
    status: 'aplicado',
    createdAt: '2026-12-20T10:00:00Z',
    createdBy: 'Dueño',
    updatedAt: '2026-12-20T10:00:00Z',
    ...over,
  });
  const docs = [doc('a', {}), doc('b', { status: 'borrador', issuedOn: '', createdAt: '2026-12-25T09:00:00Z' }), doc('c', { issuedOn: '2026-12-22', status: 'anulado' })];

  it('el más nuevo primero; un borrador sin fecha usa el día en que se creó', () => {
    expect(orderRows(docs).map((r) => [r.id, r.day, r.inStock])).toEqual([
      ['b', '2026-12-25', false],
      ['c', '2026-12-22', false],
      ['a', '2026-12-20', true],
    ]);
    expect(orderSummary(docs)).toMatchObject({ count: 3, drafts: 1, appliedCents: 4800, waiting: '1 pedido por revisar' });
  });

  it('el detalle muestra datos, productos con su stock de ahora y unidades', () => {
    const d = orderDetail(doc('a', { applied: { at: '2026-12-20T10:05:00Z', user: 'Dueño', movementIds: ['m1'] } }), catalog);
    expect(d.title).toBe('Factura F001-1');
    expect(d.lines).toEqual([{ productId: '1', name: 'Gaseosa Inca Kola 500 ml', quantity: 12, unit: 'und', amountCents: 2000, stockNow: 10 }]);
    expect(d.units).toBe(12);
    expect(d.facts.find((f) => f.label === 'Al inventario')?.value).toBe('2026-12-20 10:05 · Dueño');
    expect(purchaseDocChecks).toBeTypeOf('function');
  });
});
