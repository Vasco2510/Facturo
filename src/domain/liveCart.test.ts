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
  type LiveSnapshot,
} from './liveCart';
import { LiveCartStore, doLiveStore, type LiveDoStorage } from '../../worker/liveCartStore';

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
