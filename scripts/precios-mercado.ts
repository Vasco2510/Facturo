/**
 * Recolector de precios de la competencia (bloque 227). Corre en la PC, nunca en el navegador:
 *   npm run precios:mercado
 * Lee los productos del último respaldo de la base (`bash scripts/db-backup.sh` → .cache/respaldos/<carpeta>/products.csv;
 * otra carpeta con PRECIOS_RESPALDO=<carpeta>) y busca cada código en Plaza Vea, Metro y Wong (VTEX, por código) y en
 * Tottus (por nombre). Guarda solo nombre, precio, precio normal, disponibilidad, fecha y enlace en .cache/precios/
 * (caché de 3 días: lo ya leído no se vuelve a pedir). Respeta robots.txt, se identifica y va a 1 consulta cada 2 s por
 * tienda. Uso interno: los datos no se republican ni se suben al repositorio.
 * PRECIOS_ARCHIVO=<archivo.csv> usa otro CSV del respaldo (p. ej. catalog_base.csv, para probar con productos reales).
 * Opcionales: PRECIOS_LIMITE (cuántos productos, por defecto todos), PRECIOS_TIENDAS (p. ej. «plazavea,tottus»).
 */
import { it } from 'vitest';
import { parseCsvRows } from '../src/domain/csvImport';
import {
  MARKET_AGENT,
  MARKET_STORES,
  cacheKey,
  isFresh,
  latestPrices,
  marketPricesLoadSql,
  marketTargets,
  parseTottus,
  parseVtex,
  productsFromBackupCsv,
  robotsAllows,
  tottusSearchPath,
  vtexSearchPath,
  waitBefore,
  type MarketCache,
  type MarketPrice,
  type MarketStore,
} from '../src/domain/marketPrices';

interface NodeFs {
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
  existsSync(p: string): boolean;
  readdirSync(p: string): string[];
  mkdirSync(p: string, o: { recursive: boolean }): void;
}
declare const process: { env: Record<string, string | undefined> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('recolecta precios del mercado', async () => {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
  const backups = '.cache/respaldos';
  const folder = process.env.PRECIOS_RESPALDO || (fs.existsSync(backups) ? fs.readdirSync(backups).sort().at(-1) : undefined);
  const csv = process.env.PRECIOS_ARCHIVO || (folder ? `${folder.includes('/') ? folder : `${backups}/${folder}`}/products.csv` : '');
  if (!csv || !fs.existsSync(csv)) throw new Error('No hay respaldo con products.csv: corre antes bash scripts/db-backup.sh');
  const limit = Number(process.env.PRECIOS_LIMITE) || Infinity;
  const targets = marketTargets(productsFromBackupCsv(parseCsvRows(fs.readFileSync(csv, 'utf8')))).slice(0, limit);
  const only = (process.env.PRECIOS_TIENDAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const stores = MARKET_STORES.filter((s) => !only.length || only.includes(s.id));

  const dir = '.cache/precios';
  fs.mkdirSync(dir, { recursive: true });
  const cacheFile = `${dir}/cache.json`;
  const cache: MarketCache = fs.existsSync(cacheFile) ? (JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as MarketCache) : {};
  const save = () => fs.writeFileSync(cacheFile, JSON.stringify(cache), 'utf8');
  const headers = { 'user-agent': MARKET_AGENT, accept: 'application/json' };
  const summary: Record<string, { consultados: number; encontrados: number; deCache: number; errores: number; robots: string }> = {};

  // Cada tienda va en paralelo con las otras, pero dentro de una tienda, una consulta cada 2 s.
  await Promise.all(
    stores.map(async (store: MarketStore) => {
      const s = (summary[store.id] = { consultados: 0, encontrados: 0, deCache: 0, errores: 0, robots: '' });
      let robots: { status: number; text: string } | null = null;
      try {
        const r = await fetch(`${store.base}/robots.txt`, { headers, signal: AbortSignal.timeout(15_000) });
        robots = { status: r.status, text: await r.text() };
      } catch {
        robots = null;
      }
      s.robots = robots ? `HTTP ${robots.status}` : 'sin respuesta';
      let last: number | undefined;
      for (const t of targets) {
        const key = cacheKey(store.id, t.barcode);
        if (isFresh(cache[key], new Date())) {
          s.deCache++;
          continue;
        }
        const path = store.kind === 'vtex' ? vtexSearchPath(t.barcode) : tottusSearchPath(t.label);
        if (!robotsAllows(robots, path.split('?')[0])) {
          s.robots += ' (no permite entrar: se salta)';
          return;
        }
        await sleep(waitBefore(last, Date.now()));
        last = Date.now();
        s.consultados++;
        try {
          const res = await fetch(store.base + path, { headers, signal: AbortSignal.timeout(20_000) });
          if (res.status === 429) {
            s.errores++;
            await sleep(60_000); // pidió calma: un minuto y sigue
            continue;
          }
          if (!res.ok) {
            s.errores++;
            continue;
          }
          const json: unknown = await res.json();
          const at = new Date().toISOString();
          const prices: MarketPrice[] = store.kind === 'vtex' ? parseVtex(json, store.id, t.barcode, at) : [parseTottus(json, t.barcode, t.label, at)].filter((p): p is MarketPrice => !!p);
          cache[key] = { at, prices };
          if (prices.length) s.encontrados++;
          if (s.consultados % 20 === 0) save();
        } catch {
          s.errores++;
        }
      }
    }),
  );
  save();
  const all = latestPrices(cache);
  const day = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(`${dir}/precios-${day}.json`, JSON.stringify(all, null, 1), 'utf8');
  // Para la nube: bash scripts/db-apply.sh --precios carga este archivo (repetible: lo ya cargado no se duplica).
  fs.writeFileSync(`${dir}/carga.sql`, marketPricesLoadSql(all), 'utf8');
  console.log(JSON.stringify({ respaldo: csv, productos: targets.length, tiendas: summary, lecturas: all.length, archivo: `${dir}/precios-${day}.json` }, null, 2));
});
