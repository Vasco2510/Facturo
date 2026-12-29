import { describe, expect, it } from 'vitest';
import {
  fillFormFromInvoice,
  matchInvoiceLine,
  parseAmountToken,
  parseInvoiceText,
  readInvoicePhoto,
  unitCostText,
  type InvoicePhotoReader,
} from './invoiceText';
import { linesSum, purchaseDocChecks, type PurchaseDoc } from './purchaseDocs';
import { buildPurchaseDraft, emptyPurchaseForm } from './purchaseDraft';
import type { Product } from './types';

// Textos de comprobantes reales, anonimizados: nombres, direcciones y RUC cambiados (los RUC pasan el dígito
// verificador), con la misma forma en que salen al copiar el PDF o al leer un ticket térmico.

/** Factura electrónica de una distribuidora (representación impresa en PDF), a crédito, líneas sin IGV. */
const FACTURA_DISTRIBUIDORA = `
DISTRIBUIDORA LOS ANDES S.A.C.
AV. LOS PRÓCERES 1234 - SAN JUAN DE LURIGANCHO - LIMA
Telf: 01 4567890
R.U.C. N° 20601234565
FACTURA ELECTRÓNICA
F001 - 00012345
Fecha de Emisión: 15/11/2026      Fecha de Vencimiento: 15/12/2026
Señor(es): BODEGA ROSITA E.I.R.L.
RUC: 20509876542
Dirección: Jr. Las Flores 456 - Lima
Forma de pago: Crédito
Moneda: SOLES
CANT.  UNIDAD  DESCRIPCIÓN                    V. UNITARIO   IMPORTE
12     NIU     GASEOSA INCA KOLA 500ML         1.6949        20.34
6      NIU     ARROZ COSTEÑO 5KG               15.2542       91.53
24     NIU     GALLETA SODA FIELD 6PK          0.8475        20.34
OP. GRAVADA                 S/ 132.21
I.G.V. (18%)                S/ 23.80
IMPORTE TOTAL               S/ 156.01
SON: CIENTO CINCUENTA Y SEIS CON 01/100 SOLES
Representación impresa de la Factura Electrónica
`;

/** Boleta de venta electrónica de un puesto del mercado (ticket térmico), al contado, líneas con IGV. */
const BOLETA_MERCADO = `
COMERCIAL SANTA ROSA E.I.R.L.
RUC 20611111119
Mcdo. Central Pto. 45 - Lima
BOLETA DE VENTA ELECTRONICA
B002-0004567
Fecha: 03/12/2026  Hora: 10:42
Cliente: CLIENTES VARIOS
DNI: 00000000
Descripción          Cant   P.Unit   Total
AZUCAR RUBIA 1KG       10    3.90    39.00
ACEITE PRIMOR 1L        6    8.50    51.00
FIDEO SPAGHETTI 500G   12    2.20    26.40
OP. GRAVADA            98.64
IGV                    17.76
TOTAL S/              116.40
Forma de pago: Contado
`;

/**
 * Factura leída de una foto (como la deja un OCR): etiquetas y montos en líneas separadas, coma decimal, código de
 * barras al inicio de cada línea, una guía de remisión citada antes de la fecha y el RUC de la bodega como cliente.
 */
const FACTURA_OCR = `
INVERSIONES DEL NORTE S.R.L.
Distribuidor mayorista de abarrotes
RUC: 20509876542
FACTURA ELECTRONICA
Nº F003-000981
Guía de Remisión Remitente: T001-000088
Fecha emisión 2026-12-01
ADQUIRIENTE
RUC: 20601234565
BODEGA DON PEPE S.A.C.
Condición de pago: CONTADO
7750182001234 LECHE GLORIA TARRO 400G 48 2,9661 142,37
7751271001111 ATUN FLORIDA 170G 24 4,2373 101,70
Op. Gravadas
S/ 244,07
IGV 18%
S/ 43,93
Importe Total
S/ 288,00
`;

/** Nota de venta de un mayorista sin RUC (no es comprobante de SUNAT). */
const NOTA_VENTA = `
BODEGA EL VECINO
NOTA DE VENTA N° 000233
Fecha: 05/12/26
2 SACO AZUCAR RUBIA 50KG 140.00 280.00
TOTAL 280.00
Gracias por su compra
`;

const product = (id: string, name: string, over: Partial<Product> = {}): Product => ({ id, barcode: `000${id}`, name, priceCents: 500, stock: 0, unit: 'und', active: true, minStock: 0, ...over });

describe('leer el texto de la boleta', () => {
  it('lee una factura electrónica de distribuidora: proveedor, número, fechas, crédito, montos y líneas', () => {
    const p = parseInvoiceText(FACTURA_DISTRIBUIDORA);
    expect(p.type).toEqual({ value: 'factura', confidence: 'alta' });
    expect(p.number).toEqual({ value: 'F001-12345', confidence: 'alta' });
    expect(p.supplierRuc).toEqual({ value: '20601234565', confidence: 'alta' });
    expect(p.supplierName).toEqual({ value: 'DISTRIBUIDORA LOS ANDES S.A.C.', confidence: 'alta' });
    expect(p.issuedOn).toEqual({ value: '2026-11-15', confidence: 'alta' });
    expect(p.condition).toEqual({ value: 'credito', confidence: 'alta' });
    expect(p.dueOn).toEqual({ value: '2026-12-15', confidence: 'alta' });
    expect(p.baseCents).toEqual({ value: 13221, confidence: 'alta' });
    expect(p.igvCents).toEqual({ value: 2380, confidence: 'alta' });
    expect(p.totalCents).toEqual({ value: 15601, confidence: 'alta' });
    expect(p.linesIncludeIgv).toEqual({ value: false, confidence: 'alta' });
    expect(p.lines.map((l) => [l.description, l.quantity, l.unitCostCents, l.amountCents, l.confidence])).toEqual([
      ['GASEOSA INCA KOLA 500ML', 12, 169.49, 2034, 'alta'],
      ['ARROZ COSTEÑO 5KG', 6, 1525.42, 9153, 'alta'],
      ['GALLETA SODA FIELD 6PK', 24, 84.75, 2034, 'alta'],
    ]);
    expect(p.warnings).toEqual([]);
  });

  it('lee una boleta de mercado: el cliente «varios» no es el proveedor y las líneas suman el total con IGV', () => {
    const p = parseInvoiceText(BOLETA_MERCADO);
    expect(p.type).toEqual({ value: 'boleta', confidence: 'alta' });
    expect(p.number?.value).toBe('B002-4567');
    expect(p.supplierRuc).toEqual({ value: '20611111119', confidence: 'alta' });
    expect(p.supplierName?.value).toBe('COMERCIAL SANTA ROSA E.I.R.L.');
    expect(p.issuedOn).toEqual({ value: '2026-12-03', confidence: 'media' });
    expect(p.condition?.value).toBe('contado');
    expect(p.dueOn).toBeUndefined();
    expect([p.baseCents?.value, p.igvCents?.value, p.totalCents?.value]).toEqual([9864, 1776, 11640]);
    expect(p.totalCents?.confidence).toBe('alta');
    expect(p.linesIncludeIgv?.value).toBe(true);
    expect(p.lines.map((l) => [l.description, l.quantity, l.unitCostCents, l.amountCents])).toEqual([
      ['AZUCAR RUBIA 1KG', 10, 390, 3900],
      ['ACEITE PRIMOR 1L', 6, 850, 5100],
      ['FIDEO SPAGHETTI 500G', 12, 220, 2640],
    ]);
  });

  it('lee el texto de una foto: montos en la línea siguiente, coma decimal, códigos y la guía citada no confunde', () => {
    const p = parseInvoiceText(FACTURA_OCR, { ownRuc: '20601234565' });
    expect(p.type?.value).toBe('factura');
    expect(p.number).toEqual({ value: 'F003-981', confidence: 'alta' });
    expect(p.supplierRuc).toEqual({ value: '20509876542', confidence: 'alta' });
    expect(p.supplierName?.value).toBe('INVERSIONES DEL NORTE S.R.L.');
    expect(p.issuedOn).toEqual({ value: '2026-12-01', confidence: 'alta' });
    expect(p.condition?.value).toBe('contado');
    expect([p.baseCents?.value, p.igvCents?.value, p.totalCents?.value]).toEqual([24407, 4393, 28800]);
    expect(p.lines).toHaveLength(2);
    expect(p.lines[0]).toMatchObject({ code: '7750182001234', description: 'LECHE GLORIA TARRO 400G', quantity: 48, unitCostCents: 296.61, amountCents: 14237, confidence: 'alta' });
    expect(p.lines[1]).toMatchObject({ code: '7751271001111', quantity: 24, amountCents: 10170 });
    // Sin decir cuál es el RUC propio, el del cliente igual queda fuera (está debajo de «ADQUIRIENTE»).
    expect(parseInvoiceText(FACTURA_OCR).supplierRuc?.value).toBe('20509876542');
  });

  it('lee una nota de venta sin RUC con número libre y año de dos dígitos', () => {
    const p = parseInvoiceText(NOTA_VENTA);
    expect(p.type).toEqual({ value: 'nota_venta', confidence: 'alta' });
    expect(p.number?.value).toBe('233');
    expect(p.supplierRuc).toBeUndefined();
    expect(p.supplierName).toEqual({ value: 'BODEGA EL VECINO', confidence: 'baja' });
    expect(p.issuedOn?.value).toBe('2026-12-05');
    expect(p.totalCents?.value).toBe(28000);
    expect(p.lines).toEqual([expect.objectContaining({ description: 'AZUCAR RUBIA 50KG', quantity: 2, unitCostCents: 14000, amountCents: 28000, confidence: 'alta' })]);
  });

  it('confianza baja cuando falta un monto, no cuadra o el RUC no pasa el dígito verificador', () => {
    const p = parseInvoiceText('FERRETERIA CENTRAL SAC\nRUC 20601234560\nFACTURA F001-77\nOP. GRAVADA 100.00\nTOTAL 118.00');
    expect(p.supplierRuc).toEqual({ value: '20601234560', confidence: 'baja' });
    expect(p.igvCents).toEqual({ value: 1800, confidence: 'baja' });
    expect(p.totalCents?.confidence).toBe('media');
    const q = parseInvoiceText('FACTURA F001-78\nOP. GRAVADA 100.00\nIGV 18.00\nIMPORTE TOTAL 120.00');
    expect(q.totalCents).toEqual({ value: 12000, confidence: 'media' });
    expect(q.warnings.join(' ')).toMatch(/no da el total/);
    // Cantidad × costo que no da el importe.
    expect(parseInvoiceText('CANT DESCRIPCION P.U. IMPORTE\n3 GASEOSA 2.00 7.00').lines[0].confidence).toBe('baja');
  });

  it('avisa si es una nota de crédito y si el texto no parece un comprobante', () => {
    expect(parseInvoiceText('NOTA DE CRÉDITO ELECTRÓNICA\nFC01-55').warnings.join(' ')).toMatch(/nota de crédito/);
    expect(parseInvoiceText('').warnings).toEqual(['No hay texto para leer.']);
    const nada = parseInvoiceText('hola, te mando la lista mañana');
    expect(nada.type).toBeUndefined();
    expect(nada.lines).toEqual([]);
    expect(nada.warnings).toEqual(['No se reconoció un comprobante en el texto.']);
  });

  it('montos en las formas de los comprobantes', () => {
    expect(parseAmountToken('118.00')).toBe(118);
    expect(parseAmountToken('S/1,180.50')).toBe(1180.5);
    expect(parseAmountToken('1.180,50')).toBe(1180.5);
    expect(parseAmountToken('2,9661')).toBe(2.9661);
    expect(parseAmountToken('12')).toBe(12);
    expect(parseAmountToken('18%')).toBeNull();
    expect(parseAmountToken('-5.00')).toBeNull();
    expect(unitCostText(254.23)).toBe('2.5423');
    expect(unitCostText(250)).toBe('2.50');
    expect(unitCostText(254.2)).toBe('2.542');
  });
});

describe('llenar la plantilla con lo leído', () => {
  const inca = product('inca', 'Inca Kola 500ml');
  const arroz = product('arroz', 'Arroz Costeño 5kg');
  const leche = product('leche', 'Leche evaporada', { barcode: '7750182001234' });
  const atun = product('atun', 'Atún Florida 170 g');
  const products = [inca, arroz, leche, atun, product('x', 'Inca Kola 1.5L', { active: false })];

  it('une las líneas por nombre o por código; las que no reconoce quedan aparte', () => {
    expect(matchInvoiceLine({ description: 'GASEOSA INCA KOLA 500ML' }, products)).toEqual({ product: inca, confidence: 'media' });
    expect(matchInvoiceLine({ code: '7750182001234', description: 'LECHE GLORIA TARRO 400G' }, products)).toEqual({ product: leche, confidence: 'alta' });
    expect(matchInvoiceLine({ description: 'ATUN FLORIDA 170G' }, products)?.product).toBe(atun);
    expect(matchInvoiceLine({ description: 'GALLETA SODA FIELD 6PK' }, products)).toBeNull();
    // Dos productos con el mismo nombre: no elige.
    expect(matchInvoiceLine({ description: 'ARROZ COSTEÑO 5KG' }, [arroz, product('arroz2', 'Arroz Costeño 5 kg')])).toBeNull();
  });

  it('una factura pegada llena el borrador, que se puede guardar y pasa sus chequeos', () => {
    const suppliers = [{ id: 's1', name: 'Distribuidora Los Andes S.A.C.' }];
    const start = emptyPurchaseForm('2026-12-17', 'boleta');
    const r = fillFormFromInvoice(start, parseInvoiceText(FACTURA_DISTRIBUIDORA), products, suppliers);
    expect(r.form).toMatchObject({
      type: 'factura',
      number: 'F001-12345',
      supplierRuc: '20601234565',
      supplierName: 'DISTRIBUIDORA LOS ANDES S.A.C.',
      supplierId: 's1',
      issuedOn: '2026-11-15',
      condition: 'credito',
      dueOn: '2026-12-15',
      base: '132.21',
      igv: '23.80',
      total: '156.01',
      linesIncludeIgv: false,
    });
    expect(r.form.lines).toEqual([
      { productId: 'inca', name: 'Inca Kola 500ml', unit: 'und', quantity: '12', unitCost: '1.6949', amount: '20.34' },
      { productId: 'arroz', name: 'Arroz Costeño 5kg', unit: 'und', quantity: '6', unitCost: '15.2542', amount: '91.53' },
    ]);
    expect(r.unmatched.map((l) => l.description)).toEqual(['GALLETA SODA FIELD 6PK']);
    expect(r.filled.find((f) => f.field === 'lines')).toEqual({ field: 'lines', label: 'Líneas', value: '2 productos (1 sin producto)', confidence: 'media' });
    expect(r.filled.map((f) => f.field)).toEqual(['type', 'number', 'supplierRuc', 'supplierName', 'issuedOn', 'condition', 'dueOn', 'base', 'igv', 'total', 'linesIncludeIgv', 'lines']);

    const built = buildPurchaseDraft(r.form);
    if ('error' in built) throw new Error(built.error);
    expect(linesSum(built.input.lines ?? [])).toBe(2034 + 9153);
    const doc = { ...built.input, id: 'd1', hasPhoto: false, status: 'borrador', createdAt: '', createdBy: '', updatedAt: '' } as PurchaseDoc;
    const failed = purchaseDocChecks(doc, { products, docs: [], today: '2026-12-17' }).filter((c) => !c.ok && c.level === 'error');
    // Solo falta la galleta: las líneas no suman la base.
    expect(failed.map((c) => c.id)).toEqual(['lineas']);
  });

  it('cambia la línea de un producto que ya estaba y suma el mismo producto repetido', () => {
    let start = emptyPurchaseForm('2026-12-17');
    start = { ...start, lines: [{ productId: 'atun', name: 'Atún Florida 170 g', unit: 'und', quantity: '1', unitCost: '', amount: '' }] };
    const parsed = parseInvoiceText('CANT DESCRIPCION P.U. IMPORTE\n10 ATUN FLORIDA 170G 4.00 40.00\n5 ATUN FLORIDA 170G 4.00 20.00\nTOTAL 60.00');
    const r = fillFormFromInvoice(start, parsed, products);
    expect(r.form.lines).toEqual([{ productId: 'atun', name: 'Atún Florida 170 g', unit: 'und', quantity: '15', unitCost: '4.00', amount: '60.00' }]);
    expect(r.form.issuedOn).toBe('2026-12-17');
  });

  it('el lector de fotos (bloque 139) solo entrega el texto y pasa por el mismo lector', async () => {
    const reader: InvoicePhotoReader = { id: 'prueba', label: 'Lector de prueba', readText: async (photo) => (photo === 'data:image/jpeg;base64,AAA' ? BOLETA_MERCADO : '') };
    const p = await readInvoicePhoto(reader, 'data:image/jpeg;base64,AAA');
    expect(p.number?.value).toBe('B002-4567');
    expect(p.lines).toHaveLength(3);
  });
});
