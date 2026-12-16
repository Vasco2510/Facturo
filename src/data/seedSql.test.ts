import { describe, expect, it } from 'vitest';
import { SEED_PRODUCTS } from './seed';
import { seedSql } from './seedSql';

// Sin @types/node en el proyecto: se carga fs de forma dinámica (solo corre en las pruebas, en Node).
const nodeFs = 'node:fs';
const FILE = new URL('../../supabase/seed.sql', import.meta.url);

describe('supabase/seed.sql', () => {
  it('coincide con los productos de ejemplo de la app (regenerar con WRITE_SEED=1 npm test)', async () => {
    const fs: { readFileSync(f: URL, e: string): string; writeFileSync(f: URL, s: string): void } = await import(/* @vite-ignore */ nodeFs);
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
    const sql = seedSql(SEED_PRODUCTS);
    if (env.WRITE_SEED) fs.writeFileSync(FILE, sql);
    expect(fs.readFileSync(FILE, 'utf8')).toBe(sql);
    expect(sql).toContain("'Plátano de seda (kg)', 450, 'kg', 0, '00011'");
  });
});
