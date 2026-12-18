/**
 * Prueba contra el proyecto Supabase REAL. Bloque 174: con la cuenta del dueño, crea un producto «zz-prueba-…» con
 * un código extra y un precio por mayor, lo lee (por código, por código extra y en la lista), le cambia el precio
 * (historial) y lo borra con `delete_test_product` (migración 0023), que se lleva también sus notas de la bitácora.
 * Bloque 175 (caja): crea otro producto «zz-prueba-…» con stock, registra una venta en efectivo (el stock baja), la lee
 * en el historial, devuelve una unidad, la anula (el stock vuelve) y lo borra todo con `purge_test_product` (migración
 * 0025, que se lleva también la venta, la devolución y los movimientos). No abre ni cierra turnos ni toca el fiado: un
 * turno o un cliente no se pueden borrar y el negocio real puede tener un turno abierto.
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
import { asCloudDb } from '../src/data/supabaseClient';
import { SupabaseRepository } from '../src/data/supabaseRepository';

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
});
