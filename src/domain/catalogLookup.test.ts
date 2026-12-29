import { describe, expect, it } from 'vitest';
import type { CatalogBaseItem } from './catalogBase';
import {
  EMPTY_CATALOG_CACHE,
  barcodeVariants,
  catalogIndex,
  catalogNeedsSync,
  createScanLookup,
  findInCatalog,
  infoFromCatalog,
  mergeCatalogDelta,
  readCatalogCache,
  type CatalogSource,
} from './catalogLookup';
import { lookupCredit, noteWithSource, type LookupOutcome, type ProductLookup } from './productLookup';
import { applyLookupInfo } from './registerProposal';
import { initialRegisterState } from './productRegister';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { SupabaseRepository } from '../data/supabaseRepository';
import { FakeCloudDb } from '../data/testing/fakeCloudDb';

const item = (over: Partial<CatalogBaseItem>): CatalogBaseItem => ({
  id: 'c1', source: 'off', sourceId: '7750182007269', barcode: '7750182007269', name: 'Agua', brand: 'San Luis', content: '750 ml',
  category: 'Bebidas', unit: 'und', igv: 'gravado', perishable: false, edited: false, hidden: false, updatedAt: '2026-12-20T10:00:00Z', ...over,
});

describe('copia del catálogo base en el celular', () => {
  it('junta los cambios: reemplaza, saca los ocultos y avanza la marca de tiempo', () => {
    let c = mergeCatalogDelta(EMPTY_CATALOG_CACHE, [item({}), item({ id: 'c2', barcode: '7751111111116', name: 'Leche', updatedAt: '2026-12-20T11:00:00Z' })], '2026-12-20T12:00:00Z');
    expect(c).toMatchObject({ since: '2026-12-20T11:00:00Z', syncedAt: '2026-12-20T12:00:00Z' });
    expect(c.items).toHaveLength(2);
    c = mergeCatalogDelta(c, [item({ name: 'Agua mineral', updatedAt: '2026-12-21T09:00:00Z' }), item({ id: 'c2', hidden: true, updatedAt: '2026-12-21T09:00:00Z' })], '2026-12-21T10:00:00Z');
    expect(c.items.map((i) => i.name)).toEqual(['Agua mineral']);
    expect(c.since).toBe('2026-12-21T09:00:00Z');
    // Sin cambios: la marca no retrocede.
    expect(mergeCatalogDelta(c, [], '2026-12-22T00:00:00Z').since).toBe('2026-12-21T09:00:00Z');
  });

  it('se pide al día cada pocas horas, o si nunca se bajó', () => {
    expect(catalogNeedsSync(EMPTY_CATALOG_CACHE, 0)).toBe(true);
    const c = { items: [], syncedAt: '2026-12-20T12:00:00Z' };
    expect(catalogNeedsSync(c, Date.parse('2026-12-20T13:00:00Z'))).toBe(false);
    expect(catalogNeedsSync(c, Date.parse('2026-12-20T19:00:00Z'))).toBe(true);
  });

  it('lee la copia guardada desconfiando de lo que haya', () => {
    expect(readCatalogCache(null)).toEqual(EMPTY_CATALOG_CACHE);
    expect(readCatalogCache('{roto')).toEqual(EMPTY_CATALOG_CACHE);
    expect(readCatalogCache('{"items":5}')).toEqual(EMPTY_CATALOG_CACHE);
    const ok = readCatalogCache(JSON.stringify({ since: 'x', syncedAt: 'y', items: [item({}), { nada: 1 }, item({ id: 'h', hidden: true })] }));
    expect(ok.items.map((i) => i.id)).toEqual(['c1']);
  });

  it('busca por código con sus variantes UPC-A / EAN-13', () => {
    expect(barcodeVariants('012345678905')).toEqual(['012345678905', '0012345678905']);
    expect(barcodeVariants('0012345678905')).toEqual(['0012345678905', '012345678905']);
    const idx = catalogIndex({ items: [item({}), item({ id: 'u', barcode: '0012345678905' })] });
    expect(findInCatalog(idx, '7750182007269')?.id).toBe('c1');
    expect(findInCatalog(idx, '012345678905')?.id).toBe('u');
    expect(findInCatalog(idx, '7759999999999')).toBeUndefined();
  });
});

describe('ficha propuesta desde el catálogo base', () => {
  it('de Open Food Facts: cita la fuente y enlaza a su ficha', () => {
    const info = infoFromCatalog(item({ imageUrl: 'https://images.openfoodfacts.org/x.jpg' }), '7750182007269');
    expect(info).toMatchObject({ name: 'Agua', brand: 'San Luis', content: '750 ml', category: 'Bebidas', source: 'Open Food Facts', credit: 'Datos: Open Food Facts (ODbL)' });
    expect(info.sourceUrl).toBe('https://world.openfoodfacts.org/product/7750182007269');
    expect(lookupCredit(info)).toBe('Fuente: Open Food Facts (licencia ODbL)');
    expect(noteWithSource('', true, info)).toBe('Datos: Open Food Facts (ODbL) · Foto: Open Food Facts (CC BY-SA)');
  });

  it('de la plantilla o corregido a mano: sin cita de base pública', () => {
    const p = infoFromCatalog(item({ source: 'plantilla', sourceId: 'arroz', barcode: undefined }), '7750000000000');
    expect(p).toMatchObject({ source: 'Catálogo base (plantilla de bodega)', sourceUrl: '', credit: '' });
    expect(lookupCredit(p)).toBe('Fuente: Catálogo base (plantilla de bodega)');
    expect(noteWithSource('', false, p)).toBe('');
    expect(infoFromCatalog(item({ edited: true }), '7750182007269').credit).toBe('');
    // Open Beauty Facts cita su propia base.
    expect(noteWithSource('', false, infoFromCatalog(item({ source: 'obf' }), '7750182007269'))).toBe('Datos: Open Beauty Facts (ODbL)');
  });

  it('Registrar llena la ficha con la cita de la fuente correcta', () => {
    const state = initialRegisterState();
    const s = applyLookupInfo(state, infoFromCatalog(item({ source: 'obf', name: 'Shampoo', brand: 'Sedal' }), '7750182007269'));
    expect(s.form).toMatchObject({ name: 'Shampoo', brand: 'Sedal', note: 'Datos: Open Beauty Facts (ODbL)' });
  });
});

describe('orden al escanear un código desconocido', () => {
  const online = (out: LookupOutcome): ProductLookup & { calls: number } => {
    const o = { label: 'Open Food Facts', calls: 0, lookup: async () => { o.calls++; return out; } };
    return o;
  };
  const source = (opts: { local?: CatalogBaseItem; ready?: boolean; remote?: CatalogBaseItem | null | Error }): CatalogSource & { remoteCalls: number } => {
    const s = {
      remoteCalls: 0,
      local: () => opts.local,
      ready: () => opts.ready ?? true,
      remote: async () => {
        s.remoteCalls++;
        if (opts.remote instanceof Error) throw opts.remote;
        return opts.remote ?? null;
      },
    };
    return s;
  };
  const offFound: LookupOutcome = { status: 'found', info: { code: '7750182007269', name: 'De OFF', source: 'Open Food Facts', sourceUrl: 'x' } };

  it('primero la copia del celular: no consulta la base ni Open Food Facts', async () => {
    const src = source({ local: item({}) });
    const off = online(offFound);
    const r = await createScanLookup(src, off).lookup('7750182007269', { online: true });
    expect(r).toMatchObject({ status: 'found', info: { name: 'Agua', source: 'Open Food Facts' } });
    expect([src.remoteCalls, off.calls]).toEqual([0, 0]);
  });

  it('si la copia todavía no se bajó, pregunta a la base', async () => {
    const src = source({ ready: false, remote: item({ name: 'Desde la nube' }) });
    expect(await createScanLookup(src, online(offFound)).lookup('7750182007269', { online: false })).toMatchObject({ status: 'found', info: { name: 'Desde la nube' } });
    // Con la copia completa, no hace falta preguntar.
    const done = source({ ready: true, remote: item({}) });
    expect(await createScanLookup(done, online(offFound)).lookup('7750182007269', { online: false })).toEqual({ status: 'not_found' });
    expect(done.remoteCalls).toBe(0);
  });

  it('si el catálogo no lo tiene: Open Food Facts solo si está encendido', async () => {
    const off = online(offFound);
    expect(await createScanLookup(source({}), off).lookup('7750182007269', { online: false })).toEqual({ status: 'not_found' });
    expect(off.calls).toBe(0);
    expect(await createScanLookup(source({}), off).lookup('7750182007269', { online: true })).toEqual(offFound);
  });

  it('sin conexión y sin copia: avisa y se sigue a mano', async () => {
    const r = await createScanLookup(source({ ready: false, remote: new Error('red') }), online(offFound)).lookup('7750182007269', { online: false });
    expect(r.status).toBe('unavailable');
  });

  it('los códigos internos y los QR no se buscan en el catálogo', async () => {
    const src = source({ ready: false, local: item({}) });
    expect(await createScanLookup(src, online(offFound)).lookup('2000000000015', { online: false })).toEqual({ status: 'not_found' });
    expect(await createScanLookup(src, online(offFound)).lookup('https://x.test/01/7750182007269', { online: false })).toEqual({ status: 'not_found' });
    expect(src.remoteCalls).toBe(0);
  });
});

describe('repositorio: catálogo base', () => {
  it('local: vacío y sin error', async () => {
    const repo = new LocalRepository(new MemoryStore());
    expect(await repo.listCatalogBase()).toEqual([]);
    expect(await repo.listCatalogBase('2026-12-20T00:00:00Z')).toEqual([]);
    expect(await repo.findCatalogBase('7750182007269')).toBeNull();
  });

  it('nube: cambios desde la última vez (con los ocultos) y búsqueda por código visible', async () => {
    const db = new FakeCloudDb();
    const row = (id: string, over: Record<string, unknown>) => ({
      id, source: 'off', source_id: id, barcode: null, name: `P ${id}`, unit: 'und', igv_kind: 'gravado', perishable: false, edited: false, hidden: false, ...over,
    });
    db.tables.catalog_base = [
      row('a', { barcode: '7750182007269', updated_at: '2026-12-20T10:00:00Z' }),
      row('b', { barcode: '0012345678905', updated_at: '2026-12-20T11:00:00Z' }),
      row('c', { barcode: '7751111111116', hidden: true, updated_at: '2026-12-20T12:00:00Z' }),
    ];
    const repo = new SupabaseRepository(db);
    expect((await repo.listCatalogBase()).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect((await repo.listCatalogBase('2026-12-20T10:00:00Z')).map((i) => [i.id, i.hidden])).toEqual([['b', false], ['c', true]]);
    expect((await repo.findCatalogBase('7750182007269'))?.name).toBe('P a');
    expect((await repo.findCatalogBase('012345678905'))?.id).toBe('b');
    expect(await repo.findCatalogBase('7751111111116')).toBeNull();
    expect(await repo.findCatalogBase('2000000000015')).toBeNull();
  });
});
