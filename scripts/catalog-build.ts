/**
 * Arma el SQL de carga del catálogo base (bloque 187) desde lo extraído por scripts/off-extract.mjs.
 *   node scripts/off-extract.mjs todas   → .cache/off/{off,opf,obf}-peru.jsonl
 *   npm run catalog:build                → .cache/off/catalog-base-NN.sql + resumen.json
 *   bash scripts/db-apply.sh --catalogo  → carga en la base real (import_catalog_base, repetible)
 * Los datos son de Open Food Facts y sus bases hermanas (licencia ODbL): nunca se guardan en el repositorio.
 */
import { expect, it } from 'vitest';
import { buildCatalogRows, catalogLoadSql, type OffDumpRow } from '../src/domain/offImport';

interface NodeFs {
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
  existsSync(p: string): boolean;
  readdirSync(p: string): string[];
  unlinkSync(p: string): void;
}

it('arma el SQL del catálogo base', async () => {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
  const dir = '.cache/off';
  const dump: OffDumpRow[] = [];
  for (const source of ['off', 'opf', 'obf'] as const) {
    const file = `${dir}/${source}-peru.jsonl`;
    if (!fs.existsSync(file)) {
      console.warn(`Falta ${file} (node scripts/off-extract.mjs ${source}); sigo sin esa base.`);
      continue;
    }
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      dump.push({ ...(JSON.parse(line) as Omit<OffDumpRow, 'source'>), source });
    }
  }
  const { rows, summary } = buildCatalogRows(dump);
  for (const f of fs.readdirSync(dir)) if (/^catalog-base-\d+\.sql$/.test(f)) fs.unlinkSync(`${dir}/${f}`);
  const parts = catalogLoadSql(rows, 500);
  parts.forEach((sql, i) => fs.writeFileSync(`${dir}/catalog-base-${String(i + 1).padStart(2, '0')}.sql`, sql, 'utf8'));
  fs.writeFileSync(`${dir}/resumen.json`, JSON.stringify({ ...summary, filas: rows.length, partes: parts.length }, null, 2), 'utf8');
  console.log(JSON.stringify({ ...summary, filas: rows.length, partes: parts.length }, null, 2));
  expect(rows.length).toBeGreaterThan(0);
});
