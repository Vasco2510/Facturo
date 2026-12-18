/**
 * Prueba contra el proyecto Supabase REAL. Bloque 174: con la cuenta del dueño, crea un producto «zz-prueba-…» con
 * un código extra y un precio por mayor, lo lee (por código, por código extra y en la lista), le cambia el precio
 * (historial) y lo borra con `delete_test_product` (migración 0023), que se lleva también sus notas de la bitácora.
 * Bloque 175 (caja): crea otro producto «zz-prueba-…» con stock, registra una venta en efectivo (el stock baja), la lee
 * en el historial, devuelve una unidad, la anula (el stock vuelve) y lo borra todo con `purge_test_product` (migración
 * 0025, que se lleva también la venta, la devolución y los movimientos). No abre ni cierra turnos ni toca el fiado: un
 * turno o un cliente no se pueden borrar y el negocio real puede tener un turno abierto.
 * Bloque 176 (inventario, compras y equipo): otro producto «zz-prueba-…» recibe mercadería con vencimiento, tiene una
 * merma y un ajuste (kardex), entra en un comprobante «zz-prueba-» con foto que se aplica y se anula; lee el equipo
 * (la cuenta aparece con su correo, sin hash de PIN) y la bitácora. Al final purge_test_purchase_doc (migración 0026)
 * borra el comprobante, se quita su foto del bucket y purge_test_product borra el producto con sus movimientos.
 *
 * Bloque 177 (subir mis datos): arma en memoria un mini negocio «zz-prueba-» (proveedor, producto con stock, historial de
 * precio, una venta de entonces a otro precio y su kardex) y lo sube con `runUpload` (la misma lógica de la pantalla
 * Respaldo, `import_history` de la migración 0027): comprueba que el stock no se mueve, que la venta conserva su precio y su
 * fecha y que repetir la carga no duplica. Limpia con `purge_test_product` y borra el proveedor.
 * No sube clientes, turnos ni efectivo (no se pueden borrar).
 *
 * No corre con `npm test` (que no usa la red). Se corre con:  npm run smoke:supabase
 * Necesita en .env.local (nunca en el repo): VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (la publishable) y una cuenta
 * que ya exista en Supabase Auth con «Ver y editar productos» y «Cambiar precios» (la del dueño; para la caja, con
 * permiso de anular y devolver, como el dueño):
 *   FACTURO_SMOKE_EMAIL=...
 *   FACTURO_SMOKE_PASSWORD=...
 * No crea usuarios: con la clave publishable un usuario nuevo nacería vendedor desactivado (o, en un negocio vacío,
 * quedaría como dueño), y borrarlo después pide la clave secreta, que no se usa aquí.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveBackend } from '../src/data/backend';
import { localDayKey } from '../src/domain/closing';
import { asCloudDb } from '../src/data/supabaseClient';
import { SupabaseRepository } from '../src/data/supabaseRepository';
import { cloudUuid, runUpload, type UploadSource } from '../src/data/cloudUpload';
import { makeCloudUploadPort } from '../src/data/cloudUploadPort';
import { migrateState } from '../src/data/localRepository';

const env = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}) as Record<string, string | undefined>;

async function connect() {
  const backend = resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: env.VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY });
  if (backend.kind !== 'supabase') throw new Error(`Configuración de Supabase: ${backend.kind === 'error' ? backend.message : 'falta'}`);
  const email = env.FACTURO_SMOKE_EMAIL;
  const password = env.FACTURO_SMOKE_PASSWORD;
  if (!email || !password) {
    throw new Error('Faltan FACTURO_SMOKE_EMAIL y FACTURO_SMOKE_PASSWORD en .env.local (la cuenta del dueño en Supabase Auth).');
  }
  const sb = createClient(backend.config.url, backend.config.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await sb.auth.signInWithPassword({ email, password });
  if (login.error) throw new Error(`No se pudo entrar con la cuenta de prueba: ${login.error.message}`);
  const db = asCloudDb(sb);
  return { sb, db, repo: new SupabaseRepository(db) };
}

describe('Supabase real: producto zz-prueba-', () => {
  it('crea, lee, cambia el precio y borra un producto de prueba', async () => {
    const { sb, db, repo } = await connect();
    const stamp = Date.now().toString(36);
    const barcode = `zz-prueba-${stamp}`;
    const name = `zz-prueba-Producto ${stamp}`;
    let id: string | null = null;
    try {
      const p = await repo.saveProduct({ barcode, name, priceCents: 100, unit: 'und', active: true, category: 'zz-prueba', altBarcodes: [`${barcode}b`], wholesale: [{ minQty: 6, priceCents: 90 }] }, 'smoke');
      id = p.id;
      expect(p).toMatchObject({ barcode, name, priceCents: 100, stock: 0, altBarcodes: [`${barcode}b`], wholesale: [{ minQty: 6, priceCents: 90 }] });
      expect((await repo.findProductByBarcode(barcode))?.id).toBe(id);
      expect((await repo.findProductByBarcode(`${barcode}b`))?.id).toBe(id);
      expect((await repo.listProducts()).some((x) => x.id === id)).toBe(true);
      const edited = await repo.saveProduct({ ...p, priceCents: 120 }, 'smoke');
      expect(edited.priceCents).toBe(120);
      expect((await repo.listPriceChanges(p.id)).map((c) => [c.oldPriceCents, c.newPriceCents])).toEqual([[100, 120]]);
    } finally {
      if (id) {
        const del = await db.rpc('delete_test_product', { p_id: id });
        if (del.error) throw new Error(`No se pudo borrar el producto de prueba ${barcode} (bórralo a mano): ${del.error.message}`);
      }
      await sb.auth.signOut();
    }
    // Ya no está (con otra sesión no hace falta: la lectura de arriba ya probó la vista).
    expect(id).not.toBeNull();
  });

  it('vende, devuelve, anula y borra todo lo de un producto de prueba (caja)', async () => {
    const { sb, db, repo } = await connect();
    const stamp = Date.now().toString(36);
    const barcode = `zz-prueba-caja-${stamp}`;
    let id: string | null = null;
    try {
      const p = await repo.saveProduct({ barcode, name: `zz-prueba-Caja ${stamp}`, priceCents: 250, unit: 'und', active: true, category: 'zz-prueba', stock: 10 }, 'smoke');
      id = p.id;
      expect(p.stock).toBe(10);
      const s = await repo.registerSale({ cashier: 'smoke', customer: null, lines: [{ productId: p.id, quantity: 3 }], payments: [{ method: 'efectivo', amountCents: 750, receivedCents: 1000, changeCents: 250 }] });
      expect(s).toMatchObject({ status: 'completed', totalCents: 750, subtotalCents: 636, taxCents: 114 });
      expect(s.payments).toEqual([{ method: 'efectivo', amountCents: 750, receivedCents: 1000, changeCents: 250 }]);
      expect((await repo.findProductByBarcode(barcode))?.stock).toBe(7);
      expect((await repo.listSales(5)).some((x) => x.id === s.id)).toBe(true);
      const r = await repo.returnItems({ saleId: s.id, lines: [{ productId: p.id, quantity: 1 }], reason: 'zz-prueba devolución', refundMethod: 'efectivo', user: 'smoke' });
      expect(r.returns?.[0]).toMatchObject({ refundCents: 250, refundMethod: 'efectivo' });
      expect((await repo.findProductByBarcode(barcode))?.stock).toBe(8);
      const v = await repo.voidSale(s.id, 'zz-prueba anulación', 'smoke');
      expect(v.status).toBe('voided');
      expect((await repo.findProductByBarcode(barcode))?.stock).toBe(10);
    } finally {
      if (id) {
        const del = await db.rpc('purge_test_product', { p_id: id });
        if (del.error) throw new Error(`No se pudo borrar el producto de prueba ${barcode} con sus ventas (bórralo a mano; ¿falta aplicar la migración 0025?): ${del.error.message}`);
      }
      await sb.auth.signOut();
    }
    expect(id).not.toBeNull();
  });

  it('inventario, comprobante de compra con foto, equipo y bitácora (bloque 176)', async () => {
    const { sb, db, repo } = await connect();
    const stamp = Date.now().toString(36);
    const barcode = `zz-prueba-inv-${stamp}`;
    const supplier = `zz-prueba-Proveedor ${stamp}`;
    let id: string | null = null;
    let docId: string | null = null;
    let photoPath: string | null = null;
    try {
      const p = await repo.saveProduct({ barcode, name: `zz-prueba-Inventario ${stamp}`, priceCents: 300, unit: 'und', active: true, category: 'zz-prueba' }, 'smoke');
      id = p.id;
      const [rec] = await repo.registerReceipt({ lines: [{ productId: p.id, quantity: 5, expiresOn: '2030-01-31' }], supplier: 'zz-prueba', document: stamp, user: 'smoke' });
      expect(rec).toMatchObject({ type: 'purchase', quantity: 5, stockAfter: 5, expiresOn: '2030-01-31' });
      const waste = await repo.registerWaste({ productId: p.id, quantity: 1, reason: 'roto', user: 'smoke' });
      expect(waste).toMatchObject({ quantity: -1, stockAfter: 4, waste: { reason: 'roto' } });
      await repo.addStockMovement({ productId: p.id, type: 'adjustment', quantity: -1, note: 'zz-prueba ajuste', user: 'smoke' });
      expect((await repo.listMovements(p.id)).map((m) => m.type)).toEqual(['adjustment', 'adjustment', 'purchase']);
      const draft = await repo.savePurchaseDraft({ type: 'nota_venta', supplierName: supplier, number: `NV-${stamp}`, issuedOn: localDayKey(new Date().toISOString()),
        baseCents: 254, igvCents: 46, totalCents: 300, lines: [{ productId: p.id, quantity: 2, unitCostCents: 150 }] }, 'smoke');
      docId = draft.id;
      await repo.setPurchaseDocPhoto(draft.id, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'smoke');
      const [row] = (await db.select('purchase_docs', { eq: { id: draft.id }, limit: 1 })).data ?? [];
      photoPath = typeof row?.photo_path === 'string' ? row.photo_path : null;
      expect(photoPath).toBeTruthy();
      const applied = await repo.applyPurchaseDoc({ id: draft.id, user: 'smoke' });
      expect(applied.status).toBe('aplicado');
      expect((await repo.findProductByBarcode(barcode))?.stock).toBe(5);
      const voided = await repo.voidPurchaseDoc({ id: draft.id, reason: 'zz-prueba anulación', user: 'smoke' });
      expect(voided.status).toBe('anulado');
      expect((await repo.findProductByBarcode(barcode))?.stock).toBe(3);
      const me = (await sb.auth.getUser()).data.user;
      const team = await repo.listUsers();
      expect(team.find((u) => u.id === me?.id)).toMatchObject({ active: true, email: me?.email });
      expect(team.every((u) => u.pinHash === null || u.pinHash === 'pin-en-la-nube')).toBe(true);
      expect(Array.isArray(await repo.listActivity())).toBe(true);
    } finally {
      const problems: string[] = [];
      if (docId) {
        const del = await db.rpc('purge_test_purchase_doc', { p_id: docId });
        if (del.error) problems.push(`comprobante ${supplier} (¿falta aplicar la 0026?): ${del.error.message}`);
        else if (photoPath) await db.storage.remove('purchase-docs', [photoPath]);
      }
      if (id) {
        const del = await db.rpc('purge_test_product', { p_id: id });
        if (del.error) problems.push(`producto ${barcode}: ${del.error.message}`);
      }
      await sb.auth.signOut();
      if (problems.length) throw new Error(`No se pudo borrar lo de prueba (bórralo a mano): ${problems.join(' · ')}`);
    }
    expect(id).not.toBeNull();
  });
  it('sube un mini negocio zz-prueba- con import_history y no duplica (bloque 177)', async () => {
    const { sb, db, repo } = await connect();
    const stamp = Date.now().toString(36);
    const barcode = `zz-prueba-sub-${stamp}`;
    const supplierName = `zz-prueba-Proveedor sub ${stamp}`;
    const ids = { supplier: cloudUuid(`zz-sup-${stamp}`), product: cloudUuid(`zz-prod-${stamp}`), sale: cloudUuid(`zz-sale-${stamp}`), mov: cloudUuid(`zz-mov-${stamp}`), sold: cloudUuid(`zz-sold-${stamp}`), price: cloudUuid(`zz-price-${stamp}`) };
    const then = '2026-01-05T15:00:00.000Z';
    const base = migrateState({ version: 1, products: [], customers: [], sales: [], movements: [], nextSaleNumber: 1 });
    const source: UploadSource = {
      ...base,
      suppliers: [{ id: ids.supplier, name: supplierName }],
      products: [{ id: ids.product, barcode, name: `zz-prueba-Subido ${stamp}`, priceCents: 500, costCents: 300, stock: 7, unit: 'und', active: true, minStock: 1, supplierId: ids.supplier }],
      priceChanges: [{ id: ids.price, productId: ids.product, oldPriceCents: 450, newPriceCents: 500, user: 'smoke', createdAt: '2026-02-01T12:00:00.000Z' }],
      sales: [{
        id: ids.sale, number: 1, createdAt: then, cashier: 'smoke', customer: null, subtotalCents: 381, taxCents: 69, totalCents: 450, status: 'completed',
        lines: [{ productId: ids.product, barcode, name: `zz-prueba-Subido ${stamp}`, unitPriceCents: 450, quantity: 1, lineTotalCents: 450, unitCostCents: 280 }],
        payments: [{ method: 'efectivo', amountCents: 450, receivedCents: 500, changeCents: 50 }],
      }],
      movements: [{ id: ids.mov, productId: ids.product, type: 'sale', quantity: -1, stockAfter: 7, saleId: ids.sale, note: 'Venta de antes', user: 'smoke', createdAt: then }],
      settings: { ...base.settings },
    };
    const port = makeCloudUploadPort(async () => db, repo);
    try {
      const first = await runUpload(source, port, { includeSettings: false });
      expect(first.failed, JSON.stringify(first.kinds.filter((k) => k.failed))).toBe(0);
      expect(first.kinds.find((k) => k.kind === 'sales')).toMatchObject({ uploaded: 1 });
      const p = await repo.findProductByBarcode(barcode);
      expect(p).toMatchObject({ id: ids.product, stock: 7, priceCents: 500 }); // el stock llega tal cual: la venta de antes no lo mueve
      const [sale] = (await repo.listSales(500)).filter((x) => x.id === ids.sale);
      expect(sale).toMatchObject({ createdAt: then, totalCents: 450 });
      expect(sale.lines[0]).toMatchObject({ unitPriceCents: 450, unitCostCents: 280 }); // el precio de entonces, no el de hoy
      expect((await repo.listMovements(ids.product)).map((m) => m.id)).toEqual([ids.mov]);
      const second = await runUpload(source, port, { includeSettings: false });
      expect(second.failed).toBe(0);
      expect(second.uploaded).toBe(0);
      expect(second.kinds.find((k) => k.kind === 'products')).toMatchObject({ skipped: 1 });
      expect((await repo.listSales(500)).filter((x) => x.id === ids.sale)).toHaveLength(1);
    } finally {
      const problems: string[] = [];
      const del = await db.rpc('purge_test_product', { p_id: ids.product });
      if (del.error) problems.push(`producto ${barcode} (¿falta aplicar la 0027?): ${del.error.message}`);
      const sup = await db.remove('suppliers', { id: ids.supplier });
      if (sup.error) problems.push(`proveedor ${supplierName}: ${sup.error.message}`);
      await sb.auth.signOut();
      if (problems.length) throw new Error(`No se pudo borrar lo de prueba (bórralo a mano): ${problems.join(' · ')}`);
    }
  });
});
