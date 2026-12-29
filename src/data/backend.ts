/**
 * Qué backend usa la app (bloque 173). Lógica pura: recibe las variables `VITE_*` (en la app, `import.meta.env`)
 * y dice si es el local (navegador, por defecto), Supabase con su URL y clave publishable, o un error de
 * configuración con un texto claro (la app lo muestra en vez de quedar en blanco).
 *
 * OJO: todo lo que empieza con VITE_ termina dentro del navegador. Aquí solo van la URL del proyecto y la clave
 * publishable (o anon). Una clave secreta se rechaza. La cadena de la base de datos (solo para los scripts de la PC)
 * jamás se lee en src/ (lo revisa backend.test.ts).
 */

export type BackendKind = 'local' | 'supabase';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export type BackendChoice =
  | { kind: 'local' }
  | { kind: 'supabase'; config: SupabaseConfig }
  | { kind: 'error'; message: string };

export const MISSING_SUPABASE_TEXT =
  'Falta configurar Supabase: pon VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY en .env.local (ver .env.example) o usa VITE_BACKEND=local.';
export const SECRET_KEY_TEXT =
  'VITE_SUPABASE_ANON_KEY tiene una clave secreta: esa nunca va en la app. Usa la clave publishable (sb_publishable_…) o la anon.';

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** ¿Es una clave que no debe llegar al navegador? (`sb_secret_…` o un JWT con rol service_role). */
export function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as { role?: unknown };
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

/** ¿Es el valor de ejemplo de .env.example (sin llenar)? */
function isPlaceholder(url: string, key: string): boolean {
  return url.includes('TU-PROYECTO') || key.endsWith('...') || key.endsWith('…');
}

/** URL del proyecto: https, o http solo para un Supabase local en la misma PC. */
function validUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

export function resolveBackend(env: Readonly<Record<string, unknown>>): BackendChoice {
  const kind = text(env.VITE_BACKEND).toLowerCase();
  if (kind === '' || kind === 'local') return { kind: 'local' };
  if (kind !== 'supabase') return { kind: 'error', message: `VITE_BACKEND debe ser «local» o «supabase» (dice «${text(env.VITE_BACKEND)}»).` };
  const url = text(env.VITE_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = text(env.VITE_SUPABASE_ANON_KEY);
  if (!url || !anonKey || isPlaceholder(url, anonKey)) return { kind: 'error', message: MISSING_SUPABASE_TEXT };
  if (!validUrl(url)) return { kind: 'error', message: 'VITE_SUPABASE_URL no es una dirección válida (debe empezar con https://).' };
  if (isSecretKey(anonKey)) return { kind: 'error', message: SECRET_KEY_TEXT };
  return { kind: 'supabase', config: { url, anonKey } };
}
