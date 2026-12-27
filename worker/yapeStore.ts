/**
 * Durable Object del buzón de yapeos (bloque 267): un objeto por buzón (por su id), tipo SQLite, gratis en el plan
 * Free. Guarda el registro (token como SHA-256, yapeos de los últimos 40 días). Va declarado en `wrangler.jsonc`.
 *
 * Rutas internas (solo las llama este Worker):  GET /rec → registro|null   PUT /rec (cuerpo: registro)
 */
import type { YapeInboxRecord, YapeInboxStore } from '../src/domain/yapeInbox';
import type { DoNamespace } from './preciosStore';

export interface YapeDoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

const KEY = 'rec';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export class YapeInboxStoreDo {
  constructor(private readonly state: { storage: YapeDoStorage }) {}

  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== '/rec') return reply({ error: 'No existe.' }, 404);
    if (request.method === 'GET') return reply((await this.state.storage.get<YapeInboxRecord>(KEY)) ?? null);
    if (request.method === 'PUT') {
      const r = (await request.json()) as YapeInboxRecord;
      if (typeof r?.id !== 'string' || typeof r.tokenHash !== 'string' || !Array.isArray(r.yapeos)) return reply({ ok: false }, 400);
      await this.state.storage.put(KEY, r);
      return reply({ ok: true });
    }
    return reply({ error: 'Método no permitido.' }, 405);
  }
}

const BASE = 'https://yapeos.do';

/** El almacén del manejador sobre un objeto por buzón. */
export function doYapeStore(ns: DoNamespace): YapeInboxStore {
  const stub = (id: string) => ns.get(ns.idFromName(id));
  return {
    get: async (id) => {
      const r = await stub(id).fetch(`${BASE}/rec`);
      return r.ok ? (((await r.json()) as YapeInboxRecord | null) ?? undefined) : undefined;
    },
    put: async (record) => {
      const r = await stub(record.id).fetch(`${BASE}/rec`, { method: 'PUT', body: JSON.stringify(record) });
      if (!r.ok) throw new Error('No se pudo guardar el buzón de yapeos');
    },
  };
}
