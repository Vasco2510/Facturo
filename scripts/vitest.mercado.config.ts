// Configuración solo para el recolector de productos de bodega del mercado (bloque 273): scripts/mercado-productos.ts.
// `npm test` NO la usa. Correr con: npm run mercado:productos.
// No lee .env.local: escribe .cache/mercado/ (datos de terceros: nunca al repositorio).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root,
  test: { include: ['scripts/mercado-productos.ts'], environment: 'node', env: { VITE_BACKEND: 'local' }, testTimeout: 8 * 60 * 60_000 },
});
