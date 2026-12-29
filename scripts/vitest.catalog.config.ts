// Configuración solo para armar el SQL del catálogo base (bloque 187): scripts/catalog-build.ts.
// `npm test` NO la usa. Correr con: npm run catalog:build (después de node scripts/off-extract.mjs todas).
// No lee .env.local ni se conecta a nada: solo lee .cache/off/*-peru.jsonl y escribe .cache/off/catalog-base-NN.sql.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root,
  test: { include: ['scripts/catalog-build.ts'], environment: 'node', env: { VITE_BACKEND: 'local' }, testTimeout: 120_000 },
});
