/**
 * Durable Object del carrito en vivo (bloque 255): un objeto por carrito (por su id), tipo SQLite, gratis en el plan
 * Free. Guarda el registro y pone una alarma para la hora en que vence: a esa hora se borra todo, así no queda nada
 * guardado de más (60 minutos sin confirmar, 7 días confirmada). Va declarado en `wrangler.jsonc`.
 *
 * Bloque 260: los celulares de los clientes se conectan por WebSocket con la API de hibernación (el objeto no queda
 * despierto ni se cobra mientras espera); cada vez que la caja cambia el carrito se manda la vista nueva a todos.
 *
 * Rutas internas (solo las llama este Worker):  GET /rec → registro|null   PUT /rec (cuerpo: registro)   GET /ws
 */
import { LIVE_ID_RE, viewOf, type LiveRecord, type LiveStore } from '../src/domain/liveCart';
import { clientKey, type Limiter } from '../src/domain/apiGuard';
import type { DoNamespace } from './preciosStore';

export interface LiveDoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}

/** Lo poco que se usa de un WebSocket de Cloudflare. */
export interface LiveSocket {
  send(message: string): void;
  close(code?: number, reason?: string): void;
}

export interface LiveDoState {
  storage: LiveDoStorage;
  /** API de hibernación de Cloudflare (`ctx.acceptWebSocket` / `ctx.getWebSockets`). */
  acceptWebSocket?(ws: LiveSocket): void;
  getWebSockets?(): LiveSocket[];
}

/** Crea el par de sockets y la respuesta 101; se inyecta en las pruebas (Node no tiene `WebSocketPair`). */
export interface SocketMaker {
  pair(): { client: LiveSocket; server: LiveSocket };
  upgrade(client: LiveSocket): Response;
}

interface CfPairCtor {
  new (): { 0: LiveSocket; 1: LiveSocket };
}

const cloudflareSockets: SocketMaker = {
  pair() {
    const Pair = (globalThis as unknown as { WebSocketPair: CfPairCtor }).WebSocketPair;
    const p = new Pair();
    return { client: p[0], server: p[1] };
  },
  upgrade: (client) => new Response(null, { status: 101, webSocket: client } as ResponseInit),
};

const KEY = 'rec';
const MAX_SOCKETS = 20;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export class LiveCartStore {
  constructor(
    private readonly state: LiveDoState,
    _env?: unknown,
    private readonly now: () => number = Date.now,
    private readonly sockets: SocketMaker = cloudflareSockets,
  ) {}

  private async current(): Promise<LiveRecord | null> {
    const r = await this.state.storage.get<LiveRecord>(KEY);
    if (r && r.expiresAt <= this.now()) {
      await this.state.storage.deleteAll();
      return null;
    }
    return r ?? null;
  }

  private broadcast(r: LiveRecord): void {
    const msg = JSON.stringify(viewOf(r));
    for (const ws of this.state.getWebSockets?.() ?? []) {
      try {
        ws.send(msg);
      } catch {
        /* un celular que ya se fue */
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/ws') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return reply({ error: 'Se espera un WebSocket.' }, 426);
      if (!this.state.acceptWebSocket) return reply({ error: 'Sin WebSocket.' }, 501);
      const r = await this.current();
      if (!r) return reply({ error: 'Este enlace no existe o ya venció.' }, 404);
      if ((this.state.getWebSockets?.() ?? []).length >= MAX_SOCKETS) return reply({ error: 'Demasiadas conexiones.' }, 429);
      const { client, server } = this.sockets.pair();
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify(viewOf(r)));
      return this.sockets.upgrade(client);
    }
    if (pathname !== '/rec') return reply({ error: 'No existe.' }, 404);
    if (request.method === 'GET') return reply(await this.current());
    if (request.method === 'PUT') {
      const r = (await request.json()) as LiveRecord;
      if (typeof r?.id !== 'string' || typeof r.expiresAt !== 'number') return reply({ ok: false }, 400);
      const before = await this.state.storage.get<LiveRecord>(KEY);
      await this.state.storage.put(KEY, r);
      await this.state.storage.setAlarm(r.expiresAt);
      // Solo un cambio de la venta se manda (una visita nueva no cambia la versión).
      if (!before || before.version !== r.version || before.status !== r.status) this.broadcast(r);
      return reply({ ok: true });
    }
    return reply({ error: 'Método no permitido.' }, 405);
  }

  /** El celular del cliente no manda nada útil: se contesta el «ping» para que la conexión siga viva. */
  webSocketMessage(ws: LiveSocket, message: string | ArrayBuffer): void {
    if (message === 'ping') ws.send('pong');
  }

  webSocketClose(ws: LiveSocket, code: number): void {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'Hasta luego');
    } catch {
      /* ya cerrado */
    }
  }

  /** Cloudflare la llama a la hora de vencer: se cierran las conexiones y se borra el carrito entero. */
  async alarm(): Promise<void> {
    for (const ws of this.state.getWebSockets?.() ?? []) {
      try {
        ws.close(1000, 'El enlace venció');
      } catch {
        /* ya cerrado */
      }
    }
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

export const LIVE_SOCKET_RE = /^\/api\/vivo\/([A-Za-z0-9_-]{22})\/ws$/;

/**
 * `GET /api/vivo/<id>/ws`: solo desde una página de este mismo sitio (cabecera Origin), con el límite de lecturas por
 * IP; se pasa al objeto del carrito, que acepta el WebSocket. Devuelve null si la ruta no es esta.
 */
export async function liveSocketRoute(request: Request, ns: DoNamespace, limiter: Limiter, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url);
  const id = LIVE_SOCKET_RE.exec(url.pathname)?.[1];
  if (!id || !LIVE_ID_RE.test(id)) return null;
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return reply({ error: 'Se espera un WebSocket.' }, 426);
  const origin = request.headers.get('origin');
  if (!origin || new URL(origin).host !== url.host) return reply({ error: 'Solo desde la página de la compra.' }, 403);
  try {
    if (!(await limiter(clientKey(request.headers), now)).ok) return reply({ error: 'Muchas conexiones: espera un momento.' }, 429);
  } catch {
    /* si el contador falla, se deja pasar */
  }
  return ns.get(ns.idFromName(id)).fetch(`${BASE}/ws`, { headers: request.headers });
}

