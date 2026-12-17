// Configuración solo para la prueba contra el proyecto Supabase real (scripts/supabase-smoke.ts, bloque 174).
// `npm test` NO la usa (sin red). Correr con: npm run smoke:supabase
// Lee de .env.local: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (publishable), FACTURO_SMOKE_EMAIL y FACTURO_SMOKE_PASSWORD.
// Nunca lee SUPABASE_DB_URL ni una clave secreta.
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url));
const PICK = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'FACTURO_SMOKE_EMAIL', 'FACTURO_SMOKE_PASSWORD'];

export default defineConfig(({ mode }) => {
  const all = loadEnv(mode, root, '');
  const env = Object.fromEntries(PICK.filter((k) => all[k] != null).map((k) => [k, all[k]]));
  return {
    root,
    test: { include: ['scripts/supabase-smoke.ts'], environment: 'node', env, testTimeout: 60_000, hookTimeout: 60_000 },
  };
});
