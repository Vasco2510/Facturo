import { describe, expect, it } from 'vitest';
import {
  PRICE_LIMIT,
  cacheableAnswer,
  clientKey,
  fromOurApp,
  guardPrices,
  priceCacheKey,
  windowLimiter,
  type ResponseCache,
} from './apiGuard';

const URL_OK = 'https://facturo.example.workers.dev/api/precios?ean=7750670011457&q=Inca%20Kola%20500%20ml';
const ANSWER = JSON.stringify({ ean: '7750670011457', q: 'Inca Kola 500 ml', results: [], failed: [], web: false });

function req(url = URL_OK, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }, method = 'GET'): Request {
  return new Request(url, { method, headers });
}

function memoryCache(): ResponseCache & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async match(key) {
      const body = store.get(key);
      return body === undefined ? undefined : new Response(body);
    },
    async put(key, response) {
      store.set(key, await response.text());
    },
  };
}

describe('fromOurApp', () => {
  it('acepta el fetch de la propia pÃ¡gina', () => {
    expect(fromOurApp(req())).toBe(true);
    expect(fromOurApp(req(URL_OK, { origin: 'https://facturo.example.workers.dev' }))).toBe(true);
    expect(fromOurApp(req(URL_OK, { referer: 'https://facturo.example.workers.dev/' }))).toBe(true);
  });

  it('rechaza otra web, un script sin cabeceras y un Origin ajeno aunque diga same-origin', () => {
    expect(fromOurApp(req(URL_OK, { 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(fromOurApp(req(URL_OK, { 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(fromOurApp(req(URL_OK, {}))).toBe(false);
    expect(fromOurApp(req(URL_OK, { 'sec-fetch-site': 'same-origin', origin: 'https://evil.example.com' }))).toBe(false);
    expect(fromOurApp(req(URL_OK, { referer: 'https://facturo.example.workers.dev.evil.com/' }))).toBe(false);
    expect(fromOurApp(req(URL_OK, { referer: 'no es una url' }))).toBe(false);
  });
});

describe('clientKey', () => {
  it('usa la IP de Cloudflare, luego la primera de X-Forwarded-For', () => {
    expect(clientKey(new Headers({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }))).toBe('1.2.3.4');
    expect(clientKey(new Headers({ 'x-forwarded-for': ' 5.6.7.8 , 10.0.0.1' }))).toBe('5.6.7.8');
    expect(clientKey(new Headers())).toBe('sin-ip');
  });
});

describe('windowLimiter', () => {
  it('deja pasar hasta el lÃ­mite por IP, luego pide esperar, y la ventana se renueva', () => {
    const take = windowLimiter(3, 60_000);
    expect([1, 2, 3].map(() => take('a', 1_000) as { ok: boolean }).every((r) => r.ok)).toBe(true);
    const no = take('a', 21_000) as { ok: boolean; retryAfterS: number };
    expect(no.ok).toBe(false);
    expect(no.retryAfterS).toBe(40);
    expect((take('b', 21_000) as { ok: boolean }).ok).toBe(true);
    expect((take('a', 61_000) as { ok: boolean }).ok).toBe(true);
  });

  it('no crece sin fin con muchas IPs', () => {
    const take = windowLimiter(1, 60_000, 10);
    for (let i = 0; i < 100; i++) take(`ip${i}`, 0);
    expect((take('nueva', 0) as { ok: boolean }).ok).toBe(true);
  });
});

describe('cachÃ©', () => {
  it('la clave no cambia por mayÃºsculas ni espacios del nombre', () => {
    const a = priceCacheKey({ ean: '7750670011457', q: 'Inca Kola 500 ml' });
    expect(priceCacheKey({ ean: '7750670011457', q: 'INCA KOLA 500 ML' })).toBe(a);
  });

  it('solo guarda respuestas completas', () => {
    expect(cacheableAnswer(ANSWER)).toBe(true);
    expect(cacheableAnswer(JSON.stringify({ results: [], failed: ['Tottus'] }))).toBe(false);
    expect(cacheableAnswer('{roto')).toBe(false);
    expect(cacheableAnswer(JSON.stringify({ error: 'x' }))).toBe(false);
  });
});

describe('guardPrices', () => {
  const ok = async () => new Response(ANSWER, { headers: { 'content-type': 'application/json' } });

  it('rechaza otros mÃ©todos, otra web y consultas invÃ¡lidas sin llamar al manejador', async () => {
    let calls = 0;
    const handle = async () => (calls++, ok());
    const guard = guardPrices(handle, { limiter: windowLimiter() });
    expect((await guard(req(URL_OK, { 'sec-fetch-site': 'same-origin' }, 'POST'))).status).toBe(405);
    const cross = await guard(req(URL_OK, { 'sec-fetch-site': 'cross-site' }));
    expect(cross.status).toBe(403);
    expect(cross.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await guard(req('https://facturo.example.workers.dev/api/precios?ean=abc'))).status).toBe(400);
    expect(calls).toBe(0);
  });

  it('la segunda consulta del mismo producto sale de la cachÃ© y no gasta el lÃ­mite', async () => {
    let calls = 0;
    const cache = memoryCache();
    const guard = guardPrices(async () => (calls++, ok()), { limiter: windowLimiter(1), cache, now: () => 0 });
    expect((await guard(req())).status).toBe(200);
    const again = await guard(req(URL_OK.replace('Inca', 'INCA')));
    expect(again.status).toBe(200);
    expect(again.headers.get('x-facturo-cache')).toBe('HIT');
    expect(await again.text()).toBe(ANSWER);
    expect(calls).toBe(1);
  });

  it('no guarda una respuesta con fuentes caÃ­das', async () => {
    const cache = memoryCache();
    const partial = JSON.stringify({ results: [], failed: ['Tottus'] });
    const guard = guardPrices(async () => new Response(partial), { limiter: windowLimiter(), cache });
    await guard(req());
    expect(cache.store.size).toBe(0);
  });

  it(`mÃ¡s de ${PRICE_LIMIT} consultas por minuto de una IP â†’ 429 con Retry-After`, async () => {
    const guard = guardPrices(ok, { limiter: windowLimiter(), now: () => 0 });
    const ip = { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '1.1.1.1' };
    for (let i = 0; i < PRICE_LIMIT; i++) expect((await guard(req(URL_OK, ip))).status).toBe(200);
    const blocked = await guard(req(URL_OK, ip));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await guard(req(URL_OK, { ...ip, 'cf-connecting-ip': '2.2.2.2' }))).status).toBe(200);
  });

  it('si el contador o la cachÃ© fallan, la consulta igual responde', async () => {
    const broken: ResponseCache = {
      match: () => Promise.reject(new Error('cachÃ© caÃ­da')),
      put: () => Promise.reject(new Error('cachÃ© caÃ­da')),
    };
    const guard = guardPrices(ok, {
      limiter: () => {
        throw new Error('binding caÃ­do');
      },
      cache: broken,
    });
    expect((await guard(req())).status).toBe(200);
  });
});
