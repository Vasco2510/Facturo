import { describe, expect, it } from 'vitest';
import { boletaFromSale } from './boleta';
import type { Sale } from './types';
import { boletaUbl, ublFileName, ublLines, ublProblems, xmlText } from './ublBoleta';

const sale = (over: Partial<Sale> = {}): Sale => ({
  id: 's1',
  number: 7,
  createdAt: '2026-12-25T14:03:09',
  cashier: 'Dueño',
  customer: null,
  lines: [
    { productId: 'p1', barcode: '1', name: 'Inca Kola 500 ml', unitPriceCents: 250, quantity: 2, lineTotalCents: 500 },
    { productId: 'p2', barcode: '2', name: 'Queso fresco <Arequipa> & "Cía"', unitPriceCents: 2400, quantity: 0.25, lineTotalCents: 600 },
  ],
  subtotalCents: 932,
  taxCents: 168,
  totalCents: 1100,
  payments: [{ method: 'efectivo', amountCents: 1100 }],
  status: 'completed',
  ...over,
});
const settings = { businessName: 'Bodega Prueba S.A.C.', address: 'Av. Siempre Viva 123' };

/** Etiquetas balanceadas: abre, cierra y autocerradas en orden (sin paquete de XML). */
function wellFormed(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([A-Za-z][\w:.-]*)[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (self) continue;
    if (close) {
      if (stack.pop() !== name) return false;
    } else stack.push(name);
  }
  return stack.length === 0;
}

describe('XML UBL 2.1 de la boleta', () => {
  const b = boletaFromSale(sale(), settings);
  const xml = boletaUbl(b);

  it('está bien formado y trae lo que pide SUNAT para el tipo 03', () => {
    expect(wellFormed(xml)).toBe(true);
    for (const t of [
      '<cbc:UBLVersionID>2.1</cbc:UBLVersionID>',
      '<cbc:CustomizationID>2.0</cbc:CustomizationID>',
      '<cbc:ID>B001-7</cbc:ID>',
      '<cbc:IssueDate>2026-12-25</cbc:IssueDate>',
      '<cbc:IssueTime>14:03:09</cbc:IssueTime>',
      '<cbc:InvoiceTypeCode listID="0101">03</cbc:InvoiceTypeCode>',
      '<cbc:Note languageLocaleID="1000">ONCE CON 00/100 SOLES</cbc:Note>',
      '<cbc:ID schemeID="6">20000000001</cbc:ID>',
      '<cbc:ID schemeID="-">-</cbc:ID>',
      '<cbc:PayableAmount currencyID="PEN">11.00</cbc:PayableAmount>',
      '<ext:ExtensionContent></ext:ExtensionContent>',
      '<cbc:InvoicedQuantity unitCode="KGM">0.25</cbc:InvoicedQuantity>',
    ]) expect(xml).toContain(t);
  });

  it('escapa el texto: nada del nombre de un producto puede romper el XML', () => {
    expect(xml).toContain('Queso fresco &lt;Arequipa&gt; &amp; "Cía"');
    expect(xmlText('a\u0001b')).toBe('ab');
  });

  it('cada importe se parte en base + IGV y las bases cuadran con la op. gravada', () => {
    expect(ublLines(b).map((l) => [l.baseCents, l.igvCents])).toEqual([[424, 76], [508, 92]]);
    expect(ublProblems(b)).toEqual([]);
    expect(ublProblems({ ...b, igvCents: 1 })).toContain('Op. gravada + IGV no es el total');
  });

  it('descuento a toda la venta: cargo/descuento global 02 sobre la base', () => {
    const d = boletaFromSale(sale({ discount: { kind: 'amount', value: 100, cents: 100, reason: 'x' } as never, subtotalCents: 847, taxCents: 153, totalCents: 1000 }), settings);
    const x = boletaUbl(d);
    expect(wellFormed(x)).toBe(true);
    expect(x).toContain('<cbc:AllowanceChargeReasonCode>02</cbc:AllowanceChargeReasonCode>');
    expect(x).toContain('<cbc:Amount currencyID="PEN">0.85</cbc:Amount>');
    expect(ublProblems(d)).toEqual([]);
  });

  it('cliente con DNI y nombre del archivo', () => {
    const c = boletaUbl(boletaFromSale(sale({ customer: { docType: 'DNI', docNumber: '12345678', name: 'Ana' } }), settings));
    expect(c).toContain('<cbc:ID schemeID="1">12345678</cbc:ID>');
    expect(c).toContain('<cbc:RegistrationName>Ana</cbc:RegistrationName>');
    expect(ublFileName(b)).toBe('20000000001-03-B001-7');
  });
});
