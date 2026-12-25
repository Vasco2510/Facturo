import { describe, expect, it } from 'vitest';
import {
  aiNumber,
  freeQtyFromText,
  igvDecision,
  invoiceFromAi,
  invoiceFromParsed,
  packUnitsFromText,
  packUnitsOf,
  unitCostExplain,
  unitCostOffers,
  unitCosts,
  withLineProduct,
  type InvoiceRead,
} from './invoiceCosts';
import { parseInvoiceText } from './invoiceText';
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

const catalog: Product[] = [
  prod('1', 'Gaseosa Inca Kola 500 ml', { costCents: 190 }),
  prod('2', 'Leche Gloria azul 400 g', { costCents: 330 }),
  prod('3', 'Galleta soda Field', { costCents: 70 }),
  prod('4', 'Aceite Primor 1 L', { costCents: 880 }),
  prod('5', 'Arroz Costeño', { unit: 'kg', costCents: 380 }),
  prod('6', 'Agua San Luis 625 ml', { caseUnits: 15, costCents: 90 }),
];

/** Respuesta guardada de la IA (qwen/qwen3.8-27b en Groq) sobre la factura de prueba generada para el bloque 241. */
const AI_ANSWER = {
  proveedor: 'DISTRIBUIDORA EL SOL S.A.C.',
  ruc: '20512345678',
  numero: 'F001-000123',
  fecha: '20/12/2026',
  precios_incluyen_igv: false,
  subtotal: 165.26,
  igv: 29.75,
  total: 195.01,
  lineas: [
    { codigo: null, descripcion: 'GASEOSA INCA KOLA 500ML X12', cantidad: 2, unidad: 'PQ', unidades_por_paquete: 12, valor_unitario: 21.19, importe: 42.38, descuento: null, bonificacion: null },
    { codigo: null, descripcion: 'LECHE GLORIA AZUL 400G X24', cantidad: 1, unidad: 'CJ', unidades_por_paquete: 24, valor_unitario: 72.03, importe: 72.03, descuento: null, bonificacion: null },
    { codigo: null, descripcion: 'GALLETA SODA FIELD X6 (BONIF 1 PQ)', cantidad: 3, unidad: 'PQ', unidades_por_paquete: 6, valor_unitario: 4.24, importe: 12.71, descuento: null, bonificacion: 1 },
    { codigo: null, descripcion: 'ACEITE PRIMOR 1L', cantidad: 5, unidad: 'UND', unidades_por_paquete: 1, valor_unitario: 7.63, importe: 38.14, descuento: null, bonificacion: null },
  ],
};

/** Respuesta REAL de qwen/qwen3.8-27b (Groq) a la foto de prueba, guardada el 2026-12-25: junta «GLORIAAZUL», no
 * llena unidades_por_paquete y pone la bonificación como texto. */
const AI_REAL = {
  proveedor: 'DISTRIBUIDORA EL SOL S.A.C.', ruc: '20512345678', numero: 'F001-000123', fecha: '20/12/2026', precios_incluyen_igv: false,
  subtotal: 165.26, igv: 29.75, total: 195.01,
  lineas: [
    { codigo: null, descripcion: 'GASEOSA INCA KOLA 500ML X12', cantidad: 2, unidad: 'PQ', unidades_por_paquete: null, valor_unitario: 21.19, importe: 42.38, descuento: null, bonificacion: null },
    { codigo: null, descripcion: 'LECHE GLORIAAZUL 400G X24', cantidad: 1, unidad: 'CJ', unidades_por_paquete: null, valor_unitario: 72.03, importe: 72.03, descuento: null, bonificacion: null },
    { codigo: null, descripcion: 'GALLETA SODA FIELD X6 (BONIF 1 PQ)', cantidad: 3, unidad: 'PQ', unidades_por_paquete: null, valor_unitario: 4.24, importe: 12.71, descuento: null, bonificacion: '1 PQ' },
    { codigo: null, descripcion: 'ACEITE PRIMOR 1L', cantidad: 5, unidad: 'UND', unidades_por_paquete: null, valor_unitario: 7.63, importe: 38.14, descuento: null, bonificacion: null },
  ],
};

describe('respuesta real de la IA', () => {
  it('da los mismos costos que la respuesta ideal', () => {
    const real = unitCosts(invoiceFromAi(AI_REAL, 'IA')!, catalog);
    const ideal = unitCosts(invoiceFromAi(AI_ANSWER, 'IA')!, catalog);
    expect(real.lines.map((l) => l.unitCostCents)).toEqual(ideal.lines.map((l) => l.unitCostCents));
    expect(real.lines.map((l) => l.productId)).toEqual(['1', '2', '3', '4']);
    // «GLORIAAZUL» se une por el respaldo, con confianza baja.
    expect(real.lines[1].match).toBe('baja');
    expect(real.lines[2].freeQty).toBe(1);
  });
});

describe('packUnitsFromText', () => {
  it.each([
    ['GASEOSA INCA KOLA 500ML X12', 12],
    ['LECHE GLORIA 400G x 24', 24],
    ['PQ X 6 GALLETA', 6],
    ['CJ12 CERVEZA', 12],
    ['DISPLAY 24 CHOCOLATE', 24],
    ['12X500ML AGUA', 12],
    ['6 x 1 L ACEITE', 6],
    ['BOLSA DE 50 CARAMELOS', 50],
    ['CERVEZA SIX PACK', 6],
    ['HUEVOS DOCENA', 12],
    ['PAPEL HIGIENICO 24 UND', 24],
    ['ATUN *48', 48],
  ])('%s → %i', (text, n) => expect(packUnitsFromText(text)).toBe(n));

  it.each(['ACEITE PRIMOR 1L', 'GASEOSA 1.5 L', 'ARROZ X 5KG', 'LECHE X 1L', 'FIDEO 500G', 'GALLETA X1'])('%s → null', (text) => {
    expect(packUnitsFromText(text)).toBeNull();
  });
});

describe('aiNumber y bonificación en texto', () => {
  it('lee números con símbolos y comas', () => {
    expect(aiNumber(12)).toBe(12);
    expect(aiNumber('S/ 1,234.50')).toBe(1234.5);
    expect(aiNumber('3,50')).toBe(3.5);
    expect(aiNumber('1.234,50')).toBe(1234.5);
    expect(aiNumber(-1)).toBeNull();
    expect(aiNumber('doce')).toBeNull();
    expect(aiNumber(null)).toBeNull();
  });
  it('bonificación escrita', () => {
    expect(freeQtyFromText('GALLETA X6 (BONIF 1 PQ)')).toBe(1);
    expect(freeQtyFromText('Bonificación: 2')).toBe(2);
    expect(freeQtyFromText('GALLETA X6')).toBeNull();
  });
});

describe('invoiceFromAi', () => {
  it('pasa la respuesta guardada a céntimos y limpia', () => {
    const r = invoiceFromAi(AI_ANSWER, 'IA')!;
    expect(r.supplierRuc).toBe('20512345678');
    expect(r.issuedOn).toBe('2026-12-20');
    expect(r.subtotalCents).toBe(16526);
    expect(r.totalCents).toBe(19501);
    expect(r.pricesIncludeIgv).toBe(false);
    expect(r.lines).toHaveLength(4);
    expect(r.lines[0]).toMatchObject({ quantity: 2, unitLabel: 'PQ', packUnits: 12, unitValueCents: 2119, amountCents: 4238 });
    expect(r.lines[2].freeQty).toBe(1);
    expect(r.lines[0].code).toBeUndefined();
  });
  it('descarta lo que no sirve', () => {
    expect(invoiceFromAi(null, 'IA')).toBeNull();
    expect(invoiceFromAi({ lineas: [] }, 'IA')).toBeNull();
    expect(invoiceFromAi({ lineas: [{ descripcion: 'x', cantidad: 0 }, { cantidad: 2 }] }, 'IA')).toBeNull();
    const r = invoiceFromAi({ ruc: '123', fecha: 'ayer', lineas: [{ descripcion: 'Arroz', cantidad: '2', unidades_por_paquete: 2.5, importe: 'null' }] }, 'IA')!;
    expect(r.supplierRuc).toBeUndefined();
    expect(r.issuedOn).toBeUndefined();
    expect(r.lines[0].packUnits).toBeUndefined();
    expect(r.lines[0].amountCents).toBeUndefined();
    expect(r.pricesIncludeIgv).toBeNull();
  });
});

describe('unitCosts con la factura de prueba', () => {
  const inv = invoiceFromAi(AI_ANSWER, 'IA')!;
  const r = unitCosts(inv, catalog);

  it('une cada línea con su producto', () => {
    expect(r.lines.map((l) => l.productId)).toEqual(['1', '2', '3', '4']);
    expect(r.matched).toBe(4);
    expect(r.igv.source).toBe('factura');
  });

  it('gaseosa: 42.38 sin IGV × (195.01 ÷ 165.26, el IGV real) ÷ 24 = 2.0837', () => {
    const l = r.lines[0];
    expect(l.totalUnits).toBe(24);
    expect(l.withIgvCents).toBeCloseTo((4238 * 19501) / 16526, 1);
    expect(l.unitCostCents).toBe(208);
    expect(unitCostExplain(l)).toContain('2 PQ × 12 = 24 und');
    expect(unitCostExplain(l)).toContain('S/ 2.0837 c/u');
  });

  it('la bonificación baja el costo: (3 + 1) × 6 = 24 galletas', () => {
    const l = r.lines[2];
    expect(l.freeQty).toBe(1);
    expect(l.totalUnits).toBe(24);
    expect(l.unitCostCents).toBe(Math.round((1271 * 1.18) / 24));
    expect(l.warnings.some((w) => w.includes('bonificación'))).toBe(true);
  });

  it('aceite por unidad', () => {
    expect(r.lines[3].pack.units).toBe(1);
    expect(r.lines[3].unitCostCents).toBe(Math.round((3814 * 1.18) / 5));
  });

  it('la suma cuadra con la base: sin avisos de factura', () => {
    expect(r.warnings).toEqual([]);
  });

  it('cambio grande frente al costo actual baja la confianza', () => {
    // Leche: 72.03 × 1.18 ÷ 24 = 3.54 vs 3.30 → +7 %: normal.
    expect(r.lines[1].changePct).toBeCloseTo(7.3, 1);
    expect(r.lines[1].confidence).not.toBe('baja');
    const odd = unitCosts({ ...inv, lines: [{ ...inv.lines[1], description: 'LECHE GLORIA AZUL 400G', packUnits: undefined, unitLabel: 'UND' }] }, catalog);
    expect(odd.lines[0].pack.units).toBe(1);
    expect(odd.lines[0].confidence).toBe('baja');
    expect(odd.lines[0].warnings.some((w) => w.includes('revisa las unidades'))).toBe(true);
  });

  it('ofertas por producto', () => {
    const offers = unitCostOffers(r, catalog);
    expect(offers.map((o) => o.productId).sort()).toEqual(['1', '2', '3', '4']);
    const g = offers.find((o) => o.productId === '1')!;
    expect(g).toMatchObject({ currentCents: 190, newCents: 208, changed: true });
  });
});

describe('IGV y cuadres', () => {
  const base: InvoiceRead = {
    pricesIncludeIgv: null,
    lines: [{ description: 'ACEITE PRIMOR 1L', quantity: 2, amountCents: 2000 }],
    via: 't',
  };
  it('las líneas suman la base → sin IGV', () => {
    expect(igvDecision({ ...base, subtotalCents: 2000, igvCents: 360, totalCents: 2360 }).source).toBe('cuadra-base');
  });
  it('las líneas suman el total → con IGV', () => {
    const d = igvDecision({ ...base, subtotalCents: 1695, igvCents: 305, totalCents: 2000 });
    expect(d).toMatchObject({ includesIgv: true, source: 'cuadra-total' });
  });
  it('sin datos: con IGV aparte se supone sin IGV; sin IGV, precio final', () => {
    expect(igvDecision({ ...base, igvCents: 100 })).toMatchObject({ includesIgv: false, source: 'supuesto' });
    expect(igvDecision(base)).toMatchObject({ includesIgv: true, source: 'supuesto' });
  });
  it('producto exonerado no suma IGV', () => {
    const r = unitCosts({ ...base, pricesIncludeIgv: false }, [prod('4', 'Aceite Primor 1 L', { igv: 'exonerado' })]);
    expect(r.lines[0].unitCostCents).toBe(1000);
  });
  it('avisa si la suma no cuadra y si el importe no cuadra', () => {
    const r = unitCosts(
      { pricesIncludeIgv: false, subtotalCents: 5000, lines: [{ description: 'ACEITE PRIMOR 1L', quantity: 2, unitValueCents: 1000, amountCents: 1500 }], via: 't' },
      catalog,
    );
    expect(r.warnings[0]).toContain('suman');
    expect(r.lines[0].warnings[0]).toContain('no cuadra');
  });
  it('descuento sin importe: cantidad × valor − descuento', () => {
    const r = unitCosts({ pricesIncludeIgv: true, lines: [{ description: 'ACEITE PRIMOR 1L', quantity: 4, unitValueCents: 1000, discountCents: 400 }], via: 't' }, catalog);
    expect(r.lines[0].unitCostCents).toBe(900);
  });
});

describe('unidades por paquete: ficha, kg y producto elegido', () => {
  it('usa caseUnits de la ficha cuando la factura dice caja sin número', () => {
    const c = packUnitsOf({ description: 'AGUA SAN LUIS 625ML', quantity: 2, unitLabel: 'CJ' }, catalog[5]);
    expect(c).toMatchObject({ units: 15, source: 'ficha' });
  });
  it('kg siempre 1', () => {
    expect(packUnitsOf({ description: 'ARROZ X 50 UND', quantity: 50, unitLabel: 'KG' }, undefined).units).toBe(1);
    expect(packUnitsOf({ description: 'ARROZ COSTEÑO SACO', quantity: 50 }, catalog[4]).units).toBe(1);
  });
  it('la IA y el texto no coinciden: gana el texto con aviso', () => {
    const c = packUnitsOf({ description: 'GASEOSA X12', quantity: 1, packUnits: 6 }, undefined);
    expect(c.units).toBe(12);
    expect(c.warning).toContain('La IA dijo 6');
  });
  it('elegir el producto de una línea suelta', () => {
    const inv: InvoiceRead = { pricesIncludeIgv: true, lines: [{ description: 'INKA 500 X12 PROMO', quantity: 1, amountCents: 2400 }], via: 't' };
    expect(unitCosts(inv, catalog).lines[0].productId).toBeUndefined();
    const r = withLineProduct(inv, catalog, 0, '1');
    expect(r.lines[0].productId).toBe('1');
    expect(r.lines[0].unitCostCents).toBe(200);
  });
  it('dos líneas del mismo producto (pagada + bonificada) se juntan', () => {
    const inv: InvoiceRead = {
      pricesIncludeIgv: true,
      lines: [
        { description: 'GASEOSA INCA KOLA 500ML X12', quantity: 1, amountCents: 2400 },
        { description: 'GASEOSA INCA KOLA 500ML X12 BONIFICACION', quantity: 1, amountCents: 0 },
      ],
      via: 't',
    };
    const offers = unitCostOffers(unitCosts(inv, catalog), catalog);
    expect(offers).toHaveLength(1);
    expect(offers[0].newCents).toBe(100);
  });
});

describe('desde el texto pegado', () => {
  it('reusa parseInvoiceText', () => {
    const parsed = parseInvoiceText(['FACTURA F001-77', 'RUC 20512345678', '2 GASEOSA INCA KOLA 500ML X12 21.19 42.38', 'OP. GRAVADA 42.38', 'IGV 7.63', 'TOTAL 50.01'].join('\n'));
    const inv = invoiceFromParsed(parsed);
    expect(inv.via).toBe('Texto pegado');
    const r = unitCosts(inv, catalog);
    expect(r.lines[0].productId).toBe('1');
    expect(r.lines[0].pack.units).toBe(12);
    expect(r.lines[0].unitCostCents).toBe(208);
  });
});

import { unitCostsCsv } from './invoiceCosts';

describe('CSV de costos unitarios', () => {
  it('una fila por línea, con 4 decimales y BOM', () => {
    const inv = invoiceFromAi(AI_ANSWER, 'IA')!;
    const csv = unitCostsCsv(inv, unitCosts(inv, catalog));
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain('2.0837');
    expect(lines[0].split(';')).toContain('costo_unitario');
  });
});

describe('IGV redondeado sobre el total', () => {
  it('usa total ÷ base cuando cuadran: 25.42 → 30.00 exactos', () => {
    const r = unitCosts(
      { pricesIncludeIgv: null, subtotalCents: 2542, igvCents: 458, totalCents: 3000, lines: [{ description: 'AGUA SAN LUIS 625ML X15', quantity: 2, amountCents: 2542 }], via: 't' },
      catalog,
    );
    expect(r.lines[0].withIgvCents).toBe(3000);
    expect(r.lines[0].unitCostExact).toBe(100);
  });
  it('si no cuadran, el 18 % de siempre', () => {
    const r = unitCosts({ pricesIncludeIgv: false, subtotalCents: 2542, totalCents: 3500, lines: [{ description: 'ACEITE PRIMOR 1L', quantity: 1, amountCents: 1000 }], via: 't' }, catalog);
    expect(r.lines[0].withIgvCents).toBe(1180);
  });
});
