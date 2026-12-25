import { describe, expect, it } from 'vitest';
import { cleanPurchaseDoc, linesSum, type PurchaseDoc } from './purchaseDocs';
import {
  addProductLine,
  buildPurchaseDraft,
  completeAmounts,
  emptyPurchaseForm,
  formFromDoc,
  parseQuantity,
  parseUnitCost,
  removeLine,
  setDocType,
  suggestedUnitCost,
  updateLine,
  type PurchaseForm,
} from './purchaseDraft';
import type { Product } from './types';

const product = (id: string, over: Partial<Product> = {}): Product => ({ id, barcode: `775${id}`, name: `Producto ${id}`, priceCents: 500, stock: 0, unit: 'und', active: true, minStock: 0, ...over });
const A = product('a', { costCents: 118 });
const B = product('b', { unit: 'kg' });

const built = (f: PurchaseForm) => {
  const r = buildPurchaseDraft(f);
  if ('error' in r) throw new Error(r.error);
  return r.input;
};

describe('armado del borrador de comprobante', () => {
  it('un formulario nuevo es una factura de hoy, al contado, con líneas sin IGV, y se guarda vacío', () => {
    const f = emptyPurchaseForm('2026-12-16');
    expect(f).toMatchObject({ type: 'factura', issuedOn: '2026-12-16', condition: 'contado', linesIncludeIgv: false, lines: [] });
    const input = built(f);
    expect(input).toMatchObject({ type: 'factura', baseCents: 0, igvCents: 0, totalCents: 0, lines: [] });
    expect('id' in input).toBe(false);
    expect('error' in cleanPurchaseDoc(input)).toBe(false);
    expect(emptyPurchaseForm('2026-12-16', 'boleta').linesIncludeIgv).toBe(true);
  });

  it('escanear el mismo producto suma a su línea; otro producto agrega una línea con el costo sugerido', () => {
    let f = emptyPurchaseForm('2026-12-16');
    f = addProductLine(f, A);
    f = addProductLine(f, A, 3);
    f = addProductLine(f, B, 1.5);
    expect(f.lines).toHaveLength(2);
    expect(f.lines[0]).toMatchObject({ productId: 'a', quantity: '4', unitCost: '1.00' }); // 1.18 con IGV → 1.00 sin IGV en factura
    expect(f.lines[1]).toMatchObject({ productId: 'b', unit: 'kg', quantity: '1.5', unitCost: '' });
    expect(suggestedUnitCost(A, true)).toBe('1.18');
    expect(suggestedUnitCost(B, false)).toBe('');
    // No muta el formulario anterior.
    const g = addProductLine(f, A);
    expect(f.lines[0].quantity).toBe('4');
    expect(g.lines[0].quantity).toBe('5');
  });

  it('pasa los textos a céntimos y cantidades, con coma o punto', () => {
    let f: PurchaseForm = { ...emptyPurchaseForm('2026-12-16'), id: 'd1', supplierRuc: '20100000009', supplierName: 'Distribuidora SAC', number: 'F001-7', base: '10', igv: '1,80', total: 'S/ 11.80', note: '  llegó incompleto ' };
    f = addProductLine(addProductLine(f, A, 10), B);
    f = updateLine(f, 1, { quantity: '2,5', unitCost: '0', amount: '' });
    const input = built(f);
    expect(input).toMatchObject({ id: 'd1', baseCents: 1000, igvCents: 180, totalCents: 1180, linesIncludeIgv: false, note: '  llegó incompleto ' });
    expect(input.lines).toEqual([
      { productId: 'a', quantity: 10, unitCostCents: 100 },
      { productId: 'b', quantity: 2.5, unitCostCents: 0 },
    ]);
    expect(linesSum(input.lines!)).toBe(1000);
  });

  it('un costo con más de 2 decimales calcula el importe para no perderlos; el importe escrito manda', () => {
    let f = addProductLine(emptyPurchaseForm('2026-12-16'), A, 12);
    f = updateLine(f, 0, { unitCost: '2.5423' });
    expect(built(f).lines![0]).toEqual({ productId: 'a', quantity: 12, unitCostCents: 254, amountCents: 3051 });
    f = updateLine(f, 0, { amount: '30.50' });
    expect(built(f).lines![0]).toEqual({ productId: 'a', quantity: 12, unitCostCents: 254, amountCents: 3050 });
    expect(parseUnitCost('2.54231')).toBeNull();
    expect(parseUnitCost('1,5')).toBe(150);
  });

  it('avisa lo mal escrito con la línea, y no guarda cantidades en cero', () => {
    const f = addProductLine(emptyPurchaseForm('2026-12-16'), A);
    expect(buildPurchaseDraft({ ...f, total: '11.8.0' })).toEqual({ error: 'Total: «11.8.0» no es un monto (ej. 118.00)' });
    expect(buildPurchaseDraft(updateLine(f, 0, { quantity: '0' }))).toEqual({ error: 'Línea 1 (Producto a): la cantidad debe ser un número mayor que cero' });
    expect(buildPurchaseDraft(updateLine(f, 0, { unitCost: 'uno' }))).toMatchObject({ error: expect.stringContaining('Línea 1 (Producto a): el costo') });
    expect(buildPurchaseDraft(updateLine(f, 0, { amount: '-3' }))).toMatchObject({ error: expect.stringContaining('el importe «-3»') });
    expect(parseQuantity('abc')).toBeNull();
    expect(removeLine(f, 0).lines).toEqual([]);
    expect(updateLine(f, 5, { quantity: '2' })).toBe(f);
  });

  it('el vencimiento solo va a crédito; cambiar el tipo cambia si las líneas llevan IGV', () => {
    const f = { ...emptyPurchaseForm('2026-12-16'), dueOn: '2027-01-15' };
    expect('dueOn' in built(f)).toBe(false);
    expect(built({ ...f, condition: 'credito' }).dueOn).toBe('2027-01-15');
    expect(setDocType(f, 'boleta')).toMatchObject({ type: 'boleta', linesIncludeIgv: true });
    expect(setDocType(f, 'factura').linesIncludeIgv).toBe(false);
  });

  it('completa IGV y total desde la base, o separa la base desde el total, sin pisar lo escrito', () => {
    const f = emptyPurchaseForm('2026-12-16');
    expect(completeAmounts({ ...f, base: '100' })).toMatchObject({ igv: '18.00', total: '118.00' });
    expect(completeAmounts({ ...f, total: '118' })).toMatchObject({ base: '100.00', igv: '18.00' });
    expect(completeAmounts({ ...f, base: '100', total: '110' })).toMatchObject({ igv: '10.00', total: '110' });
    expect(completeAmounts({ ...f, base: '100', igv: '0' })).toMatchObject({ igv: '0', total: '100.00' });
    expect(completeAmounts(f)).toBe(f);
  });

  it('un borrador guardado vuelve al formulario igual (ida y vuelta)', () => {
    let f: PurchaseForm = { ...emptyPurchaseForm('2026-12-15'), id: 'd1', supplierRuc: '20100000009', supplierName: 'Distribuidora SAC', supplierId: 's1', number: 'F001-7', condition: 'credito', dueOn: '2027-01-15', base: '10.00', igv: '1.80', total: '11.80', note: 'ok' };
    f = updateLine(addProductLine(f, A, 12), 0, { unitCost: '0.8333', amount: '10.00' });
    const input = built(f);
    const doc: PurchaseDoc = { ...(cleanPurchaseDoc(input) as { doc: Omit<PurchaseDoc, 'id' | 'hasPhoto' | 'status' | 'createdAt' | 'createdBy' | 'updatedAt'> }).doc, id: 'd1', hasPhoto: true, status: 'borrador', createdAt: '', createdBy: 'Ana', updatedAt: '' };
    const back = formFromDoc(doc, [A]);
    expect(back).toMatchObject({ id: 'd1', supplierId: 's1', number: 'F001-7', condition: 'credito', dueOn: '2027-01-15', base: '10.00', igv: '1.80', total: '11.80', note: 'ok' });
    // El costo con 4 decimales se guarda al céntimo; el importe impreso conserva el valor exacto.
    expect(back.lines).toEqual([{ productId: 'a', name: 'Producto a', unit: 'und', quantity: '12', unitCost: '0.83', amount: '10.00' }]);
    expect(built(back).lines).toEqual(input.lines);
    expect(formFromDoc({ ...doc, lines: [{ productId: 'x', quantity: 1, unitCostCents: 0 }] }, []).lines[0].name).toBe('(producto que ya no existe)');
  });
});
