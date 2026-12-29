import { describe, expect, it } from 'vitest';
import { windowLimiter } from './apiGuard';
import { localDayKey } from './closing';
import {
  addYapeo,
  cleanYapeos,
  forwardedText,
  isDuplicate,
  matchingYapeo,
  memoryYapeStore,
  parseInboxLink,
  parseYapeNotification,
  YAPE_KEEP_MS,
  yapeInboxApi,
  yapeoReference,
  yapeosOfDay,
  yapeReconcile,
  type Yapeo,
} from './yapeInbox';
import { YapeInboxStoreDo, doYapeStore } from '../../worker/yapeStore';


const AT = Date.parse('2026-12-27T15:00:00Z');

describe('lector de notificaciones de Yape (bloque 267)', () => {
  it('lee monto, nombre y código en las formas conocidas', () => {
    expect(parseYapeNotification({ title: 'Yape', text: 'Juan P. Pérez te envió un pago por S/ 25.00. El código de seguridad es: 427' }, AT)).toMatchObject({
      amountCents: 2500,
      name: 'Juan P. Pérez',
      code: '427',
      at: AT,
    });
    expect(parseYapeNotification({ text: '¡Yapeo recibido! Recibiste un yape de S/ 12.50 de Ana María' }, AT)).toMatchObject({ amountCents: 1250, name: 'Ana María' });
    expect(parseYapeNotification({ text: 'Confirmación de Pago · Yape de Rosa Q. por S/ 1,250.50' }, AT)).toMatchObject({ amountCents: 125050, name: 'Rosa Q.' });
    expect(parseYapeNotification({ text: 'Te yapearon S/.8' }, AT)).toMatchObject({ amountCents: 800, name: '' });
    expect(parseYapeNotification({ text: 'Yape: Luis te yapeó S/ 3,50' }, AT)).toMatchObject({ amountCents: 350, name: 'Luis' });
  });

  it('descarta lo que no es dinero recibido', () => {
    expect(parseYapeNotification({ text: 'Juan ha solicitado un pago por S/100' }, AT)).toBeNull();
    expect(parseYapeNotification({ text: 'Yapeaste S/ 20.00 a Bodega Rosa' }, AT)).toBeNull();
    expect(parseYapeNotification({ text: 'Yape: participa del sorteo y gana S/ 500' }, AT)).toBeNull();
    expect(parseYapeNotification({ text: 'WhatsApp: hola, ¿a cuánto el arroz?' }, AT)).toBeNull();
    expect(parseYapeNotification({ text: 'Yape: tienes una nueva actualización' }, AT)).toBeNull();
    expect(parseYapeNotification({ text: '' }, AT)).toBeNull();
  });

  it('lo que manda la app de reenvío: JSON o texto plano', () => {
    expect(forwardedText('{"title":"Yape","text":"Ana te envió S/ 5"}')).toEqual({ text: 'Ana te envió S/ 5', title: 'Yape' });
    expect(forwardedText('{"mensaje":"Ana te envió S/ 5"}')).toEqual({ text: 'Ana te envió S/ 5' });
    expect(forwardedText('Ana te envió S/ 5')).toEqual({ text: 'Ana te envió S/ 5' });
    expect(forwardedText('{"otro":1}')).toBeNull();
    expect(forwardedText('  ')).toBeNull();
  });

  it('repetidos, 40 días y cuadre', () => {
    const a: Yapeo = { id: 'a', amountCents: 500, name: 'Ana', code: '111', at: AT, raw: 'x' };
    expect(isDuplicate([a], { ...a, at: AT + 60_000 })).toBe(true);
    expect(isDuplicate([a], { ...a, raw: 'y', code: '222', at: AT + 60_000 })).toBe(false);
    expect(isDuplicate([a], { ...a, at: AT + 10 * 60_000 })).toBe(false);
    expect(addYapeo([a], { ...a, id: 'b', at: AT + YAPE_KEEP_MS }, AT + YAPE_KEEP_MS).map((y) => y.id)).toEqual(['b']);
    const day = localDayKey(new Date(AT).toISOString());
    const next = { ...a, id: 'c', amountCents: 300, at: AT + 24 * 3600_000 };
    expect(yapeosOfDay([a, next], day, localDayKey)).toMatchObject({ count: 1, totalCents: 500 });
    expect(yapeReconcile(800, 800).diffCents).toBe(0);
    expect(yapeReconcile(1000, 800).text).toMatch(/S\/ 2\.00 más/);
    expect(yapeReconcile(500, 800).text).toMatch(/Faltan S\/ 3\.00/);
    expect(matchingYapeo([a, { ...a, id: 'd', at: AT + 5 }], 500, AT)?.id).toBe('d');
    expect(matchingYapeo([a], 500, AT + 1)).toBeNull();
    expect(matchingYapeo([a], 500, AT, new Set(['a']))).toBeNull();
    expect(yapeoReference(a)).toBe('Yape de Ana · cód. 111');
    expect(cleanYapeos([a, { id: 1 }, null])).toEqual([a]);
    expect(parseInboxLink('{"id":"abcdefghijklmnopqrstuv","token":"corto"}')).toBeNull();
    expect(parseInboxLink(JSON.stringify({ id: 'abcdefghijklmnopqrstuv', token: 'x'.repeat(43) }))).toEqual({ id: 'abcdefghijklmnopqrstuv', token: 'x'.repeat(43) });
  });
});

describe('buzón de yapeos /api/yapeos (bloque 267)', () => {
  const make = () => {
    let now = AT;
    const api = yapeInboxApi({ store: memoryYapeStore(), limiters: { create: windowLimiter(10), post: windowLimiter(120), read: windowLimiter(240) }, now: () => now });
    return { api, tick: (ms: number) => (now += ms) };
  };
  const app = { origin: 'https://facturo.test', 'sec-fetch-site': 'same-origin' };

  it('crear solo desde la app; reenviar y leer solo con la clave', async () => {
    const { api, tick } = make();
    expect((await api(new Request('https://facturo.test/api/yapeos', { method: 'POST', headers: { origin: 'https://otro.test' } }))).status).toBe(403);
    const created = await api(new Request('https://facturo.test/api/yapeos', { method: 'POST', headers: app }));
    expect(created.status).toBe(201);
    const { id, token } = (await created.json()) as { id: string; token: string };
    const url = `https://facturo.test/api/yapeos/${id}`;

    // El celular reenvía (sin Origin: es otra app) con la clave en la cabecera.
    const post = (body: string, auth = `Bearer ${token}`, u = url) => api(new Request(u, { method: 'POST', headers: { authorization: auth }, body }));
    expect((await post('Ana te envió S/ 5', 'Bearer ' + 'x'.repeat(43))).status).toBe(403);
    const first = await post(JSON.stringify({ title: 'Yape', text: 'Ana Ruiz te envió un pago por S/ 4.80. Código de seguridad: 321' }));
    expect(first.status).toBe(201);
    expect(((await first.json()) as { yapeo: Yapeo }).yapeo).toMatchObject({ amountCents: 480, name: 'Ana Ruiz', code: '321' });
    tick(30_000);
    // El mismo aviso otra vez no suma; una solicitud de pago tampoco; la clave también puede ir en la dirección.
    const dup = (await (await post(JSON.stringify({ title: 'Yape', text: 'Ana Ruiz te envió un pago por S/ 4.80. Código de seguridad: 321' }))).json()) as { motivo: string };
    expect(dup.motivo).toMatch(/Repetido/);
    expect((await post('Ana ha solicitado un pago por S/ 9', '', `${url}?clave=${token}`)).status).toBe(200);
    tick(60_000);
    expect((await post('Luis te yapeó S/ 2.00', '', `${url}?clave=${token}`)).status).toBe(201);

    expect((await api(new Request(url))).status).toBe(403);
    const read = (await (await api(new Request(url, { headers: { authorization: `Bearer ${token}` } }))).json()) as { yapeos: Yapeo[]; ignored: number };
    expect(read.yapeos.map((y) => y.amountCents)).toEqual([480, 200]);
    expect(read.ignored).toBe(1);
    const since = (await (await api(new Request(`${url}?desde=${AT + 1}`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { yapeos: Yapeo[] };
    expect(since.yapeos.map((y) => y.name)).toEqual(['Luis']);
    expect((await api(new Request('https://facturo.test/api/yapeos/corto', { headers: { authorization: `Bearer ${token}` } }))).status).toBe(404);
    expect((await post('x'.repeat(5000))).status).toBe(413);
  });
});

describe('Durable Object del buzón (bloque 267)', () => {
  it('guarda y devuelve el registro; rechaza uno sin forma', async () => {
    const map = new Map<string, unknown>();
    const obj = new YapeInboxStoreDo({ storage: { get: async <T,>(k: string) => map.get(k) as T | undefined, put: async (k, v) => void map.set(k, v) } });
    const store = doYapeStore({ idFromName: (n: string) => n, get: () => ({ fetch: (input: string, init?: RequestInit) => obj.fetch(new Request(input, init)) }) });
    expect(await store.get('abcdefghijklmnopqrstuv')).toBeUndefined();
    const rec = { id: 'abcdefghijklmnopqrstuv', tokenHash: 'h', createdAt: 1, yapeos: [], ignored: 0 };
    await store.put(rec);
    expect(await store.get(rec.id)).toEqual(rec);
    expect((await obj.fetch(new Request('https://yapeos.do/rec', { method: 'PUT', body: '{"id":1}' }))).status).toBe(400);
  });
});
