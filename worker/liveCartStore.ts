/**
 * Durable Object del carrito en vivo (bloque 255): un objeto por carrito (por su id), tipo SQLite, gratis en el plan
 * Free. Guarda el registro y pone una alarma para la hora en que vence: a esa hora se borra todo, así no queda nada
 * guardado de más (60 minutos sin confirmar, 7 días confirmada). Va declarado en `wrangler.jsonc`.
 *
 * Rutas internas (solo las llama este Worker):  GET /rec → registro|null   PUT /rec (cuerpo: registro)
 */
import type { LiveRecord, LiveStore } from '../src/domain/liveCart';
import type { DoNamespace } from './preciosStore';

export interface LiveDoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}

const KEY = 'rec';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export class LiveCartStore {
  constructor(
    private readonly state: { storage: LiveDoStorage },
    _env?: unknown,
    private readonly now: () => number = Date.now,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname !== '/rec') return reply({ error: 'No existe.' }, 404);
    if (request.method === 'GET') {
      const r = await this.state.storage.get<LiveRecord>(KEY);
      if (r && r.expiresAt <= this.now()) {
        await this.state.storage.deleteAll();
        return reply(null);
      }
      return reply(r ?? null);
    }
    if (request.method === 'PUT') {
      const r = (await request.json()) as LiveRecord;
      if (typeof r?.id !== 'string' || typeof r.expiresAt !== 'number') return reply({ ok: false }, 400);
      await this.state.storage.put(KEY, r);
      await this.state.storage.setAlarm(r.expiresAt);
      return reply({ ok: true });
    }
    return reply({ error: 'Método no permitido.' }, 405);
  }

  /** Cloudflare la llama a la hora de vencer: se borra el carrito entero. */
  async alarm(): Promise<void> {
    await this.state.storage.deleteAll();
  }
}

const BASE = 'https://vivo.do';

/** El almacén del manejador sobre un objeto por carrito. */
export function doLiveStore(ns: DoNamespace): LiveStore {
  const stub = (id: string) => ns.get(ns.idFromName(id));
  return {
    get: async (id) => {
      const r = await stub(id).fetch(`${BASE}/rec`);
      return r.ok ? (((await r.json()) as LiveRecord | null) ?? undefined) : undefined;
    },
    put: async (record) => {
      const r = await stub(record.id).fetch(`${BASE}/rec`, { method: 'PUT', body: JSON.stringify(record) });
      if (!r.ok) throw new Error('No se pudo guardar el carrito en vivo');
    },
  };
}
