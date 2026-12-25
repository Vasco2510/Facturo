/**
 * Cliente de Supabase (bloque 173). Se carga solo con VITE_BACKEND=supabase: supabase-js va en un archivo aparte
 * (import dinámico), así la app local no lo descarga.
 *
 * Solo usa la URL del proyecto y la clave publishable (ver backend.ts). La sesión de Supabase Auth queda en
 * localStorage con su propia clave y supabase-js la renueva sola; si no puede, avisa SIGNED_OUT (sesión vencida).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseConfig } from './backend';
import type { CloudClient, CloudError } from './cloudAuth';
import type { CloudDb, CloudResult, CloudRow, CloudSelect, CloudValue } from './cloudDb';
import { cloudFileToDataUrl, dataUrlToBytes } from './cloudRows';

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

/** Tipo por la extensión, si Storage no lo dice. */
const mimeOf = (path: string) => (/\.jpe?g$/i.test(path) ? 'image/jpeg' : /\.webp$/i.test(path) ? 'image/webp' : 'image/png');

/** PostgREST corta cada lectura en 1000 filas: sin límite, se lee por páginas. */
const PAGE = 1000;

const asError = (e: unknown): CloudError =>
  e && typeof e === 'object' && 'message' in e ? (e as CloudError) : { message: String(e) };

/**
 * La parte que usa SupabaseRepository (bloque 174): tablas y vistas con filtros simples, rpc y Storage, con los tipos
 * de cloudDb.ts. Los archivos van y vienen como data URL.
 */
export function asCloudDb(sb: SupabaseClient): CloudDb {
  // El constructor de consultas de supabase-js cambia de tipo con cada filtro: aquí se lo trata como uno solo.
  type Query = {
    eq(c: string, v: unknown): Query; gt(c: string, v: unknown): Query; is(c: string, v: null): Query; in(c: string, v: unknown[]): Query; contains(c: string, v: unknown[]): Query;
    order(c: string, o: { ascending: boolean }): Query; range(a: number, b: number): Query; limit(n: number): Query; match(m: Record<string, unknown>): Query;
    select(cols?: string): Query; single(): Query;
    then: PromiseLike<{ data: unknown; error: CloudError | null }>['then'];
  };
  const filtered = (q: Query, f: CloudSelect | undefined): Query => {
    for (const [k, v] of Object.entries(f?.eq ?? {})) q = v === null ? q.is(k, null) : q.eq(k, v);
    for (const [k, v] of Object.entries(f?.in ?? {})) q = q.in(k, v);
    for (const [k, v] of Object.entries(f?.contains ?? {})) q = q.contains(k, v);
    for (const [k, v] of Object.entries(f?.gt ?? {})) q = q.gt(k, v);
    for (const o of f?.order ?? []) q = q.order(o.column, { ascending: o.ascending !== false });
    return q;
  };
  const matched = (q: Query, m: Record<string, CloudValue>): Query => {
    for (const [k, v] of Object.entries(m)) q = v === null ? q.is(k, null) : q.eq(k, v);
    return q;
  };
  const from = (t: string) => sb.from(t) as unknown as Query;
  const result = async <T>(q: PromiseLike<{ data: unknown; error: CloudError | null }>): Promise<CloudResult<T>> => {
    try {
      const r = await q;
      return { data: (r.data ?? null) as T, error: r.error ? asError(r.error) : null };
    } catch (e) {
      return { data: null as T, error: asError(e) };
    }
  };
  return {
    async select(table, q) {
      if (q?.limit != null) return result<CloudRow[] | null>(filtered(from(table).select('*'), q).limit(q.limit));
      const all: CloudRow[] = [];
      for (let start = 0; ; start += PAGE) {
        const r = await result<CloudRow[] | null>(filtered(from(table).select('*'), q).range(start, start + PAGE - 1));
        if (r.error) return r;
        all.push(...(r.data ?? []));
        if ((r.data ?? []).length < PAGE) return { data: all, error: null };
      }
    },
    insert: (table, row) => result<CloudRow | null>((from(table) as unknown as { insert(r: CloudRow): Query }).insert(row).select('*').single()),
    update: (table, match, patch) => result<CloudRow[] | null>(matched((from(table) as unknown as { update(p: CloudRow): Query }).update(patch), match).select('*')),
    remove: (table, match) => result<null>(matched((from(table) as unknown as { delete(): Query }).delete(), match)),
    rpc: (fn, args) => result<unknown>(sb.rpc(fn, args) as unknown as Query),
    storage: {
      async upload(bucket, path, dataUrl) {
        try {
          const { bytes, type } = dataUrlToBytes(dataUrl);
          const blob = new Blob([bytes as BlobPart], { type });
          const { error } = await sb.storage.from(bucket).upload(path, blob, { upsert: true, contentType: type, cacheControl: '3600' });
          return { data: null, error: error ? asError(error) : null };
        } catch (e) {
          return { data: null, error: asError(e) };
        }
      },
      async download(bucket, path) {
        try {
          const { data, error } = await sb.storage.from(bucket).download(path);
          if (error) {
            // Un archivo que ya no está: se trata como sin archivo.
            const status = (error as { statusCode?: string | number; status?: number }).statusCode ?? (error as { status?: number }).status;
            if (String(status) === '404' || /not found/i.test(error.message)) return { data: null, error: null };
            return { data: null, error: asError(error) };
          }
          if (!data) return { data: null, error: null };
          return { data: cloudFileToDataUrl(new Uint8Array(await data.arrayBuffer()), data.type || mimeOf(path)), error: null };
        } catch (e) {
          return { data: null, error: asError(e) };
        }
      },
      async remove(bucket, paths) {
        try {
          const { error } = await sb.storage.from(bucket).remove(paths);
          return { data: null, error: error ? asError(error) : null };
        } catch (e) {
          return { data: null, error: asError(e) };
        }
      },
    },
  };
}
