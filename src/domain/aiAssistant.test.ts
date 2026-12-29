import { describe, expect, it } from 'vitest';
import { AiAssistant, AiError, AI_TEXT_MAX, draftFromAi, fallbackNotice, type AiProvider, type AiProductRequest } from './aiAssistant';
import { anthropicProvider, type AiInvokeResult } from './aiAnthropic';
import { AI_SETTINGS_KEY, DEFAULT_AI_SETTINGS, normalizeAiSettings, readAiSettings, writeAiSettings } from './aiSettings';
import { parseProductDictation, productFromDraft } from './productDictation';
import { MAX_TEXT_CHARS, type AiFicha } from '../../supabase/functions/ai-proxy/logic';

const CTX = {
  categories: ['Bebidas', 'Lácteos'],
  suppliers: [{ id: 's1', name: 'Lindley' }],
  today: '2026-12-18',
};
const DICTADO = 'gaseosa inca kola de 500 ml me cuesta 2.80 y la vendo a 3.50 tengo 24 proveedor lindley';
const FICHA: AiFicha = {
  name: 'Gaseosa', brand: 'Inca Kola', content_amount: 500, content_unit: 'ml', unit: 'und', category: 'bebidas',
  price_soles: 3.5, cost_soles: 2.8, stock: 24, min_stock: null, supplier: 'LINDLEY', expiry: null, note: null,
};

/** Proveedor falso: devuelve lo que se le diga, o falla con el tipo de error indicado. */
function fake(answer: unknown | AiError): AiProvider & { requests: AiProductRequest[] } {
  const requests: AiProductRequest[] = [];
  return {
    id: 'anthropic',
    label: 'Proveedor falso',
    requests,
    async completeProduct(req) {
      requests.push(req);
      if (answer instanceof AiError) throw answer;
      return { ficha: answer, used: 3, limit: 300 };
    },
  };
}

describe('AiAssistant: «Sin IA» por defecto', () => {
  it('sin proveedor usa parseProductDictation tal cual y no avisa nada', async () => {
    const a = new AiAssistant();
    expect(a.label).toBe('Sin IA');
    expect(a.usesAi).toBe(false);
    const r = await a.completeProduct(DICTADO, CTX);
    expect(r.source).toBe('reglas');
    expect(r.notice).toBeUndefined();
    expect(r.draft).toEqual(parseProductDictation(DICTADO, CTX));
  });
});

describe('AiAssistant: con proveedor', () => {
  it('usa la ficha de la IA, la une con las categorías y proveedores existentes y deja revisar', async () => {
    const p = fake(FICHA);
    const r = await new AiAssistant(p).completeProduct(DICTADO, { ...CTX, code: '7750182' });
    expect(r.source).toBe('ia');
    expect(r.used).toBe(3);
    expect(r.limit).toBe(300);
    expect(r.notice).toContain('revisa cada campo');
    expect(r.draft.name?.value).toBe('Gaseosa');
    expect(r.draft.brand?.value).toBe('Inca Kola');
    expect(r.draft.content?.value.label).toBe('500 ml');
    expect(r.draft.category?.value).toEqual({ name: 'Bebidas', isNew: false });
    expect(r.draft.supplier?.value).toEqual({ id: 's1', name: 'Lindley', isNew: false });
    expect(r.draft.priceCents?.value).toBe(350);
    expect(r.draft.costCents?.value).toBe(280);
    expect(r.draft.stock?.value).toBe(24);
    // Lo que las reglas también entendieron conserva su confianza alta; lo que no, queda «media» (revisar).
    expect(r.draft.priceCents?.confidence).toBe('alta');
    expect(r.draft.category?.confidence).toBe('media');
    // Y el borrador sirve para el alta normal.
    const made = productFromDraft(r.draft, { barcode: '7750182', products: [], suppliers: CTX.suppliers });
    expect('error' in made).toBe(false);
    expect('input' in made && made.input).toMatchObject({ name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' });
    expect('input' in made && made.input.name).not.toContain('500');
  });

  it('al proveedor solo le llega el dictado, el código y los nombres de categorías y proveedores', async () => {
    const p = fake(FICHA);
    await new AiAssistant(p).completeProduct(DICTADO, { ...CTX, code: '7750182' });
    expect(p.requests).toHaveLength(1);
    expect(Object.keys(p.requests[0]).sort()).toEqual(['categories', 'code', 'suppliers', 'text', 'today']);
    expect(p.requests[0].suppliers).toEqual(['Lindley']);
  });

  it('completa con las reglas lo que la IA dejó vacío (nunca inventa)', async () => {
    const r = await new AiAssistant(fake({ ...FICHA, price_soles: null, stock: null, category: null })).completeProduct(DICTADO, CTX);
    expect(r.source).toBe('ia');
    expect(r.draft.priceCents?.value).toBe(350); // del dictado, por las reglas
    expect(r.draft.stock?.value).toBe(24);
    const vacio = await new AiAssistant(fake({ ...FICHA, expiry: null, min_stock: null })).completeProduct('agua cielo', CTX);
    expect(vacio.draft.expiry).toBeUndefined();
    expect(vacio.draft.minStock).toBeUndefined();
  });

  it('una categoría o proveedor nuevos se proponen con confianza baja', async () => {
    const r = await new AiAssistant(fake({ ...FICHA, category: 'galletas dulces', supplier: 'Distribuidora Norte' })).completeProduct(DICTADO, CTX);
    expect(r.draft.category).toEqual({ value: { name: 'Galletas dulces', isNew: true }, confidence: 'baja' });
    expect(r.draft.supplier).toEqual({ value: { name: 'Distribuidora Norte', isNew: true }, confidence: 'baja' });
  });

  it('un vencimiento mal escrito se descarta con aviso; uno que ya pasó, también avisa', async () => {
    const mal = await new AiAssistant(fake({ ...FICHA, expiry: '31/02/2027' })).completeProduct(DICTADO, CTX);
    expect(mal.draft.expiry).toBeUndefined();
    expect(mal.draft.warnings.join(' ')).toContain('inválido');
    const pasado = await new AiAssistant(fake({ ...FICHA, expiry: '2026-01-01' })).completeProduct(DICTADO, CTX);
    expect(pasado.draft.expiry?.value).toBe('2026-01-01');
    expect(pasado.draft.warnings.join(' ')).toContain('ya pasó');
  });

  it('avisa si el costo es mayor que el precio', async () => {
    const r = await new AiAssistant(fake({ ...FICHA, cost_soles: 9 })).completeProduct(DICTADO, CTX);
    expect(r.draft.warnings.join(' ')).toContain('mayor que el precio');
  });
});

describe('AiAssistant: respaldo a «Sin IA»', () => {
  const rules = parseProductDictation(DICTADO, CTX);
  const casos: [string, unknown | AiError, string][] = [
    ['sin internet', new AiError('sin_internet', 'x'), fallbackNotice('sin_internet')],
    ['se pasó el tope', new AiError('tope', 'x'), fallbackNotice('tope')],
    ['IA sin encender', new AiError('sin_clave', 'x'), fallbackNotice('sin_clave')],
    ['sesión vencida', new AiError('sesion', 'x'), fallbackNotice('sesion')],
    ['error cualquiera', new AiError('error', 'x'), fallbackNotice('error')],
    ['ficha con otra forma', { name: 3 }, fallbackNotice('invalida')],
    ['precio absurdo', { ...FICHA, price_soles: 5_000_000 }, fallbackNotice('invalida')],
    ['precio negativo', { ...FICHA, price_soles: -3 }, fallbackNotice('invalida')],
    ['cantidad absurda', { ...FICHA, stock: 99_999_999 }, fallbackNotice('invalida')],
    ['contenido imposible', { ...FICHA, content_amount: -5 }, fallbackNotice('invalida')],
  ];
  for (const [nombre, respuesta, aviso] of casos) {
    it(nombre, async () => {
      const r = await new AiAssistant(fake(respuesta)).completeProduct(DICTADO, CTX);
      expect(r.source).toBe('reglas');
      expect(r.notice).toBe(aviso);
      expect(r.draft).toEqual(rules);
    });
  }

  it('un proveedor que lanza un error cualquiera (no AiError) también cae a «Sin IA»', async () => {
    const roto: AiProvider = { id: 'anthropic', label: 'roto', completeProduct: () => Promise.reject(new TypeError('boom')) };
    const r = await new AiAssistant(roto).completeProduct(DICTADO, CTX);
    expect(r.source).toBe('reglas');
    expect(r.notice).toBe(fallbackNotice('error'));
  });

  it('un dictado demasiado largo ni siquiera se envía', async () => {
    expect(AI_TEXT_MAX).toBe(MAX_TEXT_CHARS);
    const p = fake(FICHA);
    const r = await new AiAssistant(p).completeProduct('agua '.repeat(300), CTX);
    expect(p.requests).toHaveLength(0);
    expect(r.source).toBe('reglas');
    expect(r.notice).toContain('muy largo');
  });

  it('un dictado vacío tampoco gasta una consulta', async () => {
    const p = fake(FICHA);
    await new AiAssistant(p).completeProduct('   ', CTX);
    expect(p.requests).toHaveLength(0);
  });
});

describe('draftFromAi', () => {
  it('con una ficha toda vacía y sin nada en las reglas es un error', () => {
    const vacio = { ...FICHA, name: null, brand: null, price_soles: null, cost_soles: null, stock: null, content_amount: null, content_unit: null, category: null, supplier: null };
    expect(draftFromAi(vacio, parseProductDictation('', CTX), CTX)).toEqual({ error: 'La IA no devolvió un nombre' });
  });
});

describe('proveedor Anthropic (con una función `invoke` falsa)', () => {
  const req: AiProductRequest = { text: 'leche gloria', categories: ['Lácteos'], suppliers: ['Gloria SA'], today: '2026-12-18' };
  const ejecutar = (r: AiInvokeResult) => {
    const bodies: Record<string, unknown>[] = [];
    const p = anthropicProvider(async (body) => { bodies.push(body); return r; }, 'claude-haiku-4-5');
    return { p, bodies };
  };

  it('manda solo los campos permitidos y el modelo', async () => {
    const { p, bodies } = ejecutar({ ok: true, data: { ficha: FICHA, used: 5, limit: 300 } });
    const a = await p.completeProduct({ ...req, code: '123' });
    expect(a).toEqual({ ficha: FICHA, used: 5, limit: 300 });
    expect(Object.keys(bodies[0]).sort()).toEqual(['categories', 'code', 'model', 'suppliers', 'text', 'today']);
    expect(bodies[0].model).toBe('claude-haiku-4-5');
  });

  it('traduce los errores de la función a tipos de aviso', async () => {
    const kind = async (r: AiInvokeResult) => {
      try {
        await ejecutar(r).p.completeProduct(req);
      } catch (e) {
        return (e as AiError).kind;
      }
      return 'sin error';
    };
    expect(await kind({ ok: false, message: 'x', offline: true })).toBe('sin_internet');
    expect(await kind({ ok: false, status: 429, code: 'tope', message: 'x' })).toBe('tope');
    expect(await kind({ ok: false, status: 503, code: 'sin_clave', message: 'x' })).toBe('sin_clave');
    expect(await kind({ ok: false, status: 401, code: 'sin_sesion', message: 'x' })).toBe('sesion');
    expect(await kind({ ok: false, status: 503, code: 'sin_migracion', message: 'x' })).toBe('sin_migracion');
    expect(await kind({ ok: false, status: 502, code: 'respuesta', message: 'x' })).toBe('invalida');
    expect(await kind({ ok: false, status: 500, message: 'x' })).toBe('error');
    expect(await kind({ ok: true, data: {} })).toBe('invalida');
  });

  it('de punta a punta: el asistente con Anthropic cae a «Sin IA» cuando la función dice que se pasó el tope', async () => {
    const { p } = ejecutar({ ok: false, status: 429, code: 'tope', message: 'tope' });
    const r = await new AiAssistant(p).completeProduct(DICTADO, CTX);
    expect(r.source).toBe('reglas');
    expect(r.notice).toBe(fallbackNotice('tope'));
    expect(r.draft).toEqual(parseProductDictation(DICTADO, CTX));
  });
});

describe('Configuración › Asistente (preferencia del equipo)', () => {
  const memoria = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };

  it('sin nada guardado o ilegible, «Sin IA» con el modelo por defecto', () => {
    expect(readAiSettings(memoria())).toEqual(DEFAULT_AI_SETTINGS);
    expect(readAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
    const roto = memoria();
    roto.setItem(AI_SETTINGS_KEY, '{no json');
    expect(readAiSettings(roto)).toEqual(DEFAULT_AI_SETTINGS);
    expect(normalizeAiSettings({ provider: 'otro', model: 'Mal Modelo!' })).toEqual(DEFAULT_AI_SETTINGS);
  });

  it('guarda y vuelve a leer; rechaza un modelo inválido', () => {
    const s = memoria();
    const base = structuredClone(DEFAULT_AI_SETTINGS);
    expect(writeAiSettings(s, { ...base, provider: 'anthropic', model: 'claude-haiku-4-5' })).toBeNull();
    expect(readAiSettings(s)).toEqual({ ...base, provider: 'anthropic', model: 'claude-haiku-4-5' });
    expect(writeAiSettings(s, { ...base, provider: 'anthropic', model: 'Modelo raro!' })).toContain('modelo');
    expect(writeAiSettings(s, { ...base, provider: 'ninguna', model: '' })).toBeNull();
    expect(readAiSettings(s)).toEqual({ ...base, provider: 'ninguna', model: 'claude-haiku-4-5' });
    // Lo guardado antes del bloque 168 (solo proveedor y modelo) se lee con la API compatible vacía y el tope por defecto.
    s.setItem(AI_SETTINGS_KEY, JSON.stringify({ provider: 'anthropic', model: 'claude-haiku-4-5' }));
    expect(readAiSettings(s)).toEqual({ ...base, provider: 'anthropic' });
  });

  it('si no se puede guardar, lo dice', () => {
    const lleno = { getItem: () => null, setItem: () => { throw new Error('lleno'); } };
    expect(writeAiSettings(lleno, DEFAULT_AI_SETTINGS)).toContain('No se pudo guardar');
  });
});
