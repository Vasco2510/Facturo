import { describe, expect, it } from 'vitest';
import { WEB_PAUSE_MS, WEB_PROVIDERS, activeProviders, outcomeOf, pauseProvider, type WebPauses } from './webSearch';
import { webKeysFromEnv } from '../../worker/webKeys';

const byId = (id: string) => WEB_PROVIDERS.find((p) => p.id === id)!;

describe('buscadores web (bloque 237)', () => {
  it('el orden de la cadena: gratis y generoso primero', () => {
    expect(WEB_PROVIDERS.map((p) => p.id)).toEqual(['tavily', 'serper', 'brave', 'serpapi']);
  });

  it('cada pedido lleva «… precio», Perú cuando el buscador lo permite, y la clave donde va', () => {
    const t = byId('tavily').request('Inca Kola 500 ml', 'K1');
    expect([t.method, t.headers.authorization, JSON.parse(t.body!).query]).toEqual(['POST', 'Bearer K1', 'Inca Kola 500 ml precio']);
    const s = byId('serper').request('Inca Kola 500 ml', 'K2');
    expect(s.headers['x-api-key']).toBe('K2');
    expect(JSON.parse(s.body!)).toMatchObject({ gl: 'pe', hl: 'es' });
    const b = byId('brave').request('Inca Kola 500 ml', 'K3');
    expect([b.method, b.headers['x-subscription-token']]).toEqual(['GET', 'K3']);
    expect(b.url).toContain('q=Inca+Kola+500+ml+precio');
    const p = byId('serpapi').request('Inca Kola 500 ml', 'K4');
    expect(p.url).toContain('gl=pe');
    expect(p.url).toContain('api_key=K4');
  });

  it('cada respuesta se lee a la misma forma; si cambió la forma, null', () => {
    expect(byId('tavily').items({ results: [{ title: 'A', url: 'https://a.pe', content: 'S/ 1' }] })).toEqual([{ title: 'A', url: 'https://a.pe', text: ['S/ 1'] }]);
    expect(byId('serper').items({ organic: [{ title: 'B', link: 'https://b.pe', snippet: 'x', price: 2.5 }] })?.[0].text).toContain('S/ 2.5');
    expect(byId('brave').items({ web: { results: [{ title: 'C', url: 'https://c.pe', description: 'd', extra_snippets: ['e'] }] } })?.[0].text).toEqual(['d', 'e']);
    expect(byId('serpapi').items({ organic_results: [{ title: 'D', link: 'https://d.pe', snippet: 's', rich_snippet: { top: { detected_extensions: { price: 3 } } } }] })?.[0].text).toContain('S/ 3');
    for (const p of WEB_PROVIDERS) {
      expect(p.items(null), p.id).toBeNull();
      expect(p.items({ otra: 'forma' }), p.id).toBeNull();
    }
    expect(byId('tavily').items({ results: [{ title: 'sin enlace' }, null, 3] })).toEqual([]);
  });

  it('claves del entorno: vacías o de relleno no cuentan', () => {
    expect(webKeysFromEnv({ TAVILY_API_KEY: ' tvly-abcdef123 ', SERPER_API_KEY: '', BRAVE_SEARCH_API_KEY: 'xxxxxxxx', SERPAPI_API_KEY: 'corta', ASSETS: {} })).toEqual({ tavily: 'tvly-abcdef123' });
  });

  it('pausas según la falla, y una respuesta buena la quita', () => {
    expect([outcomeOf(200), outcomeOf(429), outcomeOf(402), outcomeOf(401), outcomeOf(403), outcomeOf(503), outcomeOf(null), outcomeOf(400)]).toEqual(['ok', 'cupo', 'cupo', 'clave', 'clave', 'caido', 'caido', 'raro']);
    const pauses: WebPauses = new Map();
    const keys = { tavily: 'k', brave: 'k' };
    pauseProvider(pauses, 'tavily', 'cupo', 1000);
    expect(activeProviders(keys, pauses, 1000).map((p) => p.id)).toEqual(['brave']);
    expect(activeProviders(keys, pauses, 1000 + WEB_PAUSE_MS.cupo).map((p) => p.id)).toEqual(['tavily', 'brave']);
    pauseProvider(pauses, 'tavily', 'ok', 2000);
    expect(pauses.has('tavily')).toBe(false);
    expect(WEB_PAUSE_MS.clave).toBeGreaterThan(WEB_PAUSE_MS.cupo);
  });
});
