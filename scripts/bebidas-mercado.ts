/**
 * Recolector de bebidas alcohólicas con precios (bloque 263). Corre en la PC, nunca en el navegador:
 *   npm run bebidas:mercado
 * Recorre las categorías de vinos, licores, cervezas y espumantes de Plaza Vea, Makro, Wong y Metro (catálogo VTEX
 * público, 50 por página) y busca por términos en Tottus. Guarda nombre, marca, tamaño, tipo, EAN si hay, precio,
 * precio normal y enlace en .cache/bebidas/ (datos de terceros: uso interno, nunca al repositorio). Respeta robots.txt,
 * se identifica y va a 1 consulta cada 2 s por tienda (las tiendas van en paralelo). Luego:
 *   bash scripts/db-apply.sh --bebidas   (respalda y carga market_drinks + las fichas «mercado» del catálogo base)
 * Opcionales: BEBIDAS_TIENDAS (p. ej. «plazavea,tottus»), BEBIDAS_PAGINAS (tope de páginas por categoría o término).
 */
import { it } from 'vitest';
import { MARKET_AGENT, robotsAllows, waitBefore } from '../src/domain/marketPrices';
import {
  DRINK_STORES,
  TOTTUS_DRINK_TERMS,
  TOTTUS_MAX_PAGES,
  VTEX_MAX_FROM,
  VTEX_PAGE,
  dedupeDrinks,
  drinkSummary,
  drinksToCatalog,
  marketDrinksLoadSql,
  parseTottusDrinks,
  parseVtexDrinks,
  tottusTermPath,
  vtexCategoryPath,
  type DrinkStore,
  type MarketDrink,
} from '../src/domain/liquorCatalog';
import { catalogLoadSql } from '../src/domain/offImport';

interface NodeFs {
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
  mkdirSync(p: string, o: { recursive: boolean }): void;
}
declare const process: { env: Record<string, string | undefined> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('recolecta bebidas alcohólicas con precios', async () => {
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
  const only = (process.env.BEBIDAS_TIENDAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const maxPages = Number(process.env.BEBIDAS_PAGINAS) || Infinity;
  const stores = DRINK_STORES.filter((s) => !only.length || only.includes(s.id));
  const headers = { 'user-agent': MARKET_AGENT, accept: 'application/json' };
  const all: MarketDrink[] = [];
  const summary: Record<string, { consultas: number; errores: number; robots: string }> = {};

  await Promise.all(
    stores.map(async (store: DrinkStore) => {
      const s = (summary[store.id] = { consultas: 0, errores: 0, robots: '' });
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
      if (store.kind === 'vtex') {
        for (const cat of store.categories) {
          for (let from = 0, page = 0; from <= VTEX_MAX_FROM && page < maxPages; from += VTEX_PAGE, page++) {
            const json = await ask(vtexCategoryPath(cat, from));
            if (json === undefined) return;
            if (!Array.isArray(json) || json.length === 0) break;
            all.push(...parseVtexDrinks(json, store, new Date().toISOString()));
            if (json.length < VTEX_PAGE) break;
          }
        }
      } else {
        for (const term of TOTTUS_DRINK_TERMS) {
          for (let page = 1; page <= Math.min(TOTTUS_MAX_PAGES, maxPages); page++) {
            const json = await ask(tottusTermPath(term, page));
            if (json === undefined) return;
            const r = parseTottusDrinks(json, store, new Date().toISOString());
            all.push(...r.drinks);
            if (page * 48 >= r.total) break;
          }
        }
      }
    }),
  );

  const drinks = dedupeDrinks(all);
  const at = new Date().toISOString();
  const catalog = drinksToCatalog(drinks, at);
  const dir = '.cache/bebidas';
  fs.mkdirSync(dir, { recursive: true });
  const day = at.slice(0, 10);
  fs.writeFileSync(`${dir}/bebidas-${day}.json`, JSON.stringify(drinks, null, 1), 'utf8');
  fs.writeFileSync(`${dir}/carga-bebidas.sql`, marketDrinksLoadSql(drinks).join(''), 'utf8');
  fs.writeFileSync(`${dir}/carga-catalogo.sql`, catalogLoadSql(catalog).join(''), 'utf8');
  console.log(JSON.stringify({ consultas: summary, resumen: drinkSummary(drinks, catalog), archivo: `${dir}/bebidas-${day}.json` }, null, 2));
});
