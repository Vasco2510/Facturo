#!/usr/bin/env node
/**
 * Bloque 187: extrae de las descargas públicas oficiales de Open Food Facts (y sus bases hermanas) solo los productos de
 * Perú, sin guardar el archivo completo: baja en streaming el CSV comprimido (separado por tabuladores), lo descomprime
 * al vuelo y escribe una línea JSON por producto en `.cache/off/<fuente>-peru.jsonl`.
 *
 * Uso:  node scripts/off-extract.mjs off|opf|obf   (o «todas»)
 *
 * - Sin paquetes: solo https, zlib y readline de Node.
 * - Filtro: código que empieza con 775 (prefijo GS1 de Perú) o «vendido en Perú» (`en:peru` en countries_tags).
 * - Usa las descargas (lo que Open Food Facts pide para extraer datos), no su API. Se identifica con un User-Agent.
 * - Licencias: datos ODbL, fotos CC BY-SA. Lo generado queda en `.cache/` (no va al repo).
 */
import { createWriteStream, mkdirSync } from 'node:fs';
import { get } from 'node:https';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';

const SOURCES = {
  off: 'https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz',
  opf: 'https://static.openproductsfacts.org/data/en.openproductsfacts.org.products.csv.gz',
  obf: 'https://static.openbeautyfacts.org/data/en.openbeautyfacts.org.products.csv.gz',
};
const UA = 'Facturo/1.0 (catalogo base de bodega; https://github.com/Vasco2510/Facturo)';
const KEEP = [
  'code', 'product_name', 'product_name_es', 'generic_name', 'generic_name_es', 'brands', 'quantity',
  'categories_tags', 'categories_en', 'countries_tags', 'image_url', 'image_small_url', 'last_modified_t',
];

function open(url, hops = 0) {
  return new Promise((resolve, reject) => {
    get(url, { headers: { 'User-Agent': UA } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 5) {
        res.resume();
        resolve(open(new URL(res.headers.location, url).toString(), hops + 1));
      } else if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} en ${url}`));
      } else resolve(res);
    }).on('error', reject);
  });
}

async function extract(src) {
  const url = SOURCES[src];
  if (!url) throw new Error(`Fuente desconocida: ${src} (usa off, opf, obf o todas)`);
  mkdirSync('.cache/off', { recursive: true });
  const outPath = `.cache/off/${src}-peru.jsonl`;
  const out = createWriteStream(outPath, { encoding: 'utf8' });
  const res = await open(url);
  const total = Number(res.headers['content-length'] || 0);
  let got = 0;
  let lastPct = -1;
  res.on('data', (c) => {
    got += c.length;
    const pct = total ? Math.floor((got * 100) / total) : -1;
    if (pct >= 0 && pct % 10 === 0 && pct !== lastPct) {
      lastPct = pct;
      process.stderr.write(`  ${src}: ${pct} % (${Math.round(got / 1e6)} MB)\n`);
    }
  });
  const lines = createInterface({ input: res.pipe(createGunzip()), crlfDelay: Infinity });
  let header = null;
  let idx = {};
  let rows = 0;
  let kept = 0;
  for await (const line of lines) {
    if (!header) {
      header = line.split('\t');
      idx = Object.fromEntries(KEEP.map((k) => [k, header.indexOf(k)]).filter(([, i]) => i >= 0));
      if (!('code' in idx)) throw new Error('La descarga no trae la columna code');
      continue;
    }
    rows++;
    const cols = line.split('\t');
    const code = cols[idx.code] ?? '';
    const countries = idx.countries_tags >= 0 ? cols[idx.countries_tags] ?? '' : '';
    if (!code.startsWith('775') && !/(^|,)en:peru(,|$)/.test(countries)) continue;
    const row = { source: src };
    for (const [k, i] of Object.entries(idx)) if (cols[i]) row[k] = cols[i];
    out.write(JSON.stringify(row) + '\n');
    kept++;
  }
  await new Promise((r) => out.end(r));
  process.stderr.write(`${src}: ${rows} filas leídas, ${kept} de Perú → ${outPath}\n`);
}

const arg = process.argv[2] ?? 'todas';
for (const src of arg === 'todas' ? Object.keys(SOURCES) : [arg]) await extract(src);
