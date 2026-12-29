import { describe, expect, it } from 'vitest';
import { guidedItems, pickSuggestion, resumeGuided, type GuidedItem } from './guidedIntake';
import type { InvoiceRead } from './invoiceCosts';
import {
  cleanIntake,
  descriptionKey,
  inboxPending,
  inboxState,
  intakeMemory,
  markIntakeLine,
  newIntake,
  rememberedProduct,
  type PurchaseIntake,
} from './invoiceInbox';
import { suggestProducts, suggestWords, wordScore } from './invoiceSuggest';
import { cleanPurchaseDoc, type PurchaseDoc } from './purchaseDocs';
import type { Product } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id, barcode: `77500000000${id.padStart(2, '0')}`, name, priceCents: 300, stock: 10, unit: 'und', active: true, minStock: 0, ...extra,
});

const CATALOG = [
  prod('1', 'Galleta Soda Field', { content: '34 g', brand: 'Field' }),
  prod('2', 'Cerveza Pilsen Callao', { content: '630 ml' }),
  prod('3', 'Cerveza Pilsen Callao', { content: '355 ml', barcode: '7750182000013' }),
  prod('4', 'Gaseosa Inca Kola', { content: '500 ml' }),
  prod('5', 'Aceite Primor', { content: '1 l', brand: 'Primor' }),
  prod('6', 'Detergente Bolívar', { content: '800 g' }),
];

const RUC = '20100000009';

const read = (lines: InvoiceRead['lines'], extra: Partial<InvoiceRead> = {}): InvoiceRead => ({ supplierName: 'Distribuidora SAC', supplierRuc: RUC, pricesIncludeIgv: true, lines, via: 'IA (prueba)', ...extra });

const doc = (over: Partial<PurchaseDoc> = {}): PurchaseDoc => ({
  id: 'd1', type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-1', issuedOn: '2026-12-20', condition: 'contado',
  baseCents: 0, igvCents: 0, totalCents: 0, linesIncludeIgv: true, lines: [], hasPhoto: true, status: 'borrador',
  createdAt: '2026-12-20T10:00:00Z', createdBy: 'Dueña', updatedAt: '2026-12-20T10:00:00Z', ...over,
});

describe('suggestProducts: nombre de la factura ↔ catálogo', () => {
  it('expande abreviaturas y no cuenta números, tamaños ni palabras de empaque', () => {
    expect(suggestWords('GALL SODA FIELD 6X34G PQ')).toEqual(['galleta', 'soda', 'field']);
    expect(suggestWords('CERV PILSEN 630ML X12')).toEqual(['cerveza', 'pilsen']);
    expect(wordScore('GALL SODA FIELD 6X34G', CATALOG[0])).toBeGreaterThan(0.8);
  });

  it('propone el del mismo tamaño y descarta el de otra presentación', () => {
    const s = suggestProducts('CERV PILSEN CALLAO 630ML X12', CATALOG);
    expect(s[0].productId).toBe('2');
    expect(s[0].reasons).toContain('mismo tamaño (630 ml)');
    expect(s.map((x) => x.productId)).not.toContain('3');
  });

  it('un comienzo de palabra también cuenta («PILS» → pilsen) y la marca suma', () => {
    const s = suggestProducts('ACEI PRIMOR 1LT', CATALOG);
    expect(s[0].productId).toBe('5');
    expect(s[0].reasons).toContain('marca Primor');
    expect(suggestProducts('CERV PILS 355', CATALOG).map((x) => x.productId)).toContain('3');
  });

  it('nada parecido = nada propuesto', () => {
    expect(suggestProducts('FLETE Y DESPACHO', CATALOG)).toEqual([]);
  });

  it('el código de barras, el código del proveedor y lo elegido antes van primero', () => {
    expect(suggestProducts('LO QUE SEA', CATALOG, { code: '7750182000013' })[0]).toMatchObject({ productId: '3', score: 1 });
    const codes = new Map([[`${RUC}|AB-12`, '6']]);
    expect(suggestProducts('DETERG X 800', CATALOG, { code: 'ab-12'.toUpperCase(), supplierRuc: RUC, supplierCodes: codes })[0].productId).toBe('6');
    const memory = intakeMemory([doc({ intake: { read: read([{ description: 'KOLA AMARILLA 1/2', quantity: 1 }]), at: '2026-12-20T10:00:00Z', done: [{ index: 0, state: 'registrado', productId: '4' }] } })]);
    const s = suggestProducts('Kola amarilla 1/2', CATALOG, { memory, supplier: RUC });
    expect(s[0]).toMatchObject({ productId: '4', reasons: ['lo elegiste antes con este proveedor'] });
  });
});

describe('almacén de facturas: lectura guardada, estado y memoria', () => {
  const r = read([{ description: 'GALL SODA FIELD 6X34G', quantity: 2, unitLabel: 'PQ', packUnits: 6, amountCents: 1200 }, { description: 'FLETE', quantity: 1, amountCents: 500 }]);

  it('cleanIntake es estricta: forma, índices y fecha', () => {
    const ok = cleanIntake({ read: r, at: '2026-12-20T10:00:00Z', done: [{ index: 1, state: 'omitido' }, { index: 0, state: 'registrado', productId: '1' }] });
    expect(ok?.done.map((d) => d.index)).toEqual([0, 1]);
    expect(cleanIntake({ read: r, at: '2026-12-20T10:00:00Z', done: [{ index: 5, state: 'omitido' }] })).toBeNull();
    expect(cleanIntake({ read: r, at: '2026-12-20T10:00:00Z', done: [{ index: 0, state: 'otro' }] })).toBeNull();
    expect(cleanIntake({ read: { ...r, lines: [] }, at: '2026-12-20T10:00:00Z', done: [] })).toBeNull();
    expect(cleanIntake({ read: r, at: 'ayer', done: [] })).toBeNull();
    // Textos largos se recortan; un RUC raro se descarta.
    const long = cleanIntake({ read: { ...r, supplierRuc: '123', lines: [{ description: 'x'.repeat(900), quantity: 1 }] }, at: '2026-12-20T10:00:00Z', done: [] });
    expect(long?.read.lines[0].description.length).toBe(200);
    expect(long?.read.supplierRuc).toBeUndefined();
  });

  it('cleanPurchaseDoc guarda la lectura y rechaza una rota; un comprobante viejo sin lectura sigue igual', () => {
    const c = cleanPurchaseDoc({ type: 'factura', intake: newIntake(r, '2026-12-20T10:00:00Z') });
    expect('doc' in c && c.doc.intake?.read.lines.length).toBe(2);
    expect(cleanPurchaseDoc({ type: 'factura', intake: { read: r, at: 'x', done: [] } as PurchaseIntake })).toEqual({ error: 'La lectura guardada de la factura no tiene la forma esperada' });
    const old = cleanPurchaseDoc({ type: 'factura' });
    expect('doc' in old && 'intake' in old.doc).toBe(false);
    expect(inboxState(doc()).status).toBe('borrador');
  });

  it('estado: por procesar → en proceso (n de m) → listo → en inventario', () => {
    let intake = newIntake(r, '2026-12-20T10:00:00Z');
    expect(inboxState(doc({ intake }))).toMatchObject({ status: 'por-procesar', label: 'Por procesar (2 líneas)' });
    intake = markIntakeLine(intake, 0, 'registrado', '1');
    expect(inboxState(doc({ intake, lines: [{ productId: '1', quantity: 12, unitCostCents: 100 }] })).label).toBe('En proceso (1 de 2)');
    intake = markIntakeLine(intake, 1, 'omitido');
    expect(inboxState(doc({ intake })).status).toBe('listo');
    expect(inboxState(doc({ intake, status: 'aplicado' })).label).toBe('En inventario');
    expect(markIntakeLine(intake, 1, null).done).toEqual([{ index: 0, state: 'registrado', productId: '1' }]);
    expect(inboxPending([doc({ intake: newIntake(r, '2026-12-20T10:00:00Z') }), doc({ intake }), doc()])).toBe(1);
  });

  it('memoria: por proveedor manda; la descripción sola solo si siempre fue el mismo producto; anulados no cuentan', () => {
    const one = (id: string, supplierRuc: string, productId: string, status: PurchaseDoc['status'] = 'borrador') =>
      doc({ id, status, updatedAt: `2026-12-2${id}T10:00:00Z`, intake: { read: read([{ description: 'Gall. Soda  Field', quantity: 1 }], { supplierRuc }), at: '2026-12-20T10:00:00Z', done: [{ index: 0, state: 'registrado', productId }] } });
    expect(descriptionKey('Gall. Soda  Field')).toBe('gall soda field');
    const m = intakeMemory([one('1', RUC, '1'), one('2', '20999999999', '4'), one('3', '20888888888', '6', 'anulado')]);
    expect(rememberedProduct(m, RUC, 'GALL SODA FIELD')).toEqual({ productId: '1', sameSupplier: true });
    expect(rememberedProduct(m, '20999999999', 'gall soda field')?.productId).toBe('4');
    // Dos productos distintos para la misma descripción: sin proveedor conocido no se adivina.
    expect(rememberedProduct(m, '20777777777', 'gall soda field')).toBeNull();
    expect(rememberedProduct(intakeMemory([one('1', RUC, '1')]), '20777777777', 'gall soda field')).toEqual({ productId: '1', sameSupplier: false });
    // Un producto que ya no existe no se recuerda.
    expect(rememberedProduct(intakeMemory([one('1', RUC, 'borrado')], new Set(['1'])), RUC, 'gall soda field')).toBeNull();
  });
});

describe('códigos del proveedor aprendidos al confirmar (bloque 253, parte 2)', () => {
  const confirmed = (id: string, updatedAt: string, code: string, productId: string, status: PurchaseDoc['status'] = 'borrador', supplierRuc = RUC) =>
    doc({ id, status, updatedAt, intake: { read: read([{ description: 'KOLA AMAR 500', code, quantity: 1 }], { supplierRuc }), at: updatedAt, done: [{ index: 0, state: 'registrado', productId }] } });

  it('RUC + código → producto; la confirmación más reciente corrige; anulados y códigos de barras no cuentan', () => {
    const m = intakeMemory([
      confirmed('1', '2026-12-20T10:00:00Z', 'ik-500', '1'),
      confirmed('2', '2026-12-21T10:00:00Z', 'IK-500', '4'),
      confirmed('3', '2026-12-22T10:00:00Z', 'DT-800', '6', 'anulado'),
      confirmed('4', '2026-12-22T10:00:00Z', '7750182000013', '3'),
    ]);
    expect([...m.supplierCodes]).toEqual([[`${RUC}|IK-500`, '4']]);
    expect(intakeMemory([confirmed('1', '2026-12-20T10:00:00Z', 'IK-500', 'borrado')], new Set(['4'])).supplierCodes.size).toBe(0);
  });

  it('la próxima factura del mismo proveedor une sola la línea por su código, aunque el nombre cambie', () => {
    const memory = intakeMemory([confirmed('1', '2026-12-20T10:00:00Z', 'IK-500', '4')]);
    const next = read([{ description: 'GASEOSA AMARILLA PET', code: 'ik-500', quantity: 12 }]);
    const [item] = guidedItems(next, CATALOG, { memory, supplierCodes: memory.supplierCodes });
    const producto = (it: GuidedItem) => it.fields.find((f) => f.id === 'producto')!.value;
    expect(producto(item)).toBe('4');
    expect(item.fields.find((f) => f.id === 'producto')!.note).toMatch(/ya asociado/);
    // Otro proveedor con el mismo código no se une por código.
    const other = guidedItems(read([{ description: 'GASEOSA AMARILLA PET', code: 'IK-500', quantity: 12 }], { supplierRuc: '20999999999' }), CATALOG, { supplierCodes: memory.supplierCodes });
    expect(producto(other[0])).not.toBe('4');
  });
});

describe('paso a paso con memoria, sugerencias y retomar', () => {
  const ok = (x: { item: GuidedItem } | { error: string }) => {
    if ('error' in x) throw new Error(x.error);
    return x.item;
  };
  const inv = read([
    { description: 'KOLA AMARILLA 1/2', quantity: 1, unitLabel: 'PQ', packUnits: 12, amountCents: 1800 },
    { description: 'GALL SODA FIELD 6X34G', quantity: 2, unitLabel: 'PQ', packUnits: 6, amountCents: 1200 },
    { description: 'FLETE', quantity: 1, amountCents: 500 },
  ]);

  it('lo elegido antes llena el producto y cada línea trae sus sugerencias', () => {
    const memory = intakeMemory([doc({ intake: { read: read([{ description: 'KOLA AMARILLA 1/2', quantity: 1 }]), at: '2026-12-20T10:00:00Z', done: [{ index: 0, state: 'registrado', productId: '4' }] } })]);
    const items = guidedItems(inv, CATALOG, { memory });
    expect(items[0].fields[0]).toMatchObject({ value: '4', note: 'Lo elegiste antes para esta descripción de este proveedor' });
    expect(items[1].suggestions[0].productId).toBe('1');
    expect(items[2].suggestions).toEqual([]);
    const picked = ok(pickSuggestion(items[1], '1', CATALOG));
    expect(picked.fields[0]).toMatchObject({ value: '1' });
    expect(picked.step).toBe(1);
  });

  it('retoma lo registrado con la cantidad y el costo guardados; lo agregado en la plantilla no se pierde', () => {
    const items = guidedItems(inv, CATALOG);
    const done = [{ index: 1, state: 'registrado' as const, productId: '1' }, { index: 2, state: 'omitido' as const }];
    const saved = [
      { productId: '1', name: 'Galleta Soda Field 34 g', unit: 'und' as const, quantity: '12', unitCost: '0.90', amount: '10.80' },
      { productId: '6', name: 'Detergente Bolívar 800 g', unit: 'und' as const, quantity: '1', unitCost: '5.00', amount: '5.00' },
    ];
    const r = resumeGuided(items, done, saved);
    expect(r.items.map((i) => i.state)).toEqual(['revisando', 'registrado', 'omitido']);
    expect(r.items[1].fields.map((f) => f.value)).toEqual(['1', '6', '12', '0.90']);
    expect(r.lines.get(1)?.amount).toBe('10.80');
    expect(r.extra.map((l) => l.productId)).toEqual(['6']);
    // Si el producto ya no está en el borrador, la línea vuelve a revisarse.
    expect(resumeGuided(items, done, []).items[1].state).toBe('revisando');
  });
});
