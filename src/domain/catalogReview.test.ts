import { describe, expect, it } from 'vitest';
import { internalEAN13 } from './barcode';
import { catalogReview, DATA_ALERT_SECTIONS, issuesByPerson, levelCounts, reviewAlert, showsDataAlert } from './catalogReview';
import type { Product } from './types';

const ok = internalEAN13(1);
const p = (id: string, extra: Partial<Product>): Product => ({
  id, barcode: internalEAN13(Number(id.replace(/\D/g, '')) + 10), name: 'P' + id, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, costCents: 50, category: 'Varios', ...extra,
});

describe('revisión del catálogo', () => {
  const bad = ok.slice(0, -1) + String((Number(ok.slice(-1)) + 1) % 10);
  const products = [
    p('1', {}),
    p('2', { costCents: undefined, category: ' ' }),
    p('3', { barcode: bad }),
    p('4', { barcode: 'INT-01', altBarcodes: ['12345'] }), // códigos internos: no se revisan
    p('5', { name: 'Arroz  Costeño' }),
    p('6', { name: 'arroz costeno' }),
    p('7', { name: 'Arroz Costeño', active: false, costCents: undefined }),
    p('8', { combo: [{ productId: '2', quantity: 1 }], costCents: undefined }),
  ];
  const r = catalogReview(products, { include: 'importante' });
  it('marca cada aviso, solo en activos', () => {
    const byId = Object.fromEntries(r.rows.map((x) => [x.product.id, x.issues]));
    expect(byId).toEqual({
      '2': ['sin-costo', 'sin-categoria'],
      '3': ['codigo'],
      '5': ['repetido'],
      '6': ['repetido'],
      '8': ['sin-costo'],
    });
    expect(r.rows.find((x) => x.product.id === '3')!.badCodes).toEqual([bad]);
    expect(r.counts).toMatchObject({ 'sin-costo': 2, 'sin-categoria': 1, codigo: 1, repetido: 2, 'sin-precio': 0, 'sin-proveedor': 0 });
  });
  it('pone primero los que tienen más avisos', () => {
    expect(r.rows[0].product.id).toBe('2');
  });
});

describe('avisos con peso (bloque 194)', () => {
  const full = (id: string, extra: Partial<Product> = {}): Product => p(id, { supplierId: 's1', brand: 'Gloria', content: '1 L', minStock: 3, name: 'Full ' + id, ...extra });

  it('lo que impide vender va primero; lo recomendado solo con «todo»', () => {
    const products = [
      full('1'),
      full('2', { priceCents: 0 }),
      full('3', { supplierId: undefined, perishable: true }),
      full('5', { costCents: undefined, minStock: 0 }),
      full('6', { combo: [{ productId: '1', quantity: 2 }], supplierId: undefined, brand: undefined, minStock: 0 }),
    ];
    const all = catalogReview(products);
    const byId = Object.fromEntries(all.rows.map((x) => [x.product.id, x.issues]));
    expect(byId['1']).toBeUndefined();
    expect(byId['2']).toEqual(['sin-precio']);
    expect(byId['3']).toEqual(['sin-proveedor', 'sin-vida-util']);
    expect(byId['5']).toEqual(['sin-costo', 'sin-minimo']);
    expect(byId['6']).toBeUndefined(); // un combo no necesita proveedor, marca ni mínimo
    expect(all.rows.map((x) => x.level)).toEqual([...all.rows.map((x) => x.level)].sort((a, b) => ['impide', 'reportes', 'recomendado'].indexOf(a) - ['impide', 'reportes', 'recomendado'].indexOf(b)));
    expect(all.rows[0].level).toBe('impide');
    expect(levelCounts(all.rows)).toEqual({ impide: 1, reportes: 1, recomendado: 1 });
    expect(catalogReview(products, { include: 'importante' }).rows.map((x) => x.product.id)).not.toContain('3');
  });

  it('el de la plantilla que sigue con su código interno: falta su código (impide encontrarlo al escanear)', async () => {
    const { TEMPLATE_NOTE_PREFIX } = await import('./productRegister');
    const t = full('7', { note: `${TEMPLATE_NOTE_PREFIX} Arroz`, barcode: internalEAN13(7000) });
    expect(catalogReview([t]).rows[0]).toMatchObject({ issues: ['codigo-pendiente'], level: 'impide' });
  });

  it('aviso al entrar solo con lo importante, y quién los registró', () => {
    expect(reviewAlert([full('1')])).toBeNull();
    expect(reviewAlert([full('1', { supplierId: undefined })])).toBeNull(); // solo recomendado: no molesta
    const a = reviewAlert([full('2', { priceCents: 0 }), full('5', { costCents: undefined }), full('8', { costCents: undefined, name: 'Otro' })]);
    expect(a).toEqual({ count: 3, text: '3 productos tienen datos por completar: 1 no se puede vender bien y 2 dañan tus reportes.' });
    const rows = catalogReview([
      full('2', { priceCents: 0, audit: { createdBy: 'Ana' } }),
      full('5', { costCents: undefined, audit: { createdBy: 'Luis' } }),
      full('9', { costCents: undefined, name: 'X', audit: { createdBy: 'Ana' } }),
      full('10', { supplierId: undefined, name: 'Y' }),
    ]).rows;
    expect(issuesByPerson(rows)).toEqual([
      { user: 'Ana', count: 2, urgent: 2 },
      { user: 'Luis', count: 1, urgent: 1 },
      { user: 'sin dato', count: 1, urgent: 0 },
    ]);
  });
});

describe('dónde sale el aviso de datos por completar (bloque 248)', () => {
  it('solo en las pantallas de productos de Vitrina, nunca en Equipo, Finanzas, Cuentas o Caja', () => {
    for (const s of DATA_ALERT_SECTIONS) expect(showsDataAlert(s, null, '2026-12-25'), s).toBe(true);
    for (const s of ['vender', 'productos', 'usuarios', 'respaldo', 'reportes', 'movimiento', 'apariencia', 'promociones']) expect(showsDataAlert(s, null, '2026-12-25'), s).toBe(false);
  });
  it('«Ocultar hoy» lo esconde solo ese día', () => {
    expect(showsDataAlert('registrar', '2026-12-25', '2026-12-25')).toBe(false);
    expect(showsDataAlert('registrar', '2026-12-24', '2026-12-25')).toBe(true);
  });
});
