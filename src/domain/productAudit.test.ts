import { describe, expect, it } from 'vitest';
import {
  auditLines,
  auditOnCreate,
  auditOnUpdate,
  backfillAudit,
  cleanAudit,
  productHistory,
  productRegistry,
  registryByUser,
  registryToCsv,
  registryUsers,
} from './productAudit';
import type { Product } from './types';
import type { ActivityRecord } from './activity';

const prod = (id: string, over: Partial<Product> = {}): Product => ({
  id, barcode: `775000000${id}`, name: `Producto ${id}`, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...over,
});
const day = (iso: string) => iso.slice(0, 10);
const time = (iso: string) => iso.slice(11, 16);

describe('cleanAudit', () => {
  it('se queda con lo válido y descarta lo raro', () => {
    expect(cleanAudit(null)).toBeUndefined();
    expect(cleanAudit({ createdAt: 'ayer', createdBy: '', createdVia: 'magia' })).toBeUndefined();
    expect(cleanAudit({ createdAt: '2026-12-21T10:00:00.000Z', createdBy: ' Ana ', createdVia: 'voz', updatedBy: 7 }))
      .toEqual({ createdAt: '2026-12-21T10:00:00.000Z', createdBy: 'Ana', createdVia: 'voz' });
  });
});

describe('alta y cambio', () => {
  it('el cambio conserva quién lo creó', () => {
    const a = auditOnCreate('Ana', '2026-12-21T10:00:00.000Z', 'voz');
    expect(auditOnUpdate(a, 'Luis', '2026-12-22T09:05:00.000Z')).toEqual({ ...a, updatedAt: '2026-12-22T09:05:00.000Z', updatedBy: 'Luis' });
    expect(auditOnCreate('Ana', '2026-12-21T10:00:00.000Z').createdVia).toBe('formulario');
  });

  it('texto para la ficha, y «sin dato» para los de antes', () => {
    const a = auditOnUpdate(auditOnCreate('Ana', '2026-12-21T10:30:00.000Z', 'voz'), 'Luis', '2026-12-22T09:05:00.000Z');
    expect(auditLines(a, { dayOf: day, timeOf: time })).toEqual([
      'Registrado por Ana el 21/12/2026 a las 10:30, por voz',
      'Último cambio: Luis, el 22/12/2026 a las 09:05',
    ]);
    expect(auditLines(undefined)[0]).toMatch(/sin dato/);
  });
});

describe('backfillAudit (migración)', () => {
  it('recupera quién y cuándo de la nota «Creó …»; si no hay nota, no inventa', () => {
    const activity: ActivityRecord[] = [
      { id: 'a1', at: '2026-12-01T12:00:00.000Z', user: 'Ana', kind: 'producto', detail: 'Creó Producto 1 (código 7750000001, S/ 1.00)' },
      { id: 'a2', at: '2026-12-02T12:00:00.000Z', user: 'Luis', kind: 'producto', detail: 'Cambió el precio de Producto 2' },
    ];
    const [one, two] = backfillAudit([prod('1'), prod('2')], activity);
    expect(one.audit).toEqual({ createdAt: '2026-12-01T12:00:00.000Z', createdBy: 'Ana' });
    expect(two.audit).toBeUndefined();
    expect('audit' in two).toBe(false);
  });

  it('no pisa lo que ya tenía', () => {
    const a = auditOnCreate('Mía', '2026-12-10T00:00:00.000Z', 'caja');
    expect(backfillAudit([prod('1', { audit: a })], [{ id: 'x', at: '2026-12-01T00:00:00.000Z', user: 'Ana', kind: 'producto', detail: 'Creó Producto 1 (código 7750000001, S/ 1.00)' }])[0].audit).toEqual(a);
  });
});

describe('Registros de productos', () => {
  const products = [
    prod('1', { audit: auditOnCreate('Ana', '2026-12-20T10:00:00.000Z', 'voz') }),
    prod('2', { audit: auditOnUpdate(auditOnCreate('Luis', '2026-12-21T11:00:00.000Z', 'plantilla'), 'Ana', '2026-12-22T08:00:00.000Z') }),
    prod('3'),
  ];

  it('lo más nuevo primero, sin dato al final; filtros por persona, vía y fechas', () => {
    expect(productRegistry(products, {}, day).map((r) => r.product.id)).toEqual(['2', '1', '3']);
    expect(productRegistry(products, { user: 'Ana' }, day).map((r) => r.product.id)).toEqual(['1']);
    expect(productRegistry(products, { user: 'Ana', includeEdits: true }, day).map((r) => `${r.product.id}:${r.action}`)).toEqual(['2:cambio', '1:registro']);
    expect(productRegistry(products, { via: 'plantilla' }, day).map((r) => r.product.id)).toEqual(['2']);
    expect(productRegistry(products, { via: 'sin-dato' }, day).map((r) => r.product.id)).toEqual(['3']);
    expect(productRegistry(products, { from: '2026-12-21', to: '2026-12-21' }, day).map((r) => r.product.id)).toEqual(['2']);
  });

  it('resumen por persona y lista de personas', () => {
    expect(registryByUser(products)).toEqual([{ user: 'Ana', count: 1 }, { user: 'Luis', count: 1 }, { user: 'sin dato', count: 1 }]);
    expect(registryUsers(products)).toEqual(['Ana', 'Luis']);
  });

  it('CSV con BOM, separador ; y una fila por registro', () => {
    const csv = registryToCsv(productRegistry(products, {}, day), { dayOf: day, timeOf: time });
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(lines[0]).toBe('fecha;hora;accion;persona;via;codigo;producto;precio;activo');
    expect(lines[1]).toContain('2026-12-21;11:00;registró;Luis;plantilla de bodega;7750000002;Producto 2');
    expect(lines[3]).toContain(';;registró;sin dato;sin dato;');
  });

  it('historial de una ficha: alta, notas que lo nombran y cambios de precio', () => {
    const p = products[0];
    const h = productHistory(p, [{ id: 'c', productId: '1', oldPriceCents: 100, newPriceCents: 120, user: 'Luis', createdAt: '2026-12-21T09:00:00.000Z' }], [
      { at: '2026-12-21T09:30:00.000Z', user: 'Ana', detail: 'Puso la foto de "Producto 1"' },
      { at: '2026-12-21T09:40:00.000Z', user: 'Ana', detail: 'Puso la foto de "Producto 10"' },
    ]);
    expect(h.map((e) => e.text)).toEqual(['Puso la foto de "Producto 1"', expect.stringMatching(/^Precio: /), 'Registró el producto (por voz)']);
  });
});
