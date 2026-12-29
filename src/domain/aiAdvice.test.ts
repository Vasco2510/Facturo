import { describe, expect, it } from 'vitest';
import {
  ADVICE_PROMPT,
  almacenSummary,
  answerCostMicroUsd,
  budgetProblem,
  checkAdvice,
  rulesAdvice,
  runAdvice,
  summaryPrompt,
  usageFor,
  AdviceError,
  type AdviceProvider,
  type AdviceSummary,
} from './aiAdvice';
import { cloudAdviceProvider } from './aiAnthropic';
import { chatUrl, compatAdviceProvider, compatProblem, compatProductProvider, contentJson, DEFAULT_COMPAT } from './aiCompatible';
import { readAiUsage, writeAiUsage, usdText, AI_USAGE_KEY } from './aiSettings';
import type { Product, Sale, StockMovement } from './types';
import { addDays } from './velocity';

const TODAY = '2026-12-28';
const prod = (id: string, name: string, extra: Partial<Product>): Product => ({ id, barcode: id, name, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
const products = [
  prod('leche', 'Leche Gloria 1 L', { priceCents: 400, costCents: 300, stock: 10, supplierId: 'gloria' }),
  prod('arroz', 'Arroz Costeño 5 kg', { priceCents: 500, costCents: 400, stock: 100 }),
  prod('yogurt', 'Yogurt Laive 1 L', { priceCents: 300, costCents: 200, stock: 6 }),
];
const CLIENTE = { name: 'Rosa Díaz Quispe', docNumber: '45678912', phone: '987654321' };
let n = 0;
const sales: Sale[] = [];
for (let i = 14; i >= 1; i--) {
  const d = addDays(TODAY, -i);
  const lines = ([['leche', 400, 2], ['arroz', 500, 1]] as const).map(([productId, unit, quantity]) => ({ productId, barcode: productId, name: productId, unitPriceCents: unit, quantity, lineTotalCents: unit * quantity }));
  // Ventas con cliente: sus datos nunca deben llegar al resumen.
  sales.push({ id: 's' + ++n, number: n, createdAt: `${d}T15:00:00Z`, cashier: 'Ana', customer: CLIENTE as unknown as Sale['customer'], status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 0, payments: [], lines });
}
const movements: StockMovement[] = [
  { id: 'm1', productId: 'yogurt', type: 'purchase', quantity: 6, stockAfter: 6, user: 'A', createdAt: `${addDays(TODAY, -10)}T10:00:00Z`, expiresOn: addDays(TODAY, -2) },
];
const input = { products, sales, movements, suppliers: [{ id: 'gloria', name: 'Gloria' }], promotions: [], today: TODAY, dayOf: (iso: string) => iso.slice(0, 10) };

describe('armado del resumen (hechos con cifras de las reglas)', () => {
  const raw = almacenSummary(input);
  // formatPEN usa espacio duro entre «S/» y el monto.
  const s = { ...raw, facts: raw.facts.map((f) => ({ ...f, text: f.text.replace(/\u00a0/g, ' ') })) };

  it('junta vencido, lo que se acaba, sobrestock y pedido, ordenados por importancia', () => {
    expect(s.facts.map((f) => [f.id, f.kind])).toEqual([
      ['f1', 'vencido'], ['f2', 'agotarse'], ['f3', 'pedido'], ['f4', 'sobrestock'], ['f5', 'sobrestock'],
    ]);
    expect(s.facts[0].text).toBe('Yogurt Laive 1 L: 6 vencidos desde el 2026-12-26 (S/ 12.00 a costo)');
    expect(s.facts[1].text).toBe('Leche Gloria 1 L: quedan 10 y se acaba en 5 días');
    expect(s.facts[2].text).toBe('Pedido a Gloria: 1 producto, S/ 24.00 (Leche Gloria 1 L)');
    expect(s.facts.map((f) => f.screen)).toEqual(['inventario', 'semana', 'semana', 'ofertas', 'ofertas']);
    // Bloque 169: la acción propuesta lleva las cantidades del pedido de la semana (2 × (7 + 2) − 10 = 8).
    expect(s.facts.map((f) => f.action)).toEqual([
      'Retirar 6 de Yogurt Laive 1 L vencido', 'Pedir 8 und. de Leche Gloria 1 L', 'Enviar el pedido a Gloria',
      'Poner en oferta o en combo Arroz Costeño 5 kg', 'Poner en oferta o en combo Yogurt Laive 1 L',
    ]);
  });

  it('el texto que viaja a la IA no tiene datos de clientes ni ids internos', () => {
    const text = summaryPrompt(raw);
    for (const dato of [CLIENTE.name, 'Rosa', CLIENTE.docNumber, CLIENTE.phone, 'Ana', 'leche |']) expect(text).not.toContain(dato);
    expect(text.split('\n')[0]).toBe('Hoy es 2026-12-28. Hechos del almacén de la bodega (id | tipo | hecho):');
    expect(text).toContain('f1 | Vencido | Yogurt Laive 1 L');
  });

  it('una tienda vacía no tiene hechos y no llama a la IA', async () => {
    const empty = almacenSummary({ ...input, products: [], sales: [], movements: [] });
    expect(empty.facts).toEqual([]);
    let called = false;
    const r = await runAdvice(empty, fakeProvider(() => { called = true; return { json: {} }; }), { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 1, maxQueries: 10 } });
    expect(called).toBe(false);
    expect(r).toMatchObject({ items: [], source: 'reglas' });
  });
});

function fakeProvider(answer: (system: string, prompt: string) => { json: unknown; tokensIn?: number; tokensOut?: number }, price = { input: 0, output: 0 }): AdviceProvider {
  return { label: 'Falsa', pricePerMTok: price, advise: async (system, prompt) => answer(system, prompt) };
}

const SUMMARY: AdviceSummary = {
  today: TODAY,
  facts: [
    { id: 'f1', kind: 'vencido', productId: 'y', text: 'Yogurt: 6 vencidos desde el 2026-12-26', why: 'Retirar.', action: 'Retirar 6 de Yogurt vencido', score: 100, screen: 'inventario' },
    { id: 'f2', kind: 'agotarse', productId: 'l', text: 'Leche: quedan 10 y se acaba en 5 días', why: 'Pedir.', action: 'Pedir 8 und. de Leche', score: 65, screen: 'semana' },
    { id: 'f3', kind: 'sobrestock', productId: 'a', text: 'Arroz: 100 en stock alcanzan para 100 días', why: 'Oferta.', action: 'Poner en oferta o en combo Arroz', score: 45, screen: 'ofertas' },
  ],
};

describe('validación de la respuesta', () => {
  it('acepta el orden de la IA y su porqué con las cifras del hecho', () => {
    const items = checkAdvice({ consejos: [{ id: 'f2', porque: 'Se acaba en 5 días y es lo que más se vende.' }, { id: 'f1', porque: 'No se puede vender vencido.' }] }, SUMMARY);
    expect(items!.map((i) => [i.fact.id, i.whySource])).toEqual([['f2', 'ia'], ['f1', 'ia']]);
  });

  it('una cifra inventada, un porqué vacío o muy largo vuelve al de las reglas', () => {
    const items = checkAdvice({ consejos: [
      { id: 'f2', porque: 'Pide 48 unidades, te ahorras S/ 30.' },
      { id: 'f1', porque: '' },
      { id: 'f3', porque: 'x'.repeat(300) },
    ] }, SUMMARY)!;
    expect(items.map((i) => [i.why, i.whySource])).toEqual([['Pedir.', 'reglas'], ['Retirar.', 'reglas'], ['Oferta.', 'reglas']]);
  });

  it('ignora ids desconocidos o repetidos; sin nada útil devuelve null', () => {
    expect(checkAdvice({ consejos: [{ id: 'f9', porque: 'Algo raro aquí.' }, { id: 'f1', porque: 'Primero lo vencido.' }, { id: 'f1', porque: 'Otra vez.' }] }, SUMMARY)!.map((i) => i.fact.id)).toEqual(['f1']);
    for (const raw of [null, [], 'texto', { consejos: 'no' }, { consejos: [] }, { consejos: [{ id: 'f9' }] }, { otros: [] }]) expect(checkAdvice(raw, SUMMARY)).toBeNull();
  });

  it('«Sin IA» ordena por la importancia de las reglas', () => {
    expect(rulesAdvice({ ...SUMMARY, facts: [...SUMMARY.facts].reverse() }).map((i) => i.fact.id)).toEqual(['f1', 'f2', 'f3']);
  });
});

describe('respaldo y tope', () => {
  const month = '2026-12';
  const budget = { monthlyCapUsd: 0.01, maxQueries: 3 };

  it('la IA ordena y suma consulta y gasto (tokens × precio)', async () => {
    let sent = '';
    const p = fakeProvider((system, prompt) => {
      sent = system + '\n' + prompt;
      return { json: { consejos: [{ id: 'f3', porque: 'Es plata parada en el almacén.' }] }, tokensIn: 1000, tokensOut: 200 };
    }, { input: 1, output: 5 });
    const r = await runAdvice(SUMMARY, p, { usage: usageFor(null, month), budget });
    expect(r.source).toBe('ia');
    expect(r.items.map((i) => i.fact.id)).toEqual(['f3']);
    expect(r.usage).toEqual({ month, queries: 1, spentMicroUsd: 1000 * 1 + 200 * 5 });
    expect(sent.startsWith(ADVICE_PROMPT)).toBe(true);
  });

  it('respuesta inválida, sin internet o error: «Sin IA» con aviso (la consulta igual cuenta)', async () => {
    const invalid = await runAdvice(SUMMARY, fakeProvider(() => ({ json: { nada: 1 } })), { usage: usageFor(null, month), budget });
    expect(invalid).toMatchObject({ source: 'reglas', usage: { queries: 1 } });
    expect(invalid.notice).toContain('no sirve');
    const offline = await runAdvice(SUMMARY, { label: 'x', pricePerMTok: { input: 0, output: 0 }, advise: async () => { throw new AdviceError('sin_internet', 'x'); } }, { usage: usageFor(null, month), budget });
    expect(offline.notice).toContain('No hay internet');
    expect(offline.items.map((i) => i.fact.id)).toEqual(['f1', 'f2', 'f3']);
    const boom = await runAdvice(SUMMARY, { label: 'x', pricePerMTok: { input: 0, output: 0 }, advise: async () => { throw new Error('raro'); } }, { usage: usageFor(null, month), budget });
    expect(boom.notice).toContain('no respondió');
  });

  it('con el tope de consultas o de gasto alcanzado no llama al proveedor', async () => {
    let calls = 0;
    const p = fakeProvider(() => { calls++; return { json: {} }; });
    const byQueries = await runAdvice(SUMMARY, p, { usage: { month, queries: 3, spentMicroUsd: 0 }, budget });
    expect(byQueries.notice).toContain('tope de 3 consultas');
    const bySpend = await runAdvice(SUMMARY, p, { usage: { month, queries: 1, spentMicroUsd: 10_000 }, budget });
    expect(bySpend.notice).toContain('US$ 0.01');
    expect(calls).toBe(0);
    // Tope 0: solo proveedores gratis (sin gasto sumado) siguen pasando.
    expect(budgetProblem({ month, queries: 1, spentMicroUsd: 0 }, { monthlyCapUsd: 0, maxQueries: 10 })).toBeNull();
    expect(budgetProblem({ month, queries: 1, spentMicroUsd: 1 }, { monthlyCapUsd: 0, maxQueries: 10 })).toContain('tope de gasto');
  });

  it('el contador es por mes y se guarda en el equipo', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readAiUsage(store, month)).toEqual({ month, queries: 0, spentMicroUsd: 0 });
    writeAiUsage(store, { month, queries: 4, spentMicroUsd: 2500 });
    expect(readAiUsage(store, month)).toEqual({ month, queries: 4, spentMicroUsd: 2500 });
    expect(readAiUsage(store, '2027-01')).toEqual({ month: '2027-01', queries: 0, spentMicroUsd: 0 });
    m.set(AI_USAGE_KEY, '{"month": "2026-12", "queries": -1}');
    expect(readAiUsage(store, month).queries).toBe(0);
    expect(usdText(2500)).toBe('US$ 0.0025');
    expect(usdText(1_234_567)).toBe('US$ 1.23');
    expect(answerCostMicroUsd({ json: null }, { input: 3, output: 15 })).toBe(0);
  });
});

describe('API compatible con OpenAI (proveedor falso, sin red)', () => {
  const cfg = { ...DEFAULT_COMPAT, endpoint: 'https://api.ejemplo.pe/v1', model: 'modelo-barato', apiKey: 'clave-de-prueba', priceIn: 0.1, priceOut: 0.4 };

  it('revisa la configuración', () => {
    expect(compatProblem(cfg)).toBeNull();
    expect(compatProblem({ ...cfg, endpoint: '' })).toContain('dirección');
    expect(compatProblem({ ...cfg, endpoint: 'http://api.ejemplo.pe/v1' })).toContain('https');
    expect(compatProblem({ ...cfg, endpoint: 'http://192.168.1.20:8080/v1' })).toBeNull();
    expect(compatProblem({ ...cfg, endpoint: 'https://u:p@api.ejemplo.pe' })).toContain('usuario');
    expect(compatProblem({ ...cfg, model: '' })).toContain('modelo');
    expect(compatProblem({ ...cfg, apiKey: 'a b' })).toContain('clave');
    expect(compatProblem({ ...cfg, priceIn: -1 })).toContain('precio');
    expect(chatUrl('https://api.ejemplo.pe/v1/')).toBe('https://api.ejemplo.pe/v1/chat/completions');
    expect(chatUrl('https://x.pe/v1/chat/completions')).toBe('https://x.pe/v1/chat/completions');
  });

  it('manda el resumen con la clave del equipo y cuenta los tokens', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"consejos": [{"id": "f1", "porque": "Primero lo vencido."}]}\n```' } }], usage: { prompt_tokens: 500, completion_tokens: 50 } }), { status: 200 });
    };
    const r = await runAdvice(SUMMARY, compatAdviceProvider(cfg, fetchFn), { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 1, maxQueries: 5 } });
    expect(r.source).toBe('ia');
    expect(r.usage.spentMicroUsd).toBe(Math.round(500 * 0.1 + 50 * 0.4));
    expect(calls[0].url).toBe('https://api.ejemplo.pe/v1/chat/completions');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer clave-de-prueba');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe('modelo-barato');
    expect(body.messages[1].content).toBe(summaryPrompt(SUMMARY));
  });

  it('401 → sin clave, 429 → tope, red caída → sin internet (y «Sin IA»)', async () => {
    const answer = (status: number) => async () => new Response('{}', { status });
    const run = (f: (u: string, i: RequestInit) => Promise<Response>) => runAdvice(SUMMARY, compatAdviceProvider(cfg, f), { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 1, maxQueries: 5 } });
    expect((await run(answer(401))).notice).toContain('no tiene clave');
    expect((await run(answer(429))).notice).toContain('tope');
    expect((await run(async () => { throw new TypeError('fetch failed'); })).notice).toContain('No hay internet');
    expect(contentJson({ choices: [{ message: { content: 'no es json' } }] })).toBeNull();
  });

  it('también completa la ficha del dictado (mismo prompt y validación que la nube)', async () => {
    const ficha = { name: 'Leche', brand: 'Gloria', content_amount: 1, content_unit: 'ml', unit: 'und', category: null, price_soles: 4.5, cost_soles: null, stock: null, min_stock: null, supplier: null, expiry: null, note: null };
    const p = compatProductProvider(cfg, async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ficha) } }] }), { status: 200 }));
    const a = await p.completeProduct({ text: 'leche gloria a cuatro cincuenta', categories: [], suppliers: [], today: TODAY });
    expect((a.ficha as { name: string }).name).toBe('Leche');
    const bad = compatProductProvider(cfg, async () => new Response(JSON.stringify({ choices: [{ message: { content: 'no tengo idea' } }] }), { status: 200 }));
    await expect(bad.completeProduct({ text: 'x', categories: [], suppliers: [], today: TODAY })).rejects.toThrow('no sirve');
  });
});

describe('consejos con la nube (ai-proxy, tarea «consejo»)', () => {
  it('solo manda los hechos; la instrucción la pone el servidor', async () => {
    let body: Record<string, unknown> = {};
    const p = cloudAdviceProvider(async (b) => { body = b; return { ok: true, data: { consejo: { consejos: [{ id: 'f1', porque: 'Primero lo vencido.' }] } } }; });
    const r = await runAdvice(SUMMARY, p, { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 0, maxQueries: 5 } });
    expect(r.source).toBe('ia');
    expect(Object.keys(body)).toEqual(['task', 'resumen']);
    expect(body.resumen).toBe(summaryPrompt(SUMMARY));
    const tope = cloudAdviceProvider(async () => ({ ok: false, status: 429, code: 'tope', message: 'tope' }));
    expect((await runAdvice(SUMMARY, tope, { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 0, maxQueries: 5 } })).notice).toContain('tope');
  });
});
