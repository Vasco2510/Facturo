// Configuración solo para el recolector de precios del mercado (bloque 227): scripts/precios-mercado.ts.
// `npm test` NO la usa. Correr con: npm run precios:mercado (después de bash scripts/db-backup.sh).
// No lee .env.local: lee el respaldo de productos y escribe .cache/precios/ (datos de terceros: nunca al repositorio).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root,
  test: { include: ['scripts/precios-mercado.ts'], environment: 'node', env: { VITE_BACKEND: 'local' }, testTimeout: 6 * 60 * 60_000 },
});
