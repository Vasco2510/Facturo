import { describe, expect, it } from 'vitest';
import { agoText, compareWithMarket, diffText, marketReport, marketSummary, pricesByCode } from './marketCompare';
import { cleanMarketPrice, marketPriceFromRow, mergeLatest, readMarketFile, type MarketPrice } from './marketPrices';
import type { Product } from './types';

/** formatPEN separa «S/» del número con un espacio duro. */
const nb = (t: string) => t.replace(/S\/ /g, 'S/\u00a0');
const NOW = new Date('2026-12-23T17:00:00Z'); // 12:00 en Lima
const mp = (store: MarketPrice['store'], barcode: string, priceCents: number, at = '2026-12-20T15:00:00.000Z', extra: Partial<MarketPrice> = {}): MarketPrice => ({
  store, barcode, name: 'X', priceCents, regularCents: priceCents, offer: false, available: true, url: '', at, match: 'codigo', ...extra,
});
const product = (barcode: string, priceCents: number, extra: Partial<Product> = {}) =>
  ({ id: barcode, barcode, name: `P${barcode}`, priceCents, stock: 1, unit: 'und', active: true, minStock: 0, ...extra }) as Product;

describe('comparar un producto', () => {
  it('línea «Plaza Vea S/ 4.90 · Tottus S/ 5.10 (hace 3 días)», promedio y diferencia', () => {
    const byCode = pricesByCode([mp('tottus', '7750182002363', 510), mp('plazavea', '7750182002363', 490)]);
    const c = compareWithMarket(product('7750182002363', 500), byCode, NOW)!;
    expect(c.line).toBe(nb('Plaza Vea S/ 4.90 · Tottus S/ 5.10 (hace 3 días)'));
    expect(c).toMatchObject({ minCents: 490, maxCents: 510, avgCents: 500, diffPct: 0, alert: null, byName: false });
    expect(diffText(c)).toBe('igual al promedio del mercado');
  });

  it('alerta desde 15 % por encima o por debajo; la oferta se nota y lo leído por nombre queda marcado', () => {
    const byCode = pricesByCode([mp('plazavea', '1111111111111', 400, undefined, { offer: true, regularCents: 450 }), mp('tottus', '1111111111111', 400, undefined, { match: 'nombre', score: 0.8 })]);
    const caro = compareWithMarket(product('1111111111111', 460), byCode, NOW)!;
    expect(caro).toMatchObject({ diffPct: 15, alert: 'caro', byName: true });
    expect(caro.line).toContain(nb('Plaza Vea S/ 4.00 (oferta)'));
    expect(diffText(caro)).toBe('15 % más caro que el promedio');
    expect(compareWithMarket(product('1111111111111', 340), byCode, NOW)).toMatchObject({ diffPct: -15, alert: 'barato' });
    expect(compareWithMarket(product('1111111111111', 450), byCode, NOW)?.alert).toBeNull();
  });

  it('usa los códigos extra; sin lecturas o sin precio propio, nada', () => {
    const byCode = pricesByCode([mp('wong', '2222222222222', 300)]);
    expect(compareWithMarket(product('9999999999999', 300, { altBarcodes: ['2222222222222'] }), byCode, NOW)?.prices).toHaveLength(1);
    expect(compareWithMarket(product('9999999999999', 300), byCode, NOW)).toBeNull();
    expect(compareWithMarket(product('2222222222222', 0), byCode, NOW)).toBeNull();
    // El precio sugerido se compara pasando otro precio propio.
    expect(compareWithMarket(product('2222222222222', 0), byCode, NOW, 360)?.diffPct).toBe(20);
  });

  it('cuándo: hoy, ayer, hace N días (días de Lima)', () => {
    expect(agoText('2026-12-23T06:00:00Z', NOW)).toBe('hoy');
    expect(agoText('2026-12-23T04:00:00Z', NOW)).toBe('ayer'); // 23:00 del 22 en Lima
    expect(agoText('2026-12-20T15:00:00Z', NOW)).toBe('hace 3 días');
  });
});

describe('reporte', () => {
  it('activos con lecturas, de la mayor diferencia a la menor, y filtros', () => {
    const prices = [mp('plazavea', '1000000000001', 500), mp('plazavea', '1000000000002', 500), mp('plazavea', '1000000000003', 500)];
    const products = [product('1000000000001', 520), product('1000000000002', 700), product('1000000000003', 350), product('1000000000004', 500), product('1000000000001', 900, { id: 'x', active: false })];
    const rows = marketReport(products, prices, NOW);
    expect(rows.map((r) => r.product.barcode)).toEqual(['1000000000002', '1000000000003', '1000000000001']);
    expect(marketSummary(rows)).toEqual({ compared: 3, caros: 1, baratos: 1 });
    expect(marketReport(products, prices, NOW, 'caros').map((r) => r.comparison.diffPct)).toEqual([40]);
    expect(marketReport(products, prices, NOW, 'baratos').map((r) => r.comparison.diffPct)).toEqual([-30]);
  });
});

describe('leer lo cargado', () => {
  it('el archivo del recolector: valida cada lectura (mismas reglas que la 0037) y cuenta las descartadas', () => {
    const ok = mp('plazavea', '7750182002363', 270, '2026-12-23T15:00:00.000Z', { url: 'https://www.plazavea.com.pe/x/p' });
    const r = readMarketFile(JSON.stringify([ok, { ...ok, store: 'otra' }, { ...ok, url: 'https://malo.example/' }, { ...ok, priceCents: 2.5 }, { ...ok, regularCents: 100 }]));
    expect(r).toEqual({ prices: [ok], skipped: 4 });
    expect(readMarketFile('no')).toEqual({ error: 'El archivo no es JSON' });
    expect(readMarketFile('{}')).toMatchObject({ error: expect.stringContaining('lista') });
    expect(cleanMarketPrice({ ...ok, offer: false, regularCents: 300 })?.offer).toBe(true); // la oferta sale de los precios
  });

  it('se queda con la lectura más reciente de cada tienda y código', () => {
    const a = mp('tottus', '7750182002363', 300, '2026-12-20T15:00:00.000Z');
    const b = mp('tottus', '7750182002363', 320, '2026-12-23T15:00:00.000Z');
    const c = mp('plazavea', '7750182002363', 290);
    expect(mergeLatest([b, c], [a]).map((p) => p.priceCents).sort()).toEqual([290, 320]);
  });

  it('fila de la vista market_prices_latest → lectura', () => {
    expect(marketPriceFromRow({ store: 'tottus', barcode: '7750151008259', name: 'Yogurt', price_cents: 570, regular_cents: 670, offer: true, available: null, url: 'https://www.tottus.com.pe/a', match: 'nombre', score: '0.80', read_at: '2026-12-23T15:00:00+00:00' }))
      .toEqual({ store: 'tottus', barcode: '7750151008259', name: 'Yogurt', priceCents: 570, regularCents: 670, offer: true, available: null, url: 'https://www.tottus.com.pe/a', at: '2026-12-23T15:00:00.000Z', match: 'nombre', score: 0.8 });
    expect(marketPriceFromRow({ store: 'x' })).toBeNull();
  });
});
