import { describe, expect, it } from 'vitest';
import { BOM } from './csv';
import type { PurchaseDoc } from './purchaseDocs';
import {
  PURCHASE_CSV_HEADER,
  filterPurchaseDocs,
  purchaseCsvFileName,
  purchaseDocsToCsv,
  purchaseListTotals,
  purchaseRangeProblem,
  splitDocNumber,
} from './purchaseList';

function doc(id: string, extra: Partial<PurchaseDoc> = {}): PurchaseDoc {
  return {
    id, type: 'factura', supplierRuc: '20100000009', supplierName: 'Distribuidora Andina SAC', number: `F001-${id}`, issuedOn: '2026-12-01',
    condition: 'contado', baseCents: 10000, igvCents: 1800, totalCents: 11800, linesIncludeIgv: false, lines: [],
    hasPhoto: false, status: 'aplicado', createdAt: `2026-12-01T15:00:0${id}Z`, createdBy: 'Ana', updatedAt: '2026-12-01T15:00:00Z', ...extra,
  };
}

const DOCS: PurchaseDoc[] = [
  doc('1'),
  doc('2', { issuedOn: '2026-12-10', supplierRuc: '20200000001', supplierName: 'Lácteos Gloria Perú', condition: 'credito', dueOn: '2026-12-25' }),
  doc('3', { type: 'boleta', number: 'B002-77', issuedOn: '2026-11-28', supplierName: 'Bodega Ñoño', supplierRuc: '10456789012', baseCents: 5000, igvCents: 900, totalCents: 5900, linesIncludeIgv: true }),
  doc('4', { status: 'borrador', issuedOn: '', number: '', updatedAt: '2026-12-15T10:00:00Z', baseCents: 2000, igvCents: 360, totalCents: 2360 }),
  doc('5', { status: 'anulado', issuedOn: '2026-12-05', voided: { at: '2026-12-06T03:00:00Z', user: 'Ana', reason: 'Vino; equivocado' } }),
  doc('6', { type: 'guia', number: 'T001-9', issuedOn: '2026-12-11', baseCents: 0, igvCents: 0, totalCents: 0 }),
  doc('7', { type: 'nota_venta', number: '000123', supplierRuc: '', supplierName: '=Mercado Central', issuedOn: '2026-12-12', baseCents: 847, igvCents: 153, totalCents: 1000, linesIncludeIgv: true }),
];
const ids = (list: PurchaseDoc[]) => list.map((d) => d.id);

describe('lista de comprobantes: filtro', () => {
  it('sin filtro trae todos, del más nuevo al más viejo (un borrador sin fecha va por su última edición)', () => {
    expect(ids(filterPurchaseDocs(DOCS))).toEqual(['4', '7', '6', '2', '5', '1', '3']);
  });

  it('busca por proveedor sin importar tildes ni mayúsculas (la ñ cuenta), y por RUC', () => {
    expect(ids(filterPurchaseDocs(DOCS, { text: 'lacteos peru' }))).toEqual(['2']);
    expect(ids(filterPurchaseDocs(DOCS, { text: 'ÑOÑO' }))).toEqual(['3']);
    expect(ids(filterPurchaseDocs(DOCS, { text: '20200000001' }))).toEqual(['2']);
    expect(ids(filterPurchaseDocs(DOCS, { text: 'mercado' }))).toEqual(['7']);
    expect(filterPurchaseDocs(DOCS, { text: 'no existe' })).toEqual([]);
  });

  it('busca por serie-número, también escrito con ceros, y por parte del número', () => {
    expect(ids(filterPurchaseDocs(DOCS, { text: 'b002-00000077' }))).toEqual(['3']);
    expect(ids(filterPurchaseDocs(DOCS, { text: 'F001-2' }))).toEqual(['2']);
    expect(ids(filterPurchaseDocs(DOCS, { text: 'b002' }))).toEqual(['3']);
    expect(ids(filterPurchaseDocs(DOCS, { text: '000123' }))).toEqual(['7']);
  });

  it('filtra por fecha de emisión inclusive; sin fecha no entra a un rango', () => {
    expect(ids(filterPurchaseDocs(DOCS, { from: '2026-12-01', to: '2026-12-10' }))).toEqual(['2', '5', '1']);
    expect(ids(filterPurchaseDocs(DOCS, { from: '2026-12-11' }))).toEqual(['7', '6']);
    expect(ids(filterPurchaseDocs(DOCS, { to: '2026-11-30' }))).toEqual(['3']);
    expect(purchaseRangeProblem('2026-12-10', '2026-12-01')).toMatch(/posterior/);
    expect(purchaseRangeProblem('2026-12-01', '2026-12-10')).toBeNull();
    expect(purchaseRangeProblem('', '2026-12-10')).toBeNull();
  });

  it('filtra por estado y por tipo, y combina todo', () => {
    expect(ids(filterPurchaseDocs(DOCS, { status: 'borrador' }))).toEqual(['4']);
    expect(ids(filterPurchaseDocs(DOCS, { status: 'anulado' }))).toEqual(['5']);
    expect(ids(filterPurchaseDocs(DOCS, { status: 'todos', type: 'boleta' }))).toEqual(['3']);
    expect(ids(filterPurchaseDocs(DOCS, { status: 'aplicado', type: 'factura', text: 'andina', from: '2026-12-01', to: '2026-12-31' }))).toEqual(['1']);
  });
});

describe('lista de comprobantes: totales del período', () => {
  it('suma lo aplicado con base, IGV y total; borradores y anulados aparte; la guía cuenta sin montos', () => {
    const t = purchaseListTotals(DOCS);
    expect(t.count).toBe(7);
    expect(t.applied).toEqual({ count: 5, baseCents: 10000 + 10000 + 5000 + 847, igvCents: 1800 + 1800 + 900 + 153, totalCents: 11800 + 11800 + 5900 + 1000 });
    expect(t.drafts).toEqual({ count: 1, baseCents: 2000, igvCents: 360, totalCents: 2360 });
    expect(t.voided).toEqual({ count: 1, baseCents: 10000, igvCents: 1800, totalCents: 11800 });
    expect(t.creditCents).toBe(11800);
  });

  it('los totales siguen al filtro', () => {
    const t = purchaseListTotals(filterPurchaseDocs(DOCS, { from: '2026-12-01', to: '2026-12-10' }));
    expect(t.count).toBe(3);
    expect(t.applied.totalCents).toBe(23600);
    expect(t.voided.count).toBe(1);
    expect(purchaseListTotals([]).applied).toEqual({ count: 0, baseCents: 0, igvCents: 0, totalCents: 0 });
  });
});

describe('lista de comprobantes: CSV para el contador', () => {
  const dayOf = (iso: string) => iso.slice(0, 10);

  it('una fila por comprobante con serie y número separados, base, IGV y total', () => {
    const csv = purchaseDocsToCsv(filterPurchaseDocs(DOCS), dayOf);
    expect(csv.startsWith(BOM)).toBe(true);
    const lines = csv.slice(BOM.length).trimEnd().split('\r\n');
    expect(lines).toHaveLength(DOCS.length + 1);
    expect(lines[0]).toBe(PURCHASE_CSV_HEADER.join(';'));
    expect(lines).toContain('2026-12-10;Factura;01;F001;2;20200000001;Lácteos Gloria Perú;crédito;2026-12-25;100.00;18.00;118.00;aplicado;;;;');
    expect(lines).toContain('2026-11-28;Boleta;03;B002;77;10456789012;Bodega Ñoño;contado;;50.00;9.00;59.00;aplicado;;;;');
  });

  it('guía sin montos, nota de venta con número libre, anulado con su motivo y fórmulas escapadas', () => {
    const lines = purchaseDocsToCsv(DOCS, dayOf).split('\r\n');
    expect(lines).toContain('2026-12-11;Guía de remisión;09;T001;9;20100000009;Distribuidora Andina SAC;contado;;;;;aplicado;;;;');
    expect(lines).toContain("2026-12-12;Nota de venta;;;000123;;'=Mercado Central;contado;;8.47;1.53;10.00;aplicado;;;;");
    expect(lines).toContain('2026-12-05;Factura;01;F001;5;20100000009;Distribuidora Andina SAC;contado;;100.00;18.00;118.00;anulado;;2026-12-06;"Vino; equivocado";');
    expect(lines).toContain(';Factura;01;;;20100000009;Distribuidora Andina SAC;contado;;20.00;3.60;23.60;borrador;;;;');
  });

  it('la fecha de aplicado va como día (según dayOf) y la nota al final', () => {
    const d = doc('9', { applied: { at: '2026-12-02T02:00:00Z', user: 'Ana', movementIds: [] }, note: 'Pedido semanal' });
    const row = purchaseDocsToCsv([d], () => '2026-12-01').split('\r\n')[1];
    expect(row.endsWith(';aplicado;2026-12-01;;;Pedido semanal')).toBe(true);
  });

  it('separa serie y número, y nombra el archivo por el período', () => {
    expect(splitDocNumber({ type: 'factura', number: 'F001-123' })).toEqual(['F001', '123']);
    expect(splitDocNumber({ type: 'factura', number: '' })).toEqual(['', '']);
    expect(splitDocNumber({ type: 'nota_venta', number: 'NV01-5' })).toEqual(['', 'NV01-5']);
    expect(purchaseCsvFileName('2026-12-01', '2026-12-31')).toBe('compras_2026-12-01_2026-12-31.csv');
    expect(purchaseCsvFileName('', '')).toBe('compras_todas.csv');
    expect(purchaseCsvFileName('2026-12-01', '')).toBe('compras_2026-12-01_hoy.csv');
  });
});
