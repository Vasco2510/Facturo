import { describe, expect, it } from 'vitest';
import {
  confirmField,
  currentField,
  editField,
  guidedItems,
  guidedPage,
  guidedProgress,
  isSummary,
  itemReady,
  itemSummary,
  itemToLine,
  moveStep,
  type GuidedItem,
} from './guidedIntake';
import { formatPEN } from './money';
import type { InvoiceRead } from './invoiceCosts';
import type { Product } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id, barcode: `77500000000${id.padStart(2, '0')}`, name, priceCents: 300, stock: 10, unit: 'und', active: true, minStock: 0, ...extra,
});
const products = [prod('1', 'Galleta Kris 350 g'), prod('2', 'Gaseosa Inca Kola 500 ml')];

// Como la factura de cynkat: «0.15» en cajas de 30 = 15 unidades; y una caja de 12 de gaseosa.
const INV: InvoiceRead = {
  supplierName: 'CYNKAT S.A.C.',
  pricesIncludeIgv: true,
  lines: [
    { description: 'GALLETA KRIS GR 350 RDZ', quantity: 0.15, quantityText: '0.15', unitLabel: 'CAX30', unitValueCents: 3678, amountCents: 1839 },
    { description: 'GASEOSA INCA KOLA 500ML X12', quantity: 1, unitLabel: 'PQ', amountCents: 1800 },
    { description: 'PRODUCTO RARO SIN CATALOGO', quantity: 2, unitLabel: 'UND', amountCents: 500 },
  ],
  via: 'IA (prueba)',
};

const ok = (r: { item: GuidedItem } | { error: string }) => {
  if ('error' in r) throw new Error(r.error);
  return r.item;
};

describe('bloque 258: pasar la factura al inventario paso a paso', () => {
  const items = guidedItems(INV, products);

  it('propone cada dato: «0.15» en CAX30 = 15 unidades, «X12» = 12 por paquete', () => {
    const [kris, cola, raro] = items;
    expect(kris.read).toMatchObject({ description: 'GALLETA KRIS GR 350 RDZ', quantity: '0.15', unit: 'CAX30' });
    expect(kris.fields.map((f) => [f.id, f.value])).toEqual([['producto', '1'], ['unidades_caja', '30'], ['cantidad', '15'], ['costo', '1.23']]);
    expect(kris.fields[2].note).toContain('0 cajas y 15');
    expect(cola.fields.map((f) => f.value)).toEqual(['2', '12', '12', '1.50']);
    expect(raro.fields[0].value).toBe('');
    expect(raro.fields[0].note).toContain('No se encontró');
  });

  it('check verde confirma y avanza; el lápiz corrige y recalcula lo que depende', () => {
    let cola = items[1];
    expect(currentField(cola)?.id).toBe('producto');
    cola = ok(confirmField(cola, 'producto', products));
    expect(currentField(cola)?.id).toBe('unidades_caja');
    // El proveedor manda paquetes de 6, no de 12: las unidades y el costo se vuelven a proponer.
    cola = ok(editField(cola, 'unidades_caja', '6', products));
    expect(cola.fields[2]).toMatchObject({ value: '6', status: 'sugerido' });
    expect(cola.fields[3].value).toBe('3.00');
    cola = ok(confirmField(cola, 'cantidad', products));
    cola = ok(confirmField(cola, 'costo', products));
    expect(isSummary(cola)).toBe(true);
    expect(itemReady(cola)).toBe(true);
    expect(itemSummary(cola, products).map((s) => [s.value, s.status])).toEqual([
      ['Gaseosa Inca Kola 500 ml', 'confirmado'],
      ['6', 'editado'],
      ['6', 'confirmado'],
      [formatPEN(300), 'confirmado'],
    ]);
    expect(itemToLine(cola, products)).toEqual({ line: { productId: '2', name: 'Gaseosa Inca Kola 500 ml', unit: 'und', quantity: '6', unitCost: '3.00', amount: '18.00' } });
  });

  it('las flechas van y vuelven; no se registra sin revisar todo ni sin producto', () => {
    const raro = items[2];
    expect(moveStep(raro, -1).step).toBe(0);
    expect(moveStep(moveStep(raro, 1), 1).step).toBe(2);
    expect(confirmField(raro, 'producto', products)).toEqual({ error: 'Elige el producto de tu catálogo' });
    expect(itemToLine(raro, products)).toEqual({ error: 'Confirma o corrige cada dato antes de registrarlo' });
    expect(editField(raro, 'cantidad', '0', products)).toMatchObject({ error: expect.stringContaining('más de 0') });
    expect(editField(raro, 'costo', 'abc', products)).toMatchObject({ error: expect.stringContaining('soles') });
  });

  it('se muestran 2 productos a la vez y se cuenta el avance', () => {
    expect(guidedPage(items, 0).items.map((i) => i.index)).toEqual([0, 1]);
    expect(guidedPage(items, 5)).toMatchObject({ page: 1, pages: 2 });
    expect(guidedPage(items, 1).items.map((i) => i.index)).toEqual([2]);
    const done = items.map((i, n) => ({ ...i, state: n === 0 ? ('registrado' as const) : n === 2 ? ('omitido' as const) : i.state }));
    expect(guidedProgress(done)).toEqual({ registered: 1, skipped: 1, pending: 1 });
  });
});
