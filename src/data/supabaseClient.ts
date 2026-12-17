/**
 * Cliente de Supabase (bloque 173). Se carga solo con VITE_BACKEND=supabase: supabase-js va en un archivo aparte
 * (import dinámico), así la app local no lo descarga.
 *
 * Solo usa la URL del proyecto y la clave publishable (ver backend.ts). La sesión de Supabase Auth queda en
 * localStorage con su propia clave y supabase-js la renueva sola; si no puede, avisa SIGNED_OUT (sesión vencida).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseConfig } from './backend';
import type { CloudClient } from './cloudAuth';

export const SUPABASE_AUTH_STORAGE_KEY = 'pos-app/supabase-auth';

let client: Promise<SupabaseClient> | null = null;

/** El cliente de supabase-js (uno por página). Lo usarán también los repositorios de la nube (bloques 174 a 176). */
export function getSupabase(config: SupabaseConfig): Promise<SupabaseClient> {
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(config.url, config.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: SUPABASE_AUTH_STORAGE_KEY },
    }),
  );
  return client;
}

/** La parte que usa la puerta de entrada (auth + rpc), con los tipos propios de cloudAuth.ts. */
export function asCloudClient(sb: SupabaseClient): CloudClient {
  return {
    auth: {
      getSession: () => sb.auth.getSession(),
      signInWithPassword: (c) => sb.auth.signInWithPassword(c),
      signUp: (c) => sb.auth.signUp(c),
      signOut: () => sb.auth.signOut(),
      onAuthStateChange: (cb) => sb.auth.onAuthStateChange((event, session) => cb(event, session)),
    },
    rpc: (fn, args) => sb.rpc(fn, args),
  };
}
