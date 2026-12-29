/**
 * Recolector de productos de bodega con código de barras y precio (bloque 273). Corre en la PC, nunca en el navegador:
 *   npm run mercado:productos
 * Lee el árbol de categorías público de Plaza Vea, Makro, Wong y Metro (VTEX), elige las subcategorías de bodega
 * (`groceryPaths`: abarrotes, lácteos, bebidas sin alcohol, limpieza, cuidado personal, snacks, galletas, golosinas,
 * embutidos, panadería envasada, comida de mascotas) y las recorre de 50 en 50. Guarda nombre, marca, tamaño,
 * categoría, EAN, precio, precio normal y enlace en .cache/mercado/ (datos de terceros: uso interno, nunca al
 * repositorio). Respeta robots.txt, se identifica y va a 1 consulta cada 2 s por tienda (las tiendas en paralelo).
 * Luego:
 *   bash scripts/db-apply.sh --mercado   (respalda; fichas «mercado» al catálogo base + precios de los códigos que la
 *                                          bodega ya tiene; repetible: tras registrar productos, correrlo otra vez)
 * Opcionales: MERCADO_TIENDAS (p. ej. «plazavea,wong»), MERCADO_PAGINAS (tope de páginas por subcategoría).
 */
import { it } from 'vitest';
import { MARKET_AGENT, robotsAllows, waitBefore } from '../src/domain/marketPrices';
import {
  GROCERY_STORES,
  VTEX_MAX_FROM,
  VTEX_PAGE,
  categoryTreePath,
  dedupeGroceries,
  groceriesToCatalog,
  groceriesToMarketPrices,
  groceryPaths,
  grocerySummary,
  ownMarketPricesSql,
  parseVtexGroceries,
  vtexGroceryPath,
  type GroceryStore,
  type MarketGrocery,
} from '../src/domain/groceryCatalog';
import { catalogLoadSql } from '../src/domain/offImport';

interface NodeFs {
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
  mkdirSync(p: string, o: { recursive: boolean }): void;
}
declare const process: { env: Record<string, string | undefined> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('recolecta productos de bodega con código y precio', async () => {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
  const only = (process.env.MERCADO_TIENDAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const maxPages = Number(process.env.MERCADO_PAGINAS) || Infinity;
  const stores = GROCERY_STORES.filter((s) => !only.length || only.includes(s.id));
  const headers = { 'user-agent': MARKET_AGENT, accept: 'application/json' };
  const all: MarketGrocery[] = [];
  const summary: Record<string, { consultas: number; errores: number; robots: string; subcategorias: number; productos: number }> = {};

  await Promise.all(
    stores.map(async (store: GroceryStore) => {
      const s = (summary[store.id] = { consultas: 0, errores: 0, robots: '', subcategorias: 0, productos: 0 });
      let robots: { status: number; text: string } | null = null;
      try {
        const r = await fetch(`${store.base}/robots.txt`, { headers, signal: AbortSignal.timeout(15_000) });
        robots = { status: r.status, text: await r.text() };
      } catch {
        robots = null;
      }
      s.robots = robots ? `HTTP ${robots.status}` : 'sin respuesta';
      let last: number | undefined;
      const ask = async (path: string): Promise<unknown> => {
        if (!robotsAllows(robots, path.split('?')[0])) {
          s.robots += ' (no permite entrar)';
          return undefined;
        }
        for (let attempt = 0; attempt < 2; attempt++) {
          await sleep(waitBefore(last, Date.now()));
          last = Date.now();
          s.consultas++;
          try {
            const res = await fetch(store.base + path, { headers, signal: AbortSignal.timeout(25_000) });
            if (res.status === 429) {
              s.errores++;
              await sleep(60_000); // pidió calma: un minuto y otro intento
              continue;
            }
            if (!res.ok) {
              s.errores++;
              return null;
            }
            return await res.json();
          } catch {
            s.errores++;
          }
        }
        return null;
      };
      const tree = await ask(categoryTreePath);
      if (tree === undefined) return;
      const paths = groceryPaths(tree);
      s.subcategorias = paths.length;
      for (const p of paths) {
        for (let from = 0, page = 0; from <= VTEX_MAX_FROM && page < maxPages; from += VTEX_PAGE, page++) {
          const json = await ask(vtexGroceryPath(p.path, from));
          if (json === undefined) return;
          if (!Array.isArray(json) || json.length === 0) break;
          const got = parseVtexGroceries(json, store, p.category, new Date().toISOString());
          s.productos += got.length;
          all.push(...got);
          if (json.length < VTEX_PAGE) break;
        }
      }
    }),
  );

  const items = dedupeGroceries(all);
  const at = new Date().toISOString();
  const catalog = groceriesToCatalog(items, at);
  const prices = groceriesToMarketPrices(items);
  const dir = '.cache/mercado';
  fs.mkdirSync(dir, { recursive: true });
  const day = at.slice(0, 10);
  fs.writeFileSync(`${dir}/productos-${day}.json`, JSON.stringify(items, null, 1), 'utf8');
  fs.writeFileSync(`${dir}/carga-catalogo.sql`, catalogLoadSql(catalog).join(''), 'utf8');
  fs.writeFileSync(`${dir}/carga-precios.sql`, ownMarketPricesSql(prices), 'utf8');
  console.log(JSON.stringify({ consultas: summary, resumen: grocerySummary(items, catalog, prices), archivo: `${dir}/productos-${day}.json` }, null, 2));
});
