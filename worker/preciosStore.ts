/**
 * Durable Object de precios (bloque 239): un solo objeto («global») guarda, de forma exacta y persistente, cuántos
 * créditos usó cada buscador web en el mes y lo que dijo la web de cada producto (7 días). Cloudflare atiende sus
 * pedidos de a uno, así que dos consultas a la vez nunca gastan el mismo crédito dos veces. Va declarado en
 * `wrangler.jsonc` (`durable_objects` + `migrations`, tipo SQLite: gratis en el plan Free; no hay que crear nada).
 *
 * Rutas internas (solo las llama este Worker, no se publican):
 *   POST /credito?id=tavily → { ok }      GET /uso → uso del mes
 *   GET /web?k=…           → entrada|null PUT /web?k=…  (cuerpo: entrada)
 */
import { monthUsage, takeCredit, webEntryFresh, type CounterStore, type WebBudget, type WebCache, type WebCacheEntry } from '../src/domain/webBudget';
import { WEB_PROVIDERS, type WebProviderId } from '../src/domain/webSearch';

export interface DoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export interface DoState {
  storage: DoStorage;
}

const PROVIDER_IDS = new Set<string>(WEB_PROVIDERS.map((p) => p.id));
const MAX_ENTRY_BYTES = 16_000;

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export class PreciosStore {
  private readonly counters: CounterStore;

  constructor(
    private readonly state: DoState,
    _env?: unknown,
    private readonly now: () => number = Date.now,
  ) {
    this.counters = { get: (k) => state.storage.get<number>(k), put: (k, v) => state.storage.put(k, v) };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = this.now();
    if (url.pathname === '/credito' && request.method === 'POST') {
      const id = url.searchParams.get('id') ?? '';
      if (!PROVIDER_IDS.has(id)) return reply({ ok: false }, 400);
      return reply({ ok: await takeCredit(this.counters, id as WebProviderId, now) });
    }
    if (url.pathname === '/uso' && request.method === 'GET') return reply(await monthUsage(this.counters, now));
    const key = url.searchParams.get('k') ?? '';
    if (url.pathname === '/web' && key.startsWith('web:') && key.length <= 200) {
      if (request.method === 'GET') {
        const entry = await this.state.storage.get<WebCacheEntry>(key);
        if (entry && !webEntryFresh(entry, now)) {
          await this.state.storage.delete(key);
          return reply(null);
        }
        return reply(entry ?? null);
      }
      if (request.method === 'PUT') {
        const text = await request.text();
        if (text.length > MAX_ENTRY_BYTES) return reply({ ok: false }, 413);
        const entry = JSON.parse(text) as WebCacheEntry;
        if (typeof entry?.at !== 'number' || !Array.isArray(entry.prices)) return reply({ ok: false }, 400);
        await this.state.storage.put(key, entry);
        return reply({ ok: true });
      }
    }
    return reply({ error: 'No existe.' }, 404);
  }
}

/** Lo mínimo del binding de Durable Objects que usa el Worker. */
export interface DoNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> };
}

const BASE = 'https://precios.do';

/** Presupuesto y caché web sobre el objeto «global». Si el objeto no responde: sin crédito y sin caché. */
export function doWebStore(ns: DoNamespace): { budget: WebBudget; cache: WebCache } {
  const stub = () => ns.get(ns.idFromName('global'));
  return {
    budget: {
      take: async (id) => {
        const r = await stub().fetch(`${BASE}/credito?id=${encodeURIComponent(id)}`, { method: 'POST' });
        return r.ok && ((await r.json()) as { ok?: unknown }).ok === true;
      },
    },
    cache: {
      get: async (k) => {
        const r = await stub().fetch(`${BASE}/web?k=${encodeURIComponent(k)}`);
        return r.ok ? (((await r.json()) as WebCacheEntry | null) ?? undefined) : undefined;
      },
      put: async (k, entry) => {
        await stub().fetch(`${BASE}/web?k=${encodeURIComponent(k)}`, { method: 'PUT', body: JSON.stringify(entry) });
      },
    },
  };
}
