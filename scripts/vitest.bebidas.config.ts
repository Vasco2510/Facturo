// Configuración solo para el recolector de bebidas del mercado (bloque 263): scripts/bebidas-mercado.ts.
// `npm test` NO la usa. Correr con: npm run bebidas:mercado.
// No lee .env.local: escribe .cache/bebidas/ (datos de terceros: nunca al repositorio).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root,
  test: { include: ['scripts/bebidas-mercado.ts'], environment: 'node', env: { VITE_BACKEND: 'local' }, testTimeout: 6 * 60 * 60_000 },
});
