/**
 * Prueba contra el proyecto Supabase REAL (bloque 174): con la cuenta del dueño, crea un producto «zz-prueba-…» con
 * un código extra y un precio por mayor, lo lee (por código, por código extra y en la lista), le cambia el precio
 * (historial) y lo borra con `delete_test_product` (migración 0023), que se lleva también sus notas de la bitácora.
 *
 * No corre con `npm test` (que no usa la red). Se corre con:  npm run smoke:supabase
 * Necesita en .env.local (nunca en el repo): VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (la publishable) y una cuenta
 * que ya exista en Supabase Auth con «Ver y editar productos» y «Cambiar precios» (la del dueño):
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

describe('Supabase real: producto zz-prueba-', () => {
  it('crea, lee, cambia el precio y borra un producto de prueba', async () => {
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
    const repo = new SupabaseRepository(db);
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
});
