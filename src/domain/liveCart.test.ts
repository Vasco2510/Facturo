import { describe, expect, it } from 'vitest';
import { windowLimiter } from './apiGuard';
import {
  LIVE_CONFIRMED_MS,
  LIVE_OPEN_MS,
  cleanSnapshot,
  liveCartApi,
  liveExpiryText,
  liveIdFromHash,
  liveLink,
  liveSnapshot,
  memoryLiveStore,
  addVisit,
  deviceFromUa,
  liveSocketUrl,
  mergeVisitLog,
  parseVisitLog,
  viewFromSocket,
  visitLabel,
  type LiveSnapshot,
  type LiveVisit,
} from './liveCart';
import { LiveCartStore, doLiveStore, liveSocketRoute, type LiveDoStorage } from '../../worker/liveCartStore';

const ORIGIN = 'https://facturo.test';
const snap: LiveSnapshot = {
  businessName: 'Bodega Rosita',
  lines: [
    { name: 'Inca Kola 500 ml', quantity: 2, unit: 'und', unitPriceCents: 250, totalCents: 500 },
    { name: 'Queso fresco', quantity: 0.25, unit: 'kg', unitPriceCents: 2400, totalCents: 540, note: '−10 %' },
  ],
  discountCents: 40,
  totalCents: 1000,
};

function setup() {
  let t = 1_000_000;
  const now = () => t;
  const store = memoryLiveStore(now);
  const api = liveCartApi({ store, now, limiters: { create: windowLimiter(3), write: windowLimiter(100), read: windowLimiter(100) } });
  const req = (path: string, init: RequestInit & { site?: string } = {}) =>
    api(new Request(ORIGIN + path, { ...init, headers: { 'sec-fetch-site': init.site ?? 'same-origin', 'cf-connecting-ip': '1.2.3.4', ...(init.headers ?? {}) } }));
  const create = async () => (await (await req('/api/vivo', { method: 'POST', body: '{}' })).json()) as { id: string; token: string; expiresAt: number };
  const put = (id: string, token: string, body: unknown) => req(`/api/vivo/${id}`, { method: 'PUT', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } });
  return { req, create, put, advance: (ms: number) => (t += ms), now };
}

describe('carrito en vivo (bloque 255)', () => {
  it('la caja crea un carrito que dura 60 minutos y el cliente lo ve cambiar', async () => {
    const s = setup();
    const c = await s.create();
    expect(c.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(c.expiresAt - s.now()).toBe(LIVE_OPEN_MS);
    const empty = await (await s.req(`/api/vivo/${c.id}`)).json();
    expect(empty).toMatchObject({ status: 'abierta', version: 0, snapshot: null });
    expect((await s.put(c.id, c.token, { snapshot: snap })).status).toBe(200);
    const view = await (await s.req(`/api/vivo/${c.id}?v=0`)).json();
    expect(view).toMatchObject({ version: 1, snapshot: { totalCents: 1000, lines: [{ name: 'Inca Kola 500 ml' }, { unit: 'kg' }] } });
    expect(await (await s.req(`/api/vivo/${c.id}?v=1`)).json()).toMatchObject({ same: true, version: 1 });
  });

  it('confirmada dura 7 días desde la confirmación y ya no cambia', async () => {
    const s = setup();
    const c = await s.create();
    await s.put(c.id, c.token, { snapshot: snap });
    s.advance(50 * 60_000);
    const link = `${ORIGIN}/#boleta=abc_DEF-123`;
    const r = await (await s.put(c.id, c.token, { status: 'confirmada', confirmation: { saleNumber: 7, boletaLink: link } })).json();
    expect(r.expiresAt - s.now()).toBe(LIVE_CONFIRMED_MS);
    s.advance(20 * 60_000); // pasó la hora: confirmada sigue
    expect(await (await s.req(`/api/vivo/${c.id}`)).json()).toMatchObject({ status: 'confirmada', confirmation: { saleNumber: 7, boletaLink: link } });
    expect((await s.put(c.id, c.token, { snapshot: snap })).status).toBe(409);
    s.advance(LIVE_CONFIRMED_MS);
    expect((await s.req(`/api/vivo/${c.id}`)).status).toBe(404);
  });

  it('sin confirmar vence a los 60 minutos; cancelada también', async () => {
    const s = setup();
    const c = await s.create();
    await s.put(c.id, c.token, { snapshot: snap });
    await s.put(c.id, c.token, { status: 'cancelada' });
    expect(await (await s.req(`/api/vivo/${c.id}`)).json()).toMatchObject({ status: 'cancelada' });
    s.advance(LIVE_OPEN_MS);
    expect([404, 410]).toContain((await s.req(`/api/vivo/${c.id}`)).status);
  });

  it('solo la caja con su token cambia el carrito, y solo desde la app', async () => {
    const s = setup();
    const c = await s.create();
    expect((await s.put(c.id, 'x'.repeat(43), { snapshot: snap })).status).toBe(403);
    expect((await s.req('/api/vivo', { method: 'POST', body: '{}', site: 'cross-site' })).status).toBe(403);
    expect((await s.req(`/api/vivo/${c.id}`, { method: 'PUT', body: '{}', site: 'cross-site', headers: { authorization: `Bearer ${c.token}` } })).status).toBe(403);
    expect((await s.req('/api/vivo/no-existe')).status).toBe(404);
    expect((await s.put(c.id, c.token, { status: 'confirmada', confirmation: { saleNumber: 1 } })).status).toBe(400); // sin productos
    expect((await s.put(c.id, c.token, { snapshot: { ...snap, totalCents: 1 } })).status).toBe(400); // no cuadra
  });

  it('límite de carritos nuevos por IP', async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) await s.create();
    expect((await s.req('/api/vivo', { method: 'POST', body: '{}' })).status).toBe(429);
  });

  it('lo que manda la caja: sin datos del cliente, nombres recortados y descuento de la venta aparte', () => {
    const out = liveSnapshot(' Bodega ', [{ name: 'Arroz', quantity: 1, unitPriceCents: 450, grossCents: 450, lineDiscountCents: 50, note: 'Promo' }], 40, 360);
    expect(out).toEqual({ businessName: 'Bodega', lines: [{ name: 'Arroz', quantity: 1, unit: 'und', unitPriceCents: 450, totalCents: 400, note: 'Promo' }], discountCents: 40, totalCents: 360 });
    expect(cleanSnapshot(out)).toEqual(out);
    expect(cleanSnapshot({ ...out, lines: [{ ...out.lines[0], quantity: -1 }] })).toBeNull();
    expect(cleanSnapshot({ ...out, cliente: 'DNI 1234' })).not.toHaveProperty('cliente');
  });

  it('enlace, hash y textos del vencimiento', () => {
    const id = 'abcdefghijklmnopqrstuv';
    expect(liveLink(`${ORIGIN}/`, id)).toBe(`${ORIGIN}/#vivo=${id}`);
    expect(liveIdFromHash(`#vivo=${id}`)).toBe(id);
    expect(liveIdFromHash('#vivo=corto')).toBeNull();
    expect(liveExpiryText({ status: 'abierta', expiresAt: 61 * 60_000 }, 7 * 60_000)).toBe('Este enlace se borra en 54 min si la venta no se confirma');
    expect(liveExpiryText({ status: 'confirmada', expiresAt: new Date(2027, 0, 2).getTime() }, 0)).toBe('Disponible hasta el 02/01/2027');
  });
});

describe('Durable Object del carrito en vivo', () => {
  function fakeStorage() {
    const map = new Map<string, unknown>();
    let alarm: number | null = null;
    const storage: LiveDoStorage = {
      get: async <T,>(k: string) => map.get(k) as T | undefined,
      put: async (k, v) => void map.set(k, v),
      deleteAll: async () => map.clear(),
      setAlarm: async (at) => void (alarm = at),
    };
    return { storage, map, alarm: () => alarm };
  }

  it('guarda el carrito, pone la alarma al vencer y la alarma lo borra todo', async () => {
    const st = fakeStorage();
    const obj = new LiveCartStore({ storage: st.storage }, undefined, () => 5);
    const ns = { idFromName: (n: string) => n, get: () => ({ fetch: (input: string, init?: RequestInit) => obj.fetch(new Request(input, init)) }) };
    const store = doLiveStore(ns);
    const rec = { id: 'abcdefghijklmnopqrstuv', tokenHash: 'h', createdAt: 0, expiresAt: 100, status: 'abierta' as const, version: 0, snapshot: null };
    await store.put(rec);
    expect(st.alarm()).toBe(100);
    expect(await store.get(rec.id)).toEqual(rec);
    await obj.alarm();
    expect(st.map.size).toBe(0);
    expect(await store.get(rec.id)).toBeUndefined();
  });
});

describe('bloque 260: WebSocket y visitas', () => {
  const ANDROID_OLD = 'Mozilla/5.0 (Linux; Android 13; SM-A155M Build/TP1A.220624.014) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
  const ANDROID_NEW = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

  it('lee marca, modelo, sistema y navegador del celular', () => {
    expect(deviceFromUa(ANDROID_OLD)).toEqual({ brand: 'Samsung', model: 'SM-A155M', os: 'Android 13', browser: 'Chrome' });
    // Chrome nuevo esconde el modelo («K»): la pista de userAgentData lo trae.
    expect(deviceFromUa(ANDROID_NEW)).toMatchObject({ model: '¿?', os: 'Android 10' });
    expect(deviceFromUa(ANDROID_NEW, { model: 'Redmi Note 12' })).toMatchObject({ brand: 'Xiaomi', model: 'Redmi Note 12' });
    expect(deviceFromUa(IPHONE)).toEqual({ brand: 'Apple', model: 'iPhone', os: 'iOS 17', browser: 'Safari' });
    expect(deviceFromUa('Mozilla/5.0 (Linux; Android 12; moto g(30)) AppleWebKit/537.36 Chrome/119 Mobile Safari/537.36 Instagram 300.0')).toMatchObject({ brand: 'Motorola', browser: 'Instagram' });
    expect(visitLabel({ brand: 'Samsung', model: 'SM-A155M', os: 'Android 13', browser: 'Chrome' })).toBe('Samsung SM-A155M · Android 13 · Chrome');
    expect(visitLabel({ brand: 'Apple', model: 'iPhone', os: 'iOS 17', browser: 'Safari' })).toBe('Apple iPhone · iOS 17 · Safari');
  });

  it('el cliente avisa que abrió el enlace; solo la caja (con su token) ve quién fue', async () => {
    const s = setup();
    const c = await s.create();
    const visit = (device: string, ua = ANDROID_OLD) => s.req(`/api/vivo/${c.id}/visita`, { method: 'POST', body: JSON.stringify({ device }), headers: { 'user-agent': ua } });
    expect((await visit('aaaaaaaaaaaaaaaa')).status).toBe(200);
    s.advance(60_000);
    await visit('aaaaaaaaaaaaaaaa');
    await visit('bbbbbbbbbbbbbbbb', IPHONE);
    expect((await visit('corto')).status).toBe(400);
    expect((await s.req(`/api/vivo/${c.id}/visita`, { method: 'POST', body: '{"device":"cccccccccccccccc"}', site: 'cross-site' })).status).toBe(403);
    expect((await s.req(`/api/vivo/${c.id}/visitas`)).status).toBe(403);
    const r = (await (await s.req(`/api/vivo/${c.id}/visitas`, { headers: { authorization: `Bearer ${c.token}` } })).json()) as { visits: LiveVisit[] };
    expect(r.visits.map((v) => [v.device, v.brand, v.count])).toEqual([['bbbbbbbbbbbbbbbb', 'Apple', 1], ['aaaaaaaaaaaaaaaa', 'Samsung', 2]]);
    expect(r.visits[1].lastAt - r.visits[1].firstAt).toBe(60_000);
    // La vista del cliente nunca lleva las visitas (ni su versión cambia por una visita).
    const view = await (await s.req(`/api/vivo/${c.id}`)).json();
    expect(view).not.toHaveProperty('visits');
    expect(view).toMatchObject({ version: 0 });
    expect(addVisit(r.visits, { device: 'dddddddddddddddd', brand: 'x', model: 'y', os: 'z', browser: 'w' }, 5).length).toBe(3);
    const log = mergeVisitLog(mergeVisitLog([], 'carro1', r.visits), 'carro1', r.visits);
    expect(log).toHaveLength(2);
    expect(parseVisitLog(JSON.stringify(log))).toHaveLength(2);
    expect(parseVisitLog('basura')).toEqual([]);
  });

  it('el objeto manda la vista al conectarse y en cada cambio; una visita no la manda; al vencer cierra todo', async () => {
    const map = new Map<string, unknown>();
    const storage: LiveDoStorage = { get: async <T,>(k: string) => map.get(k) as T | undefined, put: async (k, v) => void map.set(k, v), deleteAll: async () => map.clear(), setAlarm: async () => {} };
    const accepted: { sent: string[]; closed: number | null; send(m: string): void; close(c?: number): void }[] = [];
    const mk = () => {
      const ws = { sent: [] as string[], closed: null as number | null, send(m: string) { this.sent.push(m); }, close(c?: number) { this.closed = c ?? 1000; } };
      return ws;
    };
    const obj = new LiveCartStore(
      { storage, acceptWebSocket: (ws) => void accepted.push(ws as (typeof accepted)[number]), getWebSockets: () => accepted },
      undefined,
      () => 5,
      { pair: () => ({ client: mk(), server: mk() }), upgrade: () => new Response('ok', { status: 200 }) },
    );
    const ns = { idFromName: (n: string) => n, get: () => ({ fetch: (input: string, init?: RequestInit) => obj.fetch(new Request(input, init)) }) };
    const store = doLiveStore(ns);
    const id = 'abcdefghijklmnopqrstuv';
    const upgrade = { headers: { upgrade: 'websocket' } };
    expect((await obj.fetch(new Request('https://vivo.do/ws', upgrade))).status).toBe(404); // aún no existe
    const rec = { id, tokenHash: 'h', createdAt: 0, expiresAt: 100, status: 'abierta' as const, version: 0, snapshot: null };
    await store.put(rec);
    expect((await obj.fetch(new Request('https://vivo.do/ws'))).status).toBe(426);
    expect((await obj.fetch(new Request('https://vivo.do/ws', upgrade))).status).toBe(200);
    expect(viewFromSocket(accepted[0].sent[0])).toMatchObject({ version: 0, status: 'abierta', snapshot: null });
    await store.put({ ...rec, version: 1, snapshot: snap });
    expect(viewFromSocket(accepted[0].sent[1])).toMatchObject({ version: 1, snapshot: { totalCents: 1000 } });
    await store.put({ ...rec, version: 1, snapshot: snap, visits: [] });
    expect(accepted[0].sent).toHaveLength(2);
    expect(JSON.parse(accepted[0].sent[1])).not.toHaveProperty('tokenHash');
    obj.webSocketMessage(accepted[0], 'ping');
    expect(accepted[0].sent.at(-1)).toBe('pong');
    await obj.alarm();
    expect(accepted[0].closed).toBe(1000);
    expect(map.size).toBe(0);
  });

  it('la ruta del Worker exige WebSocket desde el mismo sitio y el mensaje se lee estricto', async () => {
    const calls: string[] = [];
    const ns = { idFromName: (n: string) => n, get: (id: unknown) => ({ fetch: async (input: string) => (calls.push(`${String(id)} ${input}`), new Response('ok')) }) };
    const id = 'abcdefghijklmnopqrstuv';
    const lim = windowLimiter(100);
    const go = (headers: Record<string, string>, path = `/api/vivo/${id}/ws`) => liveSocketRoute(new Request(ORIGIN + path, { headers }), ns, lim);
    expect(await go({}, `/api/vivo/${id}`)).toBeNull();
    expect((await go({ origin: ORIGIN }))!.status).toBe(426);
    expect((await go({ upgrade: 'websocket', origin: 'https://otro.sitio' }))!.status).toBe(403);
    expect((await go({ upgrade: 'websocket', origin: ORIGIN }))!.status).toBe(200);
    expect(calls).toEqual([`${id} https://vivo.do/ws`]);
    expect(liveSocketUrl('https://facturo.test/', id)).toBe(`wss://facturo.test/api/vivo/${id}/ws`);
    expect(liveSocketUrl('http://localhost:5173', id)).toBe(`ws://localhost:5173/api/vivo/${id}/ws`);
    expect(viewFromSocket('pong')).toBeNull();
    expect(viewFromSocket(JSON.stringify({ status: 'abierta', version: 1, expiresAt: 9, snapshot: { ...snap, totalCents: 1 } }))).toBeNull(); // no cuadra
  });
});
