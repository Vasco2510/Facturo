// Bloque 225: la cadena de proveedores de ai-proxy (gratis primero, Claude al final), con fetch falso.
import { describe, expect, it } from 'vitest';
import {
  ANTHROPIC_URL,
  GEMINI_CHAT_URL,
  GROQ_CHAT_URL,
  GROQ_STT_URL,
  OPENROUTER_CHAT_URL,
  PAUSE_MS,
  buildOpenAiRequest,
  handleAiProxy,
  parseOpenAiResponse,
  pauseFor,
  sttChain,
  textChain,
  type AiFicha,
  type Pauses,
  type ProviderKeys,
} from '../../supabase/functions/ai-proxy/logic';

const FICHA: AiFicha = {
  name: 'Gaseosa', brand: 'Inca Kola', content_amount: 500, content_unit: 'ml', unit: 'und', category: 'Bebidas',
  price_soles: 3.5, cost_soles: null, stock: null, min_stock: null, supplier: null, expiry: null, note: null,
};
const BODY = JSON.stringify({ text: 'gaseosa inca kola de 500 ml a 3.50', categories: ['Bebidas'], suppliers: [] });
const ALL: ProviderKeys = { groq: 'gsk_prueba', gemini: 'AIza_prueba', openrouter: 'sk-or-prueba', anthropic: 'sk-ant-prueba' };
const openAiOk = (ficha: unknown = FICHA) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(ficha) } }] });
const anthropicOk = () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(FICHA) }] });

type Answer = { status?: number; json?: unknown; throws?: boolean; retryAfter?: string };

/** Red falsa: la base (rpc) responde bien; cada paso (url + modelo) responde lo que diga `plan`. */
function net(plan: Record<string, Answer>) {
  const calls: { url: string; model: string; body: string; headers: Record<string, string> }[] = [];
  let releases = 0;
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/rpc/ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 3, limit: 300 }), { status: 200 });
    if (u.includes('/rpc/ai_release_query')) {
      releases++;
      return new Response('null', { status: 200 });
    }
    const body = init?.body;
    let model = '';
    if (typeof body === 'string') model = (JSON.parse(body) as { model?: string }).model ?? '';
    else if (body instanceof FormData) model = String(body.get('model'));
    if (u.includes(':generateContent')) model = 'gemini-audio';
    calls.push({ url: u, model, body: typeof body === 'string' ? body : '', headers: (init?.headers ?? {}) as Record<string, string> });
    const a = plan[model] ?? plan[u] ?? { status: 500 };
    if (a.throws) throw new Error('sin red');
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200, headers: a.retryAfter ? { 'retry-after': a.retryAfter } : {} });
  }) as typeof fetch;
  return { f, calls, releases: () => releases };
}

function deps(f: typeof fetch, keys: ProviderKeys, pauses: Pauses = new Map(), now = () => 1_000_000) {
  return { keys, supabaseUrl: 'https://p.supabase.co', anonKey: 'sb_publishable_x', fetch: f, pauses, now };
}
const post = (bodyText = BODY) => ({ method: 'POST', authorization: 'Bearer token-de-sesion', bodyText });

describe('orden de la cadena', () => {
  it('Groq (3 modelos) → Gemini → OpenRouter → Claude, y solo los que tienen clave', () => {
    expect(textChain(ALL).map((s) => s.id)).toEqual([
      'groq:openai/gpt-oss-20b', 'groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-120b', 'gemini:gemini-2.5-flash',
      'openrouter:meta-llama/llama-3.3-70b-instruct:free', 'anthropic:claude-haiku-4-5',
    ]);
    expect(textChain({ anthropic: 'x', groq: '  ' }).map((s) => s.provider)).toEqual(['anthropic']);
    expect(textChain({})).toEqual([]);
    expect(sttChain(ALL).map((s) => s.id)).toEqual(['groq:whisper-large-v3-turbo', 'groq:whisper-large-v3', 'gemini-audio:gemini-2.5-flash']);
    expect(sttChain({ anthropic: 'x' })).toEqual([]);
  });

  it('formato OpenAI: salida estructurada en gpt-oss, modo JSON con la forma escrita en los demás', () => {
    const req = { text: 'agua', categories: [], suppliers: [] };
    const [gpt, qwen] = textChain(ALL);
    const a = buildOpenAiRequest(req, gpt) as { response_format: { type: string } };
    const b = buildOpenAiRequest(req, qwen) as { response_format: { type: string }; messages: { content: string }[] };
    expect(a.response_format.type).toBe('json_schema');
    expect(b.response_format.type).toBe('json_object');
    expect(b.messages[0].content).toContain('content_unit');
  });

  it('lee la respuesta OpenAI (también con ```json alrededor) y rechaza lo que no sirve', () => {
    expect(parseOpenAiResponse(openAiOk())).toEqual({ ok: true, ficha: FICHA });
    expect(parseOpenAiResponse({ choices: [{ message: { content: '```json\n' + JSON.stringify(FICHA) + '\n```' } }] })).toMatchObject({ ok: true });
    expect(parseOpenAiResponse({ choices: [{ finish_reason: 'length', message: { content: '{' } }] })).toMatchObject({ ok: false });
    expect(parseOpenAiResponse({ choices: [] })).toMatchObject({ ok: false });
    expect(parseOpenAiResponse(openAiOk({ ...FICHA, unit: 'litro' }))).toMatchObject({ ok: false });
    // «null» escrito como texto (visto en la prueba real con gpt-oss-20b) cuenta como no dicho.
    expect(parseOpenAiResponse(openAiOk({ ...FICHA, note: 'null', supplier: '  ' }))).toEqual({ ok: true, ficha: FICHA });
  });
});

describe('recorrer la cadena', () => {
  it('Groq responde: no se llama a nadie más y se dice quién contestó; la clave va en el encabezado, no en la respuesta', async () => {
    const n = net({ 'openai/gpt-oss-20b': { json: openAiOk() } });
    const r = await handleAiProxy(post(), deps(n.f, ALL));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ficha: FICHA, provider: 'groq', model: 'openai/gpt-oss-20b', used: 3 });
    expect(n.calls.map((c) => c.url)).toEqual([GROQ_CHAT_URL]);
    expect(n.calls[0].headers.authorization).toBe('Bearer gsk_prueba');
    expect(JSON.stringify(r)).not.toContain('gsk_prueba');
  });

  it('Groq 429 → el siguiente modelo; ese paso queda en pausa y el próximo pedido lo salta', async () => {
    const pauses: Pauses = new Map();
    let t = 1_000_000;
    const n = net({ 'openai/gpt-oss-20b': { status: 429, retryAfter: '120' }, 'qwen/qwen3.8-27b': { json: openAiOk() } });
    const r = await handleAiProxy(post(), deps(n.f, ALL, pauses, () => t));
    expect(r.body).toMatchObject({ provider: 'groq', model: 'qwen/qwen3.8-27b' });
    expect(pauses.get('groq:openai/gpt-oss-20b')).toBe(t + 120_000);
    await handleAiProxy(post(), deps(n.f, ALL, pauses, () => t));
    expect(n.calls.map((c) => c.model)).toEqual(['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'qwen/qwen3.8-27b']);
    // Pasada la pausa, vuelve a intentarse primero.
    t += 121_000;
    await handleAiProxy(post(), deps(n.f, ALL, pauses, () => t));
    expect(n.calls.at(-2)?.model).toBe('openai/gpt-oss-20b');
  });

  it('todo lo gratis cae (cuota, caído, respuesta inválida) → Claude responde', async () => {
    const n = net({
      'openai/gpt-oss-20b': { status: 429 },
      'qwen/qwen3.8-27b': { throws: true },
      'openai/gpt-oss-120b': { json: { choices: [{ message: { content: 'no sé' } }] } },
      'gemini-2.5-flash': { status: 503 },
      'meta-llama/llama-3.3-70b-instruct:free': { status: 401 },
      'claude-haiku-4-5': { json: anthropicOk() },
    });
    const r = await handleAiProxy(post(), deps(n.f, ALL));
    expect(r.body).toMatchObject({ provider: 'anthropic', model: 'claude-haiku-4-5' });
    expect(n.calls.map((c) => c.url)).toEqual([GROQ_CHAT_URL, GROQ_CHAT_URL, GROQ_CHAT_URL, GEMINI_CHAT_URL, OPENROUTER_CHAT_URL, ANTHROPIC_URL]);
    expect(n.calls.at(-1)?.headers['x-api-key']).toBe('sk-ant-prueba');
    expect(n.releases()).toBe(0);
  });

  it('sin Claude y todo cae: error con lo probado y la consulta vuelve al tope (la app sigue con las reglas «Sin IA»)', async () => {
    const n = net({ 'openai/gpt-oss-20b': { status: 429 }, 'qwen/qwen3.8-27b': { status: 429 }, 'openai/gpt-oss-120b': { status: 429 } });
    const r = await handleAiProxy(post(), deps(n.f, { groq: 'gsk_prueba' }));
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ code: 'ocupado', tried: ['groq:openai/gpt-oss-20b', 'groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-120b'] });
    expect(n.releases()).toBe(1);
  });

  it('con todo en pausa no llama a nadie', async () => {
    const pauses: Pauses = new Map(textChain({ groq: 'g' }).map((s) => [s.id, 2_000_000]));
    const n = net({});
    const r = await handleAiProxy(post(), deps(n.f, { groq: 'g' }, pauses));
    expect(r.status).toBe(503);
    expect(n.calls).toHaveLength(0);
  });

  it('cuánto descansa cada paso', () => {
    expect(pauseFor('cuota')).toBe(PAUSE_MS.cuota);
    expect(pauseFor('cuota', '30')).toBe(30_000);
    expect(pauseFor('cuota', '999999')).toBe(30 * 60_000);
    expect(pauseFor('clave')).toBe(PAUSE_MS.clave);
    expect(pauseFor('caido')).toBe(PAUSE_MS.caido);
    expect(pauseFor('invalida')).toBe(0);
  });
});

describe('voz → texto', () => {
  const audio = (mime = 'audio/webm;codecs=opus') => JSON.stringify({ audio: btoa('audio-falso'), mime });

  it('Whisper turbo de Groq transcribe (multipart, en español)', async () => {
    const n = net({ 'whisper-large-v3-turbo': { json: { text: ' gaseosa inca kola tres cincuenta ' } } });
    const r = await handleAiProxy(post(audio()), deps(n.f, ALL));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ text: 'gaseosa inca kola tres cincuenta', provider: 'groq', model: 'whisper-large-v3-turbo' });
    expect(n.calls[0].url).toBe(GROQ_STT_URL);
  });

  it('turbo sin cuota → whisper-large-v3 → Gemini', async () => {
    const n = net({
      'whisper-large-v3-turbo': { status: 429 },
      'whisper-large-v3': { status: 500 },
      'gemini-audio': { json: { candidates: [{ content: { parts: [{ text: 'agua cielo' }] } }] } },
    });
    const r = await handleAiProxy(post(audio('audio/ogg')), deps(n.f, ALL));
    expect(r.body).toMatchObject({ text: 'agua cielo', provider: 'gemini' });
    expect(n.calls[2].headers['x-goog-api-key']).toBe('AIza_prueba');
  });

  it('formato o audio inválido, o sin claves de voz', async () => {
    const n = net({});
    expect((await handleAiProxy(post(audio('video/mp4')), deps(n.f, ALL))).status).toBe(400);
    expect((await handleAiProxy(post(JSON.stringify({ audio: 'no es base64!', mime: 'audio/webm' })), deps(n.f, ALL))).status).toBe(400);
    const soloClaude = await handleAiProxy(post(audio()), deps(n.f, { anthropic: 'x' }));
    expect(soloClaude).toMatchObject({ status: 503, body: { code: 'sin_clave' } });
    expect(n.calls).toHaveLength(0);
  });
});
