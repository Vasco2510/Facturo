import { describe, expect, it } from 'vitest';
import { MISSING_SUPABASE_TEXT, SECRET_KEY_TEXT, isSecretKey, resolveBackend } from './backend';

const URL_OK = 'https://abcdefgh.supabase.co';
const KEY_OK = 'sb_publishable_abc123';
const jwt = (payload: object) => `xx.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.yy`;

describe('resolveBackend', () => {
  it('sin variables o con local: el backend local de siempre', () => {
    expect(resolveBackend({})).toEqual({ kind: 'local' });
    expect(resolveBackend({ VITE_BACKEND: 'local', VITE_SUPABASE_URL: URL_OK })).toEqual({ kind: 'local' });
    expect(resolveBackend({ VITE_BACKEND: '  LOCAL ' })).toEqual({ kind: 'local' });
  });

  it('supabase con URL y clave publishable', () => {
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: `${URL_OK}/`, VITE_SUPABASE_ANON_KEY: ` ${KEY_OK} ` })).toEqual({
      kind: 'supabase',
      config: { url: URL_OK, anonKey: KEY_OK },
    });
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }) }).kind).toBe('supabase');
  });

  it('un valor desconocido es un error claro', () => {
    expect(resolveBackend({ VITE_BACKEND: 'firebase' })).toEqual({ kind: 'error', message: 'VITE_BACKEND debe ser «local» o «supabase» (dice «firebase»).' });
  });

  it('faltan datos o siguen los de ejemplo de .env.example', () => {
    expect(resolveBackend({ VITE_BACKEND: 'supabase' })).toEqual({ kind: 'error', message: MISSING_SUPABASE_TEXT });
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: URL_OK })).toEqual({ kind: 'error', message: MISSING_SUPABASE_TEXT });
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: 'https://TU-PROYECTO.supabase.co', VITE_SUPABASE_ANON_KEY: KEY_OK }).kind).toBe('error');
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: 'sb_publishable_...' })).toEqual({ kind: 'error', message: MISSING_SUPABASE_TEXT });
  });

  it('URL inválida o sin https', () => {
    for (const url of ['abcdefgh.supabase.co', 'http://abcdefgh.supabase.co', 'ftp://x.y']) {
      const r = resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: KEY_OK });
      expect(r).toEqual({ kind: 'error', message: 'VITE_SUPABASE_URL no es una dirección válida (debe empezar con https://).' });
    }
  });

  it('nunca una clave secreta en la app', () => {
    expect(isSecretKey('sb_secret_abc')).toBe(true);
    expect(isSecretKey(jwt({ role: 'service_role', iss: 'supabase' }))).toBe(true);
    expect(isSecretKey(jwt({ role: 'anon' }))).toBe(false);
    expect(isSecretKey(KEY_OK)).toBe(false);
    expect(isSecretKey('a.%%%.b')).toBe(false);
    expect(resolveBackend({ VITE_BACKEND: 'supabase', VITE_SUPABASE_URL: URL_OK, VITE_SUPABASE_ANON_KEY: 'sb_secret_abc' })).toEqual({ kind: 'error', message: SECRET_KEY_TEXT });
  });
});

// La cadena de la base y las claves de IA (bloque 225: Groq, Anthropic) son solo para la PC o los secretos de Supabase:
// jamás en el código de la app, que se descarga en el navegador.
const SERVER_ONLY = ['SUPABASE_DB_URL', 'GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'CLOUDFLARE_API_TOKEN', 'BRAVE_SEARCH_API_KEY', 'TAVILY_API_KEY', 'SERPER_API_KEY', 'SERPAPI_API_KEY'];
describe('secretos fuera de src/', () => {
  it('ningún archivo de la app los lee ni hay una variable VITE_ con clave de IA', async () => {
    const nodeFs = 'node:fs';
    const fs: { readdirSync(d: URL, o: { recursive: true }): string[]; readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const root = new URL('../', import.meta.url);
    const offenders = fs
      .readdirSync(root, { recursive: true })
      .map((f) => String(f).replace(/\\/g, '/'))
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'))
      .flatMap((f) => {
        const text = fs.readFileSync(new URL(f, root), 'utf8');
        const hits = SERVER_ONLY.filter((name) => text.includes(name));
        if (/VITE_\w*(GROQ|ANTHROPIC|GEMINI|OPENROUTER|CLOUDFLARE|BRAVE|TAVILY|SERPER|SERPAPI)/.test(text)) hits.push('VITE_ con clave de IA');
        return hits.map((h) => `${f}: ${h}`);
      });
    expect(offenders).toEqual([]);
  });
});
