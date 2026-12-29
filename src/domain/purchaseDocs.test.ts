import { describe, expect, it } from 'vitest';
import {
  cleanPurchaseDoc,
  costChangeText,
  costUpdateOffers,
  purchaseDocReference,
  purchaseVoidNote,
  voidPurchaseProblem,
  normalizeDocNumber,
  normalizePurchaseDocs,
  normalizePurchasePhoto,
  purchaseDocChecks,
  purchaseDocProblem,
  purchaseDocText,
  unitCostWithIgv,
  type CheckContext,
  type PurchaseDoc,
  type PurchaseDocInput,
} from './purchaseDocs';
import { formatPEN } from './money';
import type { Product } from './types';

const RUC = '20100000009';
const RUC2 = '20600123450';

const product = (id: string, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: `Prod ${id}`, priceCents: 500, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
const products = [product('a'), product('b'), product('k', { unit: 'kg', name: 'Arroz' }), product('c', { name: 'Pack', combo: [{ productId: 'a', quantity: 2 }] })];

function doc(input: Partial<PurchaseDocInput> = {}, extra: Partial<PurchaseDoc> = {}): PurchaseDoc {
  const r = cleanPurchaseDoc({
    type: 'factura',
    supplierRuc: RUC,
    supplierName: 'Distribuidora Lima SAC',
    number: 'F001-00000123',
    issuedOn: '2026-12-15',
    baseCents: 10000,
    igvCents: 1800,
    totalCents: 11800,
    lines: [
      { productId: 'a', quantity: 10, unitCostCents: 600 },
      { productId: 'b', quantity: 4, unitCostCents: 1000 },
    ],
    ...input,
  });
  if ('error' in r) throw new Error(r.error);
  return { ...r.doc, id: 'd1', hasPhoto: false, status: 'borrador', createdAt: '2026-12-15T10:00:00Z', createdBy: 'Ana', updatedAt: '2026-12-15T10:00:00Z', ...extra };
}

const ctx = (docs: PurchaseDoc[] = []): CheckContext => ({ products, docs, today: '2026-12-16' });
const failed = (d: PurchaseDoc, c = ctx()) => purchaseDocChecks(d, c).filter((x) => !x.ok).map((x) => `${x.id}:${x.level}`);

describe('comprobantes de compra: forma', () => {
  it('serie-número de SUNAT normalizado', () => {
    expect(normalizeDocNumber('F001-00000123')).toBe('F001-123');
    expect(normalizeDocNumber(' b001 - 45 ')).toBe('B001-45');
    expect(normalizeDocNumber('0001-000789')).toBe('0001-789');
    expect(normalizeDocNumber('F01-123')).toBeNull();
    expect(normalizeDocNumber('F001-123456789')).toBeNull();
    expect(normalizeDocNumber('F001123')).toBeNull();
  });

  it('limpia lo que llega y deja un borrador a medias', () => {
    const r = cleanPurchaseDoc({ type: 'boleta', supplierName: '  Bodega   Don Lucho ' });
    expect(r).toEqual({ doc: expect.objectContaining({ type: 'boleta', supplierRuc: '', supplierName: 'Bodega Don Lucho', number: '', issuedOn: '', condition: 'contado', baseCents: 0, totalCents: 0, linesIncludeIgv: true, lines: [] }) });
    expect(doc().number).toBe('F001-123');
    expect(doc().linesIncludeIgv).toBe(false);
    // La nota de venta guarda el número tal cual.
    expect(doc({ type: 'nota_venta', number: 'nv 0045' }).number).toBe('nv 0045');
    // Contado no guarda vencimiento.
    expect(doc({ condition: 'contado', dueOn: '2026-12-30' }).dueOn).toBeUndefined();
  });

  it('rechaza lo que no tiene forma', () => {
    const bad: [Partial<PurchaseDocInput>, string][] = [
      [{ type: 'recibo' as never }, 'Tipo'],
      [{ supplierRuc: '2010' }, '11 dígitos'],
      [{ issuedOn: '2026-02-30' }, 'emisión'],
      [{ condition: 'credito', dueOn: '30/12/2026' }, 'vencimiento'],
      [{ totalCents: 10.5 }, 'montos'],
      [{ igvCents: -1 }, 'montos'],
      [{ lines: [{ productId: 'a', quantity: 0, unitCostCents: 1 }] }, 'cantidad'],
      [{ lines: [{ productId: '', quantity: 1, unitCostCents: 1 }] }, 'producto'],
      [{ lines: [{ productId: 'a', quantity: 1, unitCostCents: -5 }] }, 'costo'],
      [{ supplierName: 'x'.repeat(101) }, 'razón social'],
    ];
    for (const [input, msg] of bad) {
      const r = cleanPurchaseDoc({ type: 'factura', ...input });
      expect('error' in r && r.error, JSON.stringify(input)).toContain(msg);
    }
  });
});

describe('comprobantes de compra: chequeos', () => {
  it('una factura correcta pasa todo', () => {
    expect(failed(doc())).toEqual([]);
    expect(purchaseDocProblem(doc(), ctx())).toBeNull();
    expect(purchaseDocChecks(doc(), ctx()).map((c) => c.id)).toEqual(['ruc', 'proveedor', 'numero', 'serie', 'repetido', 'fecha', 'total', 'suma', 'igv', 'productos', 'lineas']);
  });

  it('RUC con dígito verificador; obligatorio salvo en la nota de venta', () => {
    expect(failed(doc({ supplierRuc: '20100000001' }))).toEqual(['ruc:error']);
    expect(failed(doc({ supplierRuc: '' }))).toEqual(['ruc:error']);
    expect(purchaseDocProblem(doc({ supplierRuc: '' }), ctx())).toBe('Falta el RUC del proveedor');
    const nv = doc({ type: 'nota_venta', supplierRuc: '', number: '45', linesIncludeIgv: false });
    expect(failed(nv)).toEqual([]);
    expect(failed(doc({ type: 'nota_venta', supplierRuc: '12345678901', number: '45', linesIncludeIgv: false }))).toEqual(['ruc:error']);
  });

  it('base + IGV = total con 1 céntimo de tolerancia', () => {
    expect(failed(doc({ totalCents: 11801, lines: [{ productId: 'a', quantity: 1, unitCostCents: 10000 }] }))).toEqual([]);
    expect(failed(doc({ totalCents: 11802, lines: [{ productId: 'a', quantity: 1, unitCostCents: 10000 }] }))).toEqual(['suma:error']);
    expect(purchaseDocProblem(doc({ totalCents: 11900 }), ctx())).toContain(`no ${formatPEN(11900)}`);
    expect(failed(doc({ baseCents: 0, igvCents: 0, totalCents: 0, lines: [] }))).toEqual(['total:error', 'lineas:error']);
  });

  it('IGV distinto del 18 % es solo un aviso (puede haber exonerados)', () => {
    const d = doc({ baseCents: 10000, igvCents: 900, totalCents: 10900 });
    expect(failed(d)).toEqual(['igv:aviso']);
    expect(purchaseDocProblem(d, ctx())).toBeNull();
    expect(failed(doc({ igvCents: 0, totalCents: 10000 }))).toEqual(['igv:aviso']);
    // Boleta sin desglose de IGV: no se revisa el 18 %.
    expect(failed(doc({ type: 'boleta', number: 'B001-9', baseCents: 11800, igvCents: 0, totalCents: 11800, linesIncludeIgv: true, lines: [{ productId: 'a', quantity: 2, unitCostCents: 5900 }] }))).toEqual([]);
  });

  it('suma de líneas contra la base o el total, con el importe impreso si existe', () => {
    expect(failed(doc({ lines: [{ productId: 'a', quantity: 10, unitCostCents: 600 }] }))).toEqual(['lineas:error']);
    expect(purchaseDocProblem(doc({ lines: [{ productId: 'a', quantity: 10, unitCostCents: 600 }] }), ctx())).toBe(`Las líneas suman ${formatPEN(6000)} y la base (sin IGV) es ${formatPEN(10000)} (diferencia ${formatPEN(4000)})`);
    // Con IGV: se compara con el total.
    expect(failed(doc({ linesIncludeIgv: true, lines: [{ productId: 'a', quantity: 10, unitCostCents: 1180 }] }))).toEqual([]);
    // Costo con más decimales: 24 × S/ 2.5423 = S/ 61.02; el costo redondeado (2.54) no alcanzaría, el importe sí.
    const d = doc({ baseCents: 6102, igvCents: 1098, totalCents: 7200, lines: [{ productId: 'a', quantity: 24, unitCostCents: 254, amountCents: 6102 }] });
    expect(failed(d)).toEqual([]);
    expect(failed(doc({ baseCents: 6102, igvCents: 1098, totalCents: 7200, lines: [{ productId: 'a', quantity: 24, unitCostCents: 254 }] }))).toEqual(['lineas:error']);
    // Importe que no cuadra con cantidad × costo: aviso.
    expect(failed(doc({ lines: [{ productId: 'a', quantity: 2, unitCostCents: 100, amountCents: 10000 }] }))).toEqual(['importes:aviso']);
  });

  it('serie-número repetido del mismo proveedor (por RUC; sin contar anulados ni otro proveedor)', () => {
    const other = doc({}, { id: 'd0', status: 'aplicado' });
    expect(failed(doc(), ctx([other]))).toEqual(['repetido:error']);
    expect(purchaseDocProblem(doc(), ctx([other]))).toBe('Ya está registrado: Factura F001-123 de este proveedor (aplicado)');
    expect(failed(doc(), ctx([doc({}, { id: 'd0', status: 'anulado' })]))).toEqual([]);
    expect(failed(doc(), ctx([doc({ supplierRuc: RUC2 }, { id: 'd0' })]))).toEqual([]);
    expect(failed(doc(), ctx([doc({ number: 'F001-124' }, { id: 'd0' })]))).toEqual([]);
    // El mismo comprobante no choca consigo mismo; los ceros a la izquierda no cuentan.
    expect(failed(doc(), ctx([doc()]))).toEqual([]);
    expect(failed(doc({ number: 'f001-0123' }), ctx([other]))).toEqual(['repetido:error']);
    // Sin RUC (nota de venta) se compara por nombre, sin mayúsculas ni espacios de más.
    const nv = (name: string, id: string) => doc({ type: 'nota_venta', supplierRuc: '', supplierName: name, number: '45', linesIncludeIgv: false }, { id });
    expect(failed(nv('Bodega  don Lucho', 'x'), ctx([nv('BODEGA DON LUCHO', 'y')]))).toEqual(['repetido:error']);
  });

  it('número y serie según el tipo', () => {
    expect(failed(doc({ number: 'F1-2' }))).toEqual(['numero:error']);
    expect(failed(doc({ number: '' }))).toEqual(['numero:error']);
    expect(failed(doc({ number: 'B001-123' }))).toEqual(['serie:aviso']);
    // Serie de papel: no se revisa la letra.
    expect(failed(doc({ number: '0001-123' }))).toEqual([]);
  });

  it('fechas: emisión no futura, crédito con vencimiento posterior', () => {
    expect(failed(doc({ issuedOn: '2026-12-17' }))).toEqual(['fecha:error']);
    expect(failed(doc({ issuedOn: '' }))).toEqual(['fecha:error']);
    expect(failed(doc({ condition: 'credito' }))).toEqual(['vencimiento:error']);
    expect(failed(doc({ condition: 'credito', dueOn: '2026-12-10' }))).toEqual(['vencimiento:error']);
    const ok = doc({ condition: 'credito', dueOn: '2027-01-15' });
    expect(failed(ok)).toEqual([]);
    expect(purchaseDocChecks(ok, ctx()).find((c) => c.id === 'vencimiento')!.message).toBe('A crédito, vence el 15/01/2027');
  });

  it('productos: que existan, sin combos y por unidad sin decimales', () => {
    expect(failed(doc({ lines: [{ productId: 'zz', quantity: 10, unitCostCents: 1000 }] }))).toEqual(['productos:error']);
    expect(purchaseDocProblem(doc({ lines: [{ productId: 'c', quantity: 10, unitCostCents: 1000 }] }), ctx())).toContain('Pack: un combo no recibe stock');
    expect(failed(doc({ lines: [{ productId: 'a', quantity: 2.5, unitCostCents: 4000 }] }))).toEqual(['productos:error']);
    expect(failed(doc({ lines: [{ productId: 'k', quantity: 2.5, unitCostCents: 4000 }] }))).toEqual([]);
  });

  it('la guía de remisión no trae montos', () => {
    const g = doc({ type: 'guia', number: 'T001-55', baseCents: 0, igvCents: 0, totalCents: 0, lines: [{ productId: 'a', quantity: 12, unitCostCents: 0 }] });
    expect(failed(g)).toEqual([]);
    expect(purchaseDocChecks(g, ctx()).map((c) => c.id)).not.toContain('suma');
    expect(purchaseDocText(g)).toBe('Guía de remisión T001-55 de Distribuidora Lima SAC');
  });
});

describe('comprobantes de compra: otros', () => {
  it('costo por unidad con IGV para comparar con el producto', () => {
    expect(unitCostWithIgv({ productId: 'a', quantity: 10, unitCostCents: 1000 }, false)).toBe(1180);
    expect(unitCostWithIgv({ productId: 'a', quantity: 10, unitCostCents: 1180 }, true)).toBe(1180);
    expect(unitCostWithIgv({ productId: 'a', quantity: 24, unitCostCents: 254, amountCents: 6102 }, false)).toBe(300);
  });

  it('texto corto', () => {
    expect(purchaseDocText(doc())).toBe(`Factura F001-123 de Distribuidora Lima SAC por ${formatPEN(11800)}`);
    expect(purchaseDocText(doc({ number: '', supplierName: '', totalCents: 0 }))).toBe('Factura (sin número)');
  });

  it('datos guardados raros se limpian o descartan', () => {
    const good = doc({}, { status: 'aplicado', applied: { at: 'x', user: 'Ana', movementIds: ['m1'] } });
    const out = normalizePurchaseDocs([good, null, { id: 'z', type: 'otro' }, { type: 'factura' }, { id: 'v', type: 'boleta', status: 'raro' }]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(good);
    expect(out[1]).toMatchObject({ id: 'v', status: 'borrador', hasPhoto: false, lines: [] });
    expect(normalizePurchaseDocs('nada')).toEqual([]);
  });

  it('foto: solo imágenes base64 bajo el tope', () => {
    expect(normalizePurchasePhoto('data:image/jpeg;base64,AAAA')).toBe('data:image/jpeg;base64,AAAA');
    expect(normalizePurchasePhoto('data:image/gif;base64,AAAA')).toBeNull();
    expect(normalizePurchasePhoto('data:image/jpeg;base64,' + 'A'.repeat(1_500_001))).toBeNull();
    expect(normalizePurchasePhoto(42)).toBeNull();
  });
});

describe('comprobantes de compra: aplicar y anular (bloque 125)', () => {
  it('ofrece el costo con IGV por producto, promediando si viene en varias líneas', () => {
    const withCost = [product('a', { costCents: 708 }), product('b'), product('k', { unit: 'kg', name: 'Arroz', costCents: 300 })];
    // Factura: líneas sin IGV. a: 6.00 × 1.18 = 7.08 (igual); b: 10.00 × 1.18 = 11.80 (sin costo antes).
    const offers = costUpdateOffers(doc(), withCost);
    expect(offers).toEqual([
      { productId: 'a', name: 'Prod a', currentCents: 708, newCents: 708, changed: false },
      { productId: 'b', name: 'Prod b', currentCents: null, newCents: 1180, changed: true },
    ]);
    // Boleta: líneas con IGV; el mismo producto en dos líneas se promedia; costo 0 (bonificación) no se ofrece.
    const b = doc({ type: 'boleta', number: 'B001-1', linesIncludeIgv: true, lines: [
      { productId: 'k', quantity: 2, unitCostCents: 400 },
      { productId: 'k', quantity: 2, unitCostCents: 300 },
      { productId: 'a', quantity: 1, unitCostCents: 0 },
      { productId: 'zz', quantity: 1, unitCostCents: 100 },
    ] });
    expect(costUpdateOffers(b, withCost)).toEqual([{ productId: 'k', name: 'Arroz', currentCents: 300, newCents: 350, changed: true }]);
    // El importe impreso manda (no se pierden los decimales del costo unitario).
    const c = doc({ lines: [{ productId: 'b', quantity: 3, unitCostCents: 254, amountCents: 763 }] });
    expect(costUpdateOffers(c, withCost)[0].newCents).toBe(Math.round((763 / 3) * 1.18));
    // La guía no trae montos.
    expect(costUpdateOffers(doc({ type: 'guia', number: 'T001-1' }), withCost)).toEqual([]);
  });

  it('textos del kardex y la bitácora', () => {
    expect(purchaseDocReference(doc())).toBe('Factura F001-123');
    expect(purchaseDocReference(doc({ number: '' }))).toBe('Factura (sin número)');
    expect(costChangeText({ name: 'Arroz', currentCents: null, newCents: 350 })).toBe(`Costo de Arroz: sin costo → ${formatPEN(350)}`);
    expect(costChangeText({ name: 'Arroz', currentCents: 300, newCents: 350 })).toBe(`Costo de Arroz: ${formatPEN(300)} → ${formatPEN(350)}`);
    expect(purchaseVoidNote(doc(), '  mal registrado ')).toBe('Anulación de Factura F001-123 · mal registrado');
  });

  it('solo se anula un aplicado y con motivo', () => {
    expect(voidPurchaseProblem({ status: 'borrador' }, 'x')).toContain('se descarta');
    expect(voidPurchaseProblem({ status: 'anulado' }, 'x')).toContain('ya está anulado');
    expect(voidPurchaseProblem({ status: 'aplicado' }, '  ')).toContain('motivo');
    expect(voidPurchaseProblem({ status: 'aplicado' }, 'x'.repeat(201))).toContain('200');
    expect(voidPurchaseProblem({ status: 'aplicado' }, 'Era de otra tienda')).toBeNull();
  });
});

describe('bloque 257: copia chica de la foto para la IA', async () => {
  const { AI_IMAGE_MAX_PX, needsAiShrink } = await import('./purchaseDocs');
  it('achica solo lo que pasa de 1280 px o no es JPG', () => {
    expect(AI_IMAGE_MAX_PX).toBe(1280);
    expect(needsAiShrink(1600, 1200, 'image/jpeg')).toBe(true);
    expect(needsAiShrink(960, 1280, 'image/jpeg')).toBe(false);
    expect(needsAiShrink(800, 600, 'image/png')).toBe(true);
  });
});
