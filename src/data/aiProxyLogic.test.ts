import { describe, expect, it } from 'vitest';
import { ADVICE_PROMPT, CATALOG_PROMPT, MAX_ADVICE_CHARS, buildAdviceRequest, parseAdviceRequest, parseAdviceResponse } from '../../supabase/functions/ai-proxy/logic';
import {
  INVOICE_SCHEMA,
  ANTHROPIC_URL,
  FICHA_SCHEMA,
  MAX_TEXT_CHARS,
  buildAnthropicRequest,
  checkFicha,
  handleAiProxy,
  parseAiRequest,
  parseAnthropicResponse,
  type AiFicha,
  type ProxyDeps,
} from '../../supabase/functions/ai-proxy/logic';

const FICHA: AiFicha = {
  name: 'Gaseosa', brand: 'Inca Kola', content_amount: 500, content_unit: 'ml', unit: 'und', category: 'Bebidas',
  price_soles: 3.5, cost_soles: 2.8, stock: 24, min_stock: null, supplier: 'Lindley', expiry: null, note: null,
};
const BODY = JSON.stringify({ text: 'gaseosa inca kola de 500 ml a 3.50', categories: ['Bebidas'], suppliers: ['Lindley'], today: '2026-12-18' });
const KEY = 'sk-ant-clave-secreta-de-prueba';

function anthropicOk(ficha: unknown = FICHA, extra: Record<string, unknown> = {}) {
  return { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(ficha) }], ...extra };
}

interface Call { url: string; init: RequestInit }

/** `fetch` falso: la base (rpc) y Anthropic, con lo que se le diga que responda. */
function fakeNet(opts: {
  quota?: { allowed: boolean; used: number; limit: number } | { status: number; data: unknown };
  anthropic?: { status?: number; json?: unknown; throws?: boolean };
} = {}) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    if (u.includes('/rest/v1/rpc/ai_consume_query')) {
      const q = opts.quota ?? { allowed: true, used: 1, limit: 300 };
      if ('status' in q) return new Response(JSON.stringify(q.data), { status: q.status });
      return new Response(JSON.stringify({ ...q, month: '2026-12' }), { status: 200 });
    }
    if (u.includes('/rest/v1/rpc/ai_release_query')) return new Response('null', { status: 200 });
    if (u === ANTHROPIC_URL) {
      const a = opts.anthropic ?? {};
      if (a.throws) throw new Error('sin red');
      return new Response(JSON.stringify(a.json ?? anthropicOk()), { status: a.status ?? 200 });
    }
    throw new Error(`url inesperada ${u}`);
  }) as typeof fetch;
  const deps = (over: Partial<ProxyDeps> = {}): ProxyDeps => ({
    apiKey: KEY, supabaseUrl: 'https://proyecto.supabase.co', anonKey: 'sb_publishable_x', fetch: f, pauses: new Map(), ...over,
  });
  return { calls, deps, anthropicCalls: () => calls.filter((c) => c.url === ANTHROPIC_URL), releases: () => calls.filter((c) => c.url.includes('ai_release_query')).length };
}

const post = (bodyText = BODY, authorization: string | null = 'Bearer jwt-del-usuario') => ({ method: 'POST', authorization, bodyText });

describe('ai-proxy: validación del pedido', () => {
  it('acepta el pedido normal y descarta campos desconocidos', () => {
    const r = parseAiRequest(JSON.stringify({ text: ' hola ', categories: ['A', ' '], suppliers: [], clientes: ['Juan'], ventas: [1] }));
    expect(r).toEqual({ ok: true, value: { text: 'hola', categories: ['A'], suppliers: [] } });
  });
  it('rechaza lo que no es JSON, sin texto, o demasiado grande', () => {
    expect(parseAiRequest('no json')).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest('[]')).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest('{}')).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: '   ' }))).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: 'x'.repeat(MAX_TEXT_CHARS + 1) }))).toMatchObject({ ok: false, status: 413 });
    expect(parseAiRequest('x'.repeat(30_000))).toMatchObject({ ok: false, status: 413 });
    expect(parseAiRequest(JSON.stringify({ text: 'a', categories: Array.from({ length: 101 }, () => 'c') }))).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: 'a', suppliers: ['x'.repeat(81)] }))).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: 'a', categories: [3] }))).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: 'a', model: 'Claude Haiku!' }))).toMatchObject({ ok: false, status: 400 });
    expect(parseAiRequest(JSON.stringify({ text: 'a', today: 'ayer' }))).toMatchObject({ ok: false, status: 400 });
  });
});

describe('ai-proxy: pedido a Anthropic', () => {
  const req = { text: 'leche gloria 1 litro', code: '7751271000', categories: ['Lácteos'], suppliers: ['Gloria SA'], today: '2026-12-18' };
  it('usa claude-haiku-4-5, salida estructurada y solo el dictado, el código y las listas', () => {
    const body = buildAnthropicRequest(req, 'claude-haiku-4-5');
    expect(body.model).toBe('claude-haiku-4-5');
    expect(body.output_config).toEqual({ format: { type: 'json_schema', schema: FICHA_SCHEMA } });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
    expect(body.max_tokens).toBe(1024);
    const text = JSON.stringify(body);
    expect(text).toContain('leche gloria 1 litro');
    expect(text).toContain('7751271000');
    expect(text).toContain('Gloria SA');
    expect(text).not.toMatch(/DNI|fiado|Juan/);
  });
  it('el esquema pide todos los campos y no deja sobrantes', () => {
    expect(FICHA_SCHEMA.additionalProperties).toBe(false);
    expect([...FICHA_SCHEMA.required].sort()).toEqual(Object.keys(FICHA_SCHEMA.properties).sort());
  });
  it('lee la respuesta y la valida', () => {
    expect(parseAnthropicResponse(anthropicOk())).toEqual({ ok: true, ficha: FICHA });
    expect(parseAnthropicResponse({ stop_reason: 'refusal', content: [] })).toMatchObject({ ok: false });
    expect(parseAnthropicResponse({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] })).toMatchObject({ ok: false });
    expect(parseAnthropicResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'no es json' }] })).toMatchObject({ ok: false });
    expect(parseAnthropicResponse({ stop_reason: 'end_turn', content: [] })).toMatchObject({ ok: false });
    expect(parseAnthropicResponse(null)).toMatchObject({ ok: false });
    expect(parseAnthropicResponse(anthropicOk({ ...FICHA, price_soles: 'caro' }))).toMatchObject({ ok: false });
    expect(parseAnthropicResponse(anthropicOk({ ...FICHA, content_unit: 'litros' }))).toMatchObject({ ok: false });
    expect(checkFicha({ ...FICHA, unit: 'caja' })).toBeNull();
    expect(checkFicha([])).toBeNull();
  });
});

describe('ai-proxy: manejador completo (fetch falso)', () => {
  it('camino feliz: cuenta la consulta con la sesión del usuario, llama a Anthropic y devuelve la ficha', async () => {
    const net = fakeNet({ quota: { allowed: true, used: 7, limit: 300 } });
    const r = await handleAiProxy(post(), net.deps());
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ficha: FICHA, provider: 'anthropic', model: 'claude-haiku-4-5', used: 7, limit: 300 });
    // La base recibe la sesión del usuario (no la clave de Anthropic).
    const rpc = net.calls.find((c) => c.url.includes('ai_consume_query'))!;
    expect((rpc.init.headers as Record<string, string>).authorization).toBe('Bearer jwt-del-usuario');
    expect(rpc.init.body).toBe(JSON.stringify({ p_limit: 300 }));
    // Anthropic recibe la clave del servidor y el pedido armado.
    const a = net.anthropicCalls();
    expect(a).toHaveLength(1);
    expect((a[0].init.headers as Record<string, string>)['x-api-key']).toBe(KEY);
    expect(JSON.parse(String(a[0].init.body)).model).toBe('claude-haiku-4-5');
    // La clave no vuelve al navegador ni va a la base.
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(JSON.stringify(rpc)).not.toContain(KEY);
    expect(net.releases()).toBe(0);
  });

  it('sin sesión (o con un encabezado raro) no llama a nadie', async () => {
    const net = fakeNet();
    expect((await handleAiProxy(post(BODY, null), net.deps())).status).toBe(401);
    expect((await handleAiProxy(post(BODY, 'Basic abc'), net.deps())).status).toBe(401);
    expect(net.calls).toHaveLength(0);
  });

  it('una sesión que la base rechaza no llega a Anthropic', async () => {
    const net = fakeNet({ quota: { status: 401, data: { message: 'JWT expired' } } });
    const r = await handleAiProxy(post(), net.deps());
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('sin_sesion');
    expect(net.anthropicCalls()).toHaveLength(0);
  });

  it('sin permiso en la base: 403 con su mensaje; sin la migración: 503', async () => {
    const sinPermiso = fakeNet({ quota: { status: 400, data: { message: 'No tienes permiso para usar la IA al registrar productos' } } });
    const a = await handleAiProxy(post(), sinPermiso.deps());
    expect(a.status).toBe(403);
    expect(String(a.body.error)).toContain('No tienes permiso');
    const sinMigracion = fakeNet({ quota: { status: 404, data: { message: 'function not found' } } });
    expect((await handleAiProxy(post(), sinMigracion.deps())).body.code).toBe('sin_migracion');
    expect(sinPermiso.anthropicCalls()).toHaveLength(0);
  });

  it('el tope mensual: 429 con lo usado, y no se llama a Anthropic', async () => {
    const net = fakeNet({ quota: { allowed: false, used: 300, limit: 300 } });
    const r = await handleAiProxy(post(), net.deps());
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ code: 'tope', used: 300, limit: 300 });
    expect(net.anthropicCalls()).toHaveLength(0);
  });

  it('el tope sale del servidor (AI_MONTHLY_LIMIT), no del pedido', async () => {
    const net = fakeNet();
    await handleAiProxy(post(JSON.stringify({ text: 'agua', limit: 99999, monthlyLimit: 99999 })), net.deps({ monthlyLimit: 40 }));
    expect(net.calls.find((c) => c.url.includes('ai_consume_query'))!.init.body).toBe(JSON.stringify({ p_limit: 40 }));
  });

  it('si Anthropic falla, devuelve un error sin su cuerpo y le devuelve la consulta al tope', async () => {
    const caido = fakeNet({ anthropic: { status: 500, json: { error: { message: `detalle con ${KEY}` } } } });
    const a = await handleAiProxy(post(), caido.deps());
    expect(a.status).toBe(502);
    expect(JSON.stringify(a)).not.toContain(KEY);
    expect(caido.releases()).toBe(1);

    const ocupado = fakeNet({ anthropic: { status: 529, json: {} } });
    expect((await handleAiProxy(post(), ocupado.deps())).status).toBe(503);
    expect(ocupado.releases()).toBe(1);

    const sinRed = fakeNet({ anthropic: { throws: true } });
    expect((await handleAiProxy(post(), sinRed.deps())).status).toBe(502);
    expect(sinRed.releases()).toBe(1);

    const clave = fakeNet({ anthropic: { status: 401, json: {} } });
    const c = await handleAiProxy(post(), clave.deps());
    expect(c.body.code).toBe('clave');
    expect(JSON.stringify(c)).not.toContain(KEY);
  });

  it('una respuesta inservible también devuelve la consulta', async () => {
    const net = fakeNet({ anthropic: { json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'hola' }] } } });
    const r = await handleAiProxy(post(), net.deps());
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('respuesta');
    expect(net.releases()).toBe(1);
  });

  it('sin clave en el servidor: 503 «IA no encendida»; método y modelo', async () => {
    const net = fakeNet();
    const sinClave = await handleAiProxy(post(), net.deps({ apiKey: undefined }));
    expect(sinClave.status).toBe(503);
    expect(sinClave.body.code).toBe('sin_clave');
    expect((await handleAiProxy({ ...post(), method: 'GET' }, net.deps())).status).toBe(405);
    // Un modelo que el servidor no permite se rechaza (nadie sube el gasto desde el navegador).
    const caro = await handleAiProxy(post(JSON.stringify({ text: 'agua', model: 'claude-opus-5-5' })), net.deps());
    expect(caro.status).toBe(400);
    expect(net.calls).toHaveLength(0);
    // Uno permitido sí pasa y es el que se usa.
    const ok = await handleAiProxy(post(JSON.stringify({ text: 'agua', model: 'claude-sonnet-5-5' })), net.deps({ allowedModels: ['claude-haiku-4-5', 'claude-sonnet-5-5'] }));
    expect(ok.status).toBe(200);
    expect(JSON.parse(String(net.anthropicCalls()[0].init.body)).model).toBe('claude-sonnet-5-5');
  });

  it('un pedido demasiado grande se corta antes de gastar nada', async () => {
    const net = fakeNet();
    const r = await handleAiProxy(post('x'.repeat(25_000)), net.deps());
    expect(r.status).toBe(413);
    expect(net.calls).toHaveLength(0);
  });
});

// ---- Bloque 241: foto de factura ----
import {
  GROQ_CHAT_URL as V_GROQ,
  GEMINI_CHAT_URL as V_GEMINI,
  INVOICE_PROMPT,
  ORDER_PROMPT,
  TRANSCRIBE_PROMPT,
  VISION_MAX_TOKENS,
  buildOrderRequest,
  parseOrderRequest,
  parseTranscriptResponse,
  buildVisionRequest,
  checkInvoice,
  parseVisionRequest,
  parseVisionResponse,
  visionChain,
} from '../../supabase/functions/ai-proxy/logic';

const FACTURA = { proveedor: 'EL SOL', ruc: '20512345678', precios_incluyen_igv: false, total: 50.01, extra: 'x', lineas: [{ descripcion: 'GASEOSA X12', cantidad: 2, importe: 42.38, raro: { a: 1 } }, { cantidad: 1 }, 'x'] };
const IMG = JSON.stringify({ task: 'factura', image: 'aGVsbG8=', mime: 'image/jpeg' });

function visionNet(answers: Record<string, { status?: number; json?: unknown; throws?: boolean }>) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    if (u.includes('ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 3, limit: 300, month: '2026-12' }), { status: 200 });
    if (u.includes('ai_release_query')) return new Response('null', { status: 200 });
    const a = answers[u];
    if (!a) throw new Error(`url inesperada ${u}`);
    if (a.throws) throw new Error('sin red');
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { calls, f };
}
const chatOk = (content: unknown) => ({ choices: [{ finish_reason: 'stop', message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });

describe('ai-proxy: foto de factura', () => {
  it('valida la imagen', () => {
    expect(parseVisionRequest({ image: 'aGVsbG8=', mime: 'image/jpeg' }).ok).toBe(true);
    expect(parseVisionRequest({ image: 'aGVsbG8=', mime: 'image/gif' })).toMatchObject({ ok: false, status: 400 });
    expect(parseVisionRequest({ image: 'no es base64!', mime: 'image/png' })).toMatchObject({ ok: false });
    expect(parseVisionRequest({ image: 'A'.repeat(3_000_004), mime: 'image/png' })).toMatchObject({ ok: false, status: 413 });
    expect(parseVisionRequest({ task: 'otra', image: 'aGVsbG8=', mime: 'image/png' })).toMatchObject({ ok: false });
  });

  it('cadena: Groq con visión, Gemini y Claude según las claves', () => {
    expect(visionChain({}).length).toBe(0);
    expect(visionChain({ groq: 'g', gemini: 'm', anthropic: 'a' }).map((s) => s.id)).toEqual(['groq-vision:qwen/qwen3.8-27b', 'gemini-vision:gemini-2.5-flash', 'anthropic-vision:claude-haiku-4-5']);
  });

  it('bloque 257: Fireworks Hy4 Flash va primero, con esquema JSON estricto', () => {
    const chain = visionChain({ fireworks: 'f', groq: 'g' });
    expect(chain.map((x) => x.id)).toEqual(['fireworks-vision:accounts/fireworks/models/hy4-flash', 'groq-vision:qwen/qwen3.8-27b']);
    expect(chain[0]).toMatchObject({ provider: 'fireworks', url: 'https://api.fireworks.ai/inference/v1/chat/completions', format: 'schema' });
    const o = buildVisionRequest(chain[0], { image: 'aGVsbG8=', mime: 'image/jpeg' }) as { response_format: { type: string; json_schema: { strict: boolean; schema: typeof INVOICE_SCHEMA } }; reasoning_effort: string; max_tokens: number };
    expect(o.response_format.type).toBe('json_schema');
    expect(o.response_format.json_schema.strict).toBe(true);
    expect(o.response_format.json_schema.schema.properties.lineas.items.minItems).toBe(9);
    expect(o.reasoning_effort).toBe('none');
    expect(o.max_tokens).toBe(4096);
    const t = buildVisionRequest(chain[0], { image: 'aGVsbG8=', mime: 'image/jpeg', task: 'transcribir' }) as Record<string, unknown>;
    expect(t.response_format).toBeUndefined();
  });

  it('arma el pedido con la imagen en los dos formatos', () => {
    const o = buildVisionRequest({ model: 'm', format: 'json' }, { image: 'aGVsbG8=', mime: 'image/png' }) as { messages: { content: unknown }[] };
    expect(JSON.stringify(o.messages[1].content)).toContain('data:image/png;base64,aGVsbG8=');
    expect(o.messages[0].content).toBe(INVOICE_PROMPT);
    const a = buildVisionRequest({ model: 'c', format: 'anthropic' }, { image: 'aGVsbG8=', mime: 'image/png' }) as { messages: { content: { type: string }[] }[] };
    expect(a.messages[0].content[0].type).toBe('image');
  });

  it('checkInvoice deja solo claves conocidas y líneas usables', () => {
    const c = checkInvoice(FACTURA)!;
    expect(c.extra).toBeUndefined();
    expect((c.lineas as unknown[]).length).toBe(1);
    expect((c.lineas as Record<string, unknown>[])[0].raro).toBeUndefined();
    expect(checkInvoice({ lineas: [] })).toBeNull();
    expect(checkInvoice([])).toBeNull();
  });

  it('lee la respuesta envuelta en ```json y la de Anthropic', () => {
    expect(parseVisionResponse({ format: 'json' }, chatOk('```json\n' + JSON.stringify(FACTURA) + '\n```')).ok).toBe(true);
    expect(parseVisionResponse({ format: 'json' }, chatOk('no sé'))).toMatchObject({ ok: false });
    expect(parseVisionResponse({ format: 'json' }, { choices: [{ finish_reason: 'length', message: { content: '{' } }] })).toMatchObject({ ok: false, reason: 'respuesta cortada' });
    expect(parseVisionResponse({ format: 'anthropic' }, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(FACTURA) }] }).ok).toBe(true);
    expect(parseVisionResponse({ format: 'anthropic' }, { stop_reason: 'refusal', content: [] })).toMatchObject({ ok: false });
  });

  it('manejador: Groq falla por cuota, responde Gemini; cuenta la consulta', async () => {
    const { calls, f } = visionNet({ [V_GROQ]: { status: 429, json: {} }, [V_GEMINI]: { json: chatOk(FACTURA) } });
    const out = await handleAiProxy(post(IMG), { keys: { groq: 'g', gemini: 'm' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() });
    expect(out.status).toBe(200);
    expect(out.body.provider).toBe('gemini');
    expect((out.body.factura as { lineas: unknown[] }).lineas).toHaveLength(1);
    expect(calls.some((c) => c.url.includes('ai_consume_query'))).toBe(true);
    expect(calls.some((c) => c.url.includes('ai_release_query'))).toBe(false);
  });

  it('manejador: nadie lee la foto → devuelve la consulta', async () => {
    const { calls, f } = visionNet({ [V_GROQ]: { json: chatOk('{"lineas": []}') } });
    const out = await handleAiProxy(post(IMG), { keys: { groq: 'g' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() });
    expect(out.status).toBe(502);
    expect(calls.some((c) => c.url.includes('ai_release_query'))).toBe(true);
  });

  it('manejador: sin clave con visión', async () => {
    const { f } = visionNet({});
    const out = await handleAiProxy(post(IMG), { keys: { openrouter: 'o' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() });
    expect(out).toMatchObject({ status: 503, body: { code: 'sin_clave' } });
  });

  it('bloque 250: líneas como listas compactas, 1000 tokens para Groq y «Request too large» no pausa', async () => {
    const c = checkInvoice({ total: 12.26, lineas: [['A', 'KRIS 350ML', '0.15', 'CAX30', null, 20.77, 12.26, null, null], ['x']] })!;
    expect(c.lineas).toEqual([{ codigo: 'A', descripcion: 'KRIS 350ML', cantidad: '0.15', unidad: 'CAX30', unidades_por_paquete: null, valor_unitario: 20.77, importe: 12.26, descuento: null, bonificacion: null }]);
    expect(INVOICE_PROMPT).toContain('percepción');
    const groq = buildVisionRequest({ model: 'q', format: 'json', provider: 'groq' }, { image: 'aGVsbG8=', mime: 'image/webp' }) as { max_tokens: number };
    expect(groq.max_tokens).toBe(VISION_MAX_TOKENS.groq);
    expect((groq as { reasoning_effort?: string }).reasoning_effort).toBe('none');
    expect((buildVisionRequest({ model: 'g', format: 'json', provider: 'gemini' }, { image: 'aGVsbG8=', mime: 'image/png' }) as { reasoning_effort?: string }).reasoning_effort).toBeUndefined();
    expect(VISION_MAX_TOKENS.groq).toBeLessThanOrEqual(1000);
    const calls: string[] = [];
    const f = (async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 1, limit: 300, month: '2026-12' }), { status: 200 });
      if (u === V_GROQ) return new Response('{"error":{"message":"Request too large for model qwen on tokens per minute (TPM): Limit 1000"}}', { status: 429 });
      return new Response(JSON.stringify(chatOk(FACTURA)), { status: 200 });
    }) as typeof fetch;
    const pauses = new Map<string, number>();
    const out = await handleAiProxy(post(IMG), { keys: { groq: 'g', gemini: 'm' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses });
    expect(out.body.provider).toBe('gemini');
    expect(pauses.size).toBe(0); // Groq no queda en pausa: el próximo pedido (más chico) lo vuelve a intentar
  });

  it('manejador: la clave nunca va en la respuesta', async () => {
    const { calls, f } = visionNet({ [V_GROQ]: { json: chatOk(FACTURA) } });
    const out = await handleAiProxy(post(IMG), { keys: { groq: 'gsk_secreta' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() });
    expect(JSON.stringify(out.body)).not.toContain('gsk_secreta');
    expect(String((calls.find((c) => c.url === V_GROQ)!.init.headers as Record<string, string>).authorization)).toBe('Bearer gsk_secreta');
  });
});


describe('ai-proxy: lectura en dos pasos (bloque 254)', () => {
  const TEXTO = 'DISTRIBUIDORA EL SOL S.A.C. RUC 20512345678\nFACTURA F001-123 25/12/2026\nCANT | DESCRIPCION | IMPORTE\n2 | GASEOSA X12 | 42.38\nTOTAL 50.01';

  it('paso 1: transcribir pide texto plano, sin JSON', () => {
    const o = buildVisionRequest({ model: 'q', format: 'json', provider: 'groq' }, { image: 'aGVsbG8=', mime: 'image/png', task: 'transcribir' }) as Record<string, unknown> & { messages: { content: unknown }[] };
    expect(o.messages[0].content).toBe(TRANSCRIBE_PROMPT);
    expect(o.response_format).toBeUndefined();
    expect(parseVisionRequest({ task: 'transcribir', image: 'aGVsbG8=', mime: 'image/png' })).toMatchObject({ ok: true, value: { task: 'transcribir' } });
    expect(parseTranscriptResponse({ format: 'json' }, chatOk('```\n' + TEXTO + '\n```'))).toEqual({ ok: true, text: TEXTO });
    expect(parseTranscriptResponse({ format: 'json' }, chatOk('No veo nada.'))).toMatchObject({ ok: false });
  });

  it('paso 2: ordenar manda el texto a un modelo de texto con el mismo JSON de la factura', () => {
    expect(ORDER_PROMPT).toContain('TEXTO copiado');
    expect(ORDER_PROMPT).toContain('lineas');
    const o = buildOrderRequest({ model: 'openai/gpt-oss-20b', format: 'schema', provider: 'groq' }, TEXTO) as Record<string, unknown> & { messages: { content: string }[] };
    expect(o.messages[1].content).toContain('GASEOSA X12');
    expect(o.response_format).toEqual({ type: 'json_object' });
    expect(o.reasoning_effort).toBe('low');
    expect(parseOrderRequest({ text: ' ' })).toMatchObject({ ok: false, status: 400 });
    expect(parseOrderRequest({ text: 'x'.repeat(12_001) })).toMatchObject({ ok: false, status: 413 });
  });

  it('manejador: transcribe con Groq y ordena con gpt-oss-20b', async () => {
    const seen: string[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 3, limit: 300, month: '2026-12' }), { status: 200 });
      if (u.includes('ai_release_query')) return new Response('null', { status: 200 });
      const body = JSON.parse(String(init?.body)) as { model: string };
      seen.push(body.model);
      return new Response(JSON.stringify(body.model === 'openai/gpt-oss-20b' ? chatOk(FACTURA) : chatOk(TEXTO)), { status: 200 });
    }) as typeof fetch;
    const deps = { keys: { groq: 'g' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() };
    const t = await handleAiProxy(post(JSON.stringify({ task: 'transcribir', image: 'aGVsbG8=', mime: 'image/jpeg' })), deps);
    expect(t).toMatchObject({ status: 200, body: { texto: TEXTO, provider: 'groq' } });
    const o = await handleAiProxy(post(JSON.stringify({ task: 'ordenar', text: TEXTO })), deps);
    expect(o.status).toBe(200);
    expect(o.body.model).toBe('openai/gpt-oss-20b');
    expect((o.body.factura as { lineas: unknown[] }).lineas).toHaveLength(1);
    expect(seen).toEqual(['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
  });
});

describe('bloque 168: tarea «consejo» (hechos → orden y porqué)', () => {
  const RESUMEN = 'Hoy es 2026-12-28. Hechos del almacén de la bodega (id | tipo | hecho):\nf1 | Vencido | Yogurt: 6 vencidos';

  it('arma el pedido con la instrucción del servidor y lee {consejos}', () => {
    const body = buildAdviceRequest({ model: 'openai/gpt-oss-20b', format: 'json', provider: 'groq' }, RESUMEN) as { messages: { content: string }[]; response_format: unknown };
    expect(body.messages[0].content).toBe(ADVICE_PROMPT);
    expect(body.messages[1].content).toBe(RESUMEN);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect((buildAdviceRequest({ model: 'claude-haiku-4-5', format: 'anthropic' }, RESUMEN) as { system: string }).system).toBe(ADVICE_PROMPT);
    expect(parseAdviceResponse({ format: 'json' }, chatOk({ consejos: [{ id: 'f1', porque: 'x' }] }))).toEqual({ ok: true, value: { consejos: [{ id: 'f1', porque: 'x' }] } });
    expect(parseAdviceResponse({ format: 'json' }, chatOk({ consejos: [] }))).toMatchObject({ ok: false });
    expect(parseAdviceResponse({ format: 'json' }, chatOk('no sé'))).toMatchObject({ ok: false });
    expect(parseAdviceRequest({ resumen: '' })).toMatchObject({ ok: false, status: 400 });
    expect(parseAdviceRequest({ resumen: 'x'.repeat(MAX_ADVICE_CHARS + 1) })).toMatchObject({ ok: false, status: 413 });
  });

  it('la función responde el consejo contando la consulta', async () => {
    const seen: string[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 4, limit: 300, month: '2026-12' }), { status: 200 });
      if (u.includes('ai_release_query')) return new Response('null', { status: 200 });
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
      seen.push(body.messages[1].content);
      return new Response(JSON.stringify(chatOk({ consejos: [{ id: 'f1', porque: 'Primero lo vencido.' }] })), { status: 200 });
    }) as typeof fetch;
    const deps = { keys: { groq: 'g' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() };
    const r = await handleAiProxy(post(JSON.stringify({ task: 'consejo', resumen: RESUMEN })), deps);
    expect(r).toMatchObject({ status: 200, body: { consejo: { consejos: [{ id: 'f1' }] }, used: 4, provider: 'groq' } });
    expect(seen).toEqual([RESUMEN]);
    const sinClave = await handleAiProxy(post(JSON.stringify({ task: 'consejo', resumen: RESUMEN })), { ...deps, keys: { fireworks: 'f' } });
    expect(sinClave).toMatchObject({ status: 503, body: { code: 'sin_clave' } });
  });
});

describe('bloque 170: tarea «catalogo» (nombres importados → ficha)', () => {
  const LISTA = 'Categorías: Bebidas\nProductos (id | nombre):\np1 | GASEOSA INCAKOLA 500ML';

  it('usa su propia instrucción y lee {productos}', async () => {
    const body = buildAdviceRequest({ model: 'openai/gpt-oss-20b', format: 'json', provider: 'groq' }, LISTA, 'catalogo') as { messages: { content: string }[]; max_tokens: number };
    expect(body.messages[0].content).toBe(CATALOG_PROMPT);
    expect(body.max_tokens).toBe(4096);
    expect(parseAdviceResponse({ format: 'json' }, chatOk({ productos: [{ id: 'p1' }] }), 'catalogo')).toEqual({ ok: true, value: { productos: [{ id: 'p1' }] } });
    expect(parseAdviceResponse({ format: 'json' }, chatOk({ consejos: [{ id: 'f1' }] }), 'catalogo')).toMatchObject({ ok: false });
    const sent: string[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('ai_consume_query')) return new Response(JSON.stringify({ allowed: true, used: 1, limit: 300, month: '2026-12' }), { status: 200 });
      sent.push((JSON.parse(String(init?.body)) as { messages: { content: string }[] }).messages[0].content);
      return new Response(JSON.stringify(chatOk({ productos: [{ id: 'p1', nombre: 'Gaseosa' }] })), { status: 200 });
    }) as typeof fetch;
    const r = await handleAiProxy(post(JSON.stringify({ task: 'catalogo', resumen: LISTA })), { keys: { groq: 'g' }, supabaseUrl: 'https://p.supabase.co', anonKey: 'k', fetch: f, pauses: new Map() });
    expect(r).toMatchObject({ status: 200, body: { consejo: { productos: [{ id: 'p1' }] } } });
    expect(sent).toEqual([CATALOG_PROMPT]);
  });
});
