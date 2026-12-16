import { describe, expect, it } from 'vitest';
import { BOM } from './csv';
import { priceChangePct, priceChangeReport, priceChangesToCsv, priceChangeSummary } from './priceChanges';
import type { PriceChange, Product } from './types';

const prod = (id: string, name: string): Product => ({ id, barcode: 'c' + id, name, priceCents: 0, stock: 0, minStock: 0, unit: 'und', active: true });
const ch = (id: string, productId: string, oldPriceCents: number, newPriceCents: number, createdAt: string, user = 'Admin'): PriceChange => ({ id, productId, oldPriceCents, newPriceCents, user, createdAt });
const day = (iso: string) => iso.slice(0, 10);
const time = (iso: string) => iso.slice(11, 16);

const products = [prod('a', 'Arroz'), prod('b', 'Leche')];
const changes = [
  ch('1', 'a', 400, 450, '2026-12-10T09:00:00Z'),
  ch('2', 'b', 380, 360, '2026-12-12T15:30:00Z', 'Ana'),
  ch('3', 'a', 450, 450, '2026-12-13T10:00:00Z'), // no cambió
  ch('4', 'a', 450, 480, '2026-12-15T08:15:00Z', 'Admin (programado)'),
  ch('5', 'x', 0, 100, '2026-12-14T08:00:00Z'), // producto borrado, sin precio anterior
  ch('6', 'b', 360, 370, '2026-12-17T08:00:00Z'), // fuera del rango
];

describe('reporte de cambios de precio', () => {
  it('calcula el % de cambio con un decimal', () => {
    expect(priceChangePct(400, 450)).toBe(12.5);
    expect(priceChangePct(380, 360)).toBe(-5.3);
    expect(priceChangePct(0, 100)).toBeNull();
  });

  it('filtra por período y producto, del más nuevo al más viejo', () => {
    const rows = priceChangeReport(changes, products, { from: '2026-12-10', to: '2026-12-16' }, day);
    expect(rows.map((r) => r.id)).toEqual(['4', '5', '2', '1']);
    expect(rows[1]).toMatchObject({ name: 'Producto borrado', barcode: '', changePct: null });
    expect(priceChangeReport(changes, products, { from: '2026-12-10', to: '2026-12-16', productId: 'a' }, day).map((r) => r.id)).toEqual(['4', '1']);
    expect(priceChangeReport(changes, products, { from: '2026-12-11', to: '2026-12-12' }, day).map((r) => r.id)).toEqual(['2']);
    expect(priceChangeSummary(rows)).toEqual({ count: 4, ups: 3, downs: 1, products: 3 });
  });

  it('exporta a CSV', () => {
    const rows = priceChangeReport(changes, products, { from: '2026-12-10', to: '2026-12-16' }, day);
    const lines = priceChangesToCsv(rows, day, time).replace(BOM, '').trim().split('\r\n');
    expect(lines[0]).toBe('fecha;hora;codigo;producto;precio_antes;precio_despues;cambio_pct;usuario');
    expect(lines[1]).toBe('2026-12-15;08:15;ca;Arroz;4.50;4.80;6.7;Admin (programado)');
    expect(lines[3]).toBe('2026-12-12;15:30;cb;Leche;3.80;3.60;-5.3;Ana');
    expect(lines[2]).toBe('2026-12-14;08:00;;Producto borrado;0.00;1.00;;Admin');
  });
});
