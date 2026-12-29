/**
 * Escuchar los yapeos (bloque 267, pedido de V45C0). Yape no tiene una API para cuentas de personas, así que se usa
 * lo que sí hay: la **notificación** que Yape muestra en el celular del negocio. Una app de reenvío de Android
 * (MacroDroid, u otra que haga un POST al llegar una notificación) la manda al buzón de Facturo:
 *
 *   POST /api/yapeos            → crea el buzón (solo desde la app): {id, token}. El token se guarda solo como SHA-256.
 *   POST /api/yapeos/<id>       → el celular reenvía la notificación (texto plano o JSON {text, title, at}) con
 *                                 `Authorization: Bearer <token>` (o `?clave=<token>` si la app de reenvío no deja
 *                                 poner cabeceras). Se lee el monto, el nombre y el código de seguridad.
 *   GET  /api/yapeos/<id>?desde=<ms> → la app lee los yapeos (con el token).
 *
 * Lo que se guarda: monto, nombre tal como lo muestra Yape, código de seguridad, hora y el texto (recortado). Se
 * borra lo de más de 40 días. Nunca se toca el dinero: es un aviso para cuadrar la caja, no un pago confirmado (lo
 * que vale es lo que dice la app de Yape).
 */
import { clientKey, fromOurApp, type Limiter } from './apiGuard';
import { randomId, tokenHash } from './liveCart';
import type { Cents } from './types';

export const YAPE_INBOX_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const YAPE_KEEP_MS = 40 * 24 * 60 * 60_000;
export const YAPE_MAX_ITEMS = 3_000;
export const YAPE_RAW_MAX = 300;
export const YAPE_BODY_MAX = 4_000;
/** Dos avisos iguales en menos de esto son el mismo yapeo (la app de reenvío a veces dispara dos veces). */
export const YAPE_DUPLICATE_MS = 3 * 60_000;
export const YAPE_LIMITS = { create: 10, post: 120, read: 240 } as const;
export const YAPE_POLL_MS = 3_000;
export const YAPE_INBOX_KEY = 'pos-app/yape-inbox';

export interface Yapeo {
  id: string;
  amountCents: Cents;
  /** Quien yapeó, como lo escribe Yape («Juan P. Pérez»); vacío si el aviso no lo trae. */
  name: string;
  /** Código de seguridad de 3 dígitos, si viene en el aviso. */
  code?: string;
  /** Cuándo llegó (ms). */
  at: number;
  raw: string;
}

export interface YapeInboxRecord {
  id: string;
  tokenHash: string;
  createdAt: number;
  yapeos: Yapeo[];
  /** Avisos que llegaron pero no parecían un yapeo recibido (para la guía: «llegan, pero no se entienden»). */
  ignored: number;
  lastAt?: number;
}

export interface YapeInboxStore {
  get(id: string): Promise<YapeInboxRecord | undefined>;
  put(record: YapeInboxRecord): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------------------
// Lector de la notificación

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** «S/ 1,250.50», «S/.12», «S/ 12,50», «PEN 8» → céntimos. */
function amountFrom(text: string): Cents | null {
  const m = /(?:S\/\.?|PEN)\s*(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i.exec(text);
  if (!m) return null;
  let n = m[1].replace(/\s/g, '');
  const dec = /[.,](\d{1,2})$/.exec(n);
  let cents = 0;
  if (dec) {
    cents = Number(dec[1].padEnd(2, '0'));
    n = n.slice(0, -dec[0].length);
  }
  const soles = Number(n.replace(/[.,]/g, ''));
  if (!Number.isFinite(soles)) return null;
  const total = soles * 100 + cents;
  return total > 0 && total <= 50_000_00 ? total : null;
}

const NAME_STOP = /\b(te|ha|le|por|un|una|el|la|s\/|yape|yapeo|pago|codigo)\b/;

function cleanName(raw: string): string {
  // El punto final se quita salvo en una inicial («Rosa Q.»).
  const s = raw.replace(/[¡!,:;*]+$/g, '').replace(/(\p{L}{2,})\.+$/u, '$1').replace(/^[¡!\s]+/, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 60 || /\d/.test(s) || NAME_STOP.test(fold(s))) return '';
  return s;
}

/** Busca el nombre con las formas que usa Yape y otras parecidas. */
function nameFrom(text: string): string {
  const patterns = [
    /([A-ZÁÉÍÓÚÑ][\p{L}.' ]{1,58}?)\s+te\s+(?:envi[oó]|yape[oó]|ha\s+yapeado|ha\s+enviado|pag[oó])/u,
    /(?:recibiste|te\s+lleg[oó]|llego)\s+(?:un\s+)?(?:yape(?:o)?|pago)?\s*(?:de|por)\s+S\/\.?\s*[\d.,]+\s+de\s+([\p{L}.' ]{2,60})/iu,
    /(?:yape(?:o)?|pago)\s+de\s+([A-ZÁÉÍÓÚÑ][\p{L}.' ]{1,58}?)(?=\s+por\b|\s*[,!]|\.\s+\p{Lu}|\.\s*$|\s*$)/u,
    /\bde\s+([A-ZÁÉÍÓÚÑ][\p{L}.' ]{1,58}?)(?=\s+por\b|\s*[,!]|\.\s+\p{Lu}|\.\s*$|\s*$)/u,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    const name = m ? cleanName(m[1]) : '';
    if (name) return name;
  }
  return '';
}

/** Avisos que NO son dinero que entró: solicitudes de pago, yapeos enviados, promociones. */
function notIncoming(folded: string): boolean {
  return /solicit|te (?:pide|pidio)|yapeaste|enviaste|pagaste|transferiste|promo|descuento|sorteo|gana |recarga/.test(folded);
}

/**
 * Lee una notificación de Yape. Devuelve null si no parece dinero recibido (sin monto, o es una solicitud de pago,
 * un yapeo que tú hiciste o publicidad).
 */
export function parseYapeNotification(input: { text: string; title?: string }, at: number): Omit<Yapeo, 'id'> | null {
  const text = [input.title ?? '', input.text].map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  if (!text) return null;
  const folded = fold(text);
  if (notIncoming(folded)) return null;
  if (!/yape|recibiste|te envi|te lleg|pago/.test(folded)) return null;
  const amountCents = amountFrom(text);
  if (amountCents == null) return null;
  const code = /c[oó]digo(?:\s+de\s+seguridad)?(?:\s+es)?\s*:?\s*(\d{3})\b/i.exec(text)?.[1];
  return { amountCents, name: nameFrom(text), ...(code ? { code } : {}), at, raw: text.slice(0, YAPE_RAW_MAX) };
}

/** ¿Es el mismo aviso que uno que ya llegó hace poco? */
export function isDuplicate(list: readonly Yapeo[], y: Omit<Yapeo, 'id'>): boolean {
  return list.some((o) => Math.abs(o.at - y.at) < YAPE_DUPLICATE_MS && o.amountCents === y.amountCents && (o.raw === y.raw || (!!o.code && o.code === y.code)));
}

/** Agrega un yapeo, borra lo de más de 40 días y no deja pasar de `YAPE_MAX_ITEMS`. */
export function addYapeo(list: readonly Yapeo[], y: Yapeo, now: number): Yapeo[] {
  return [...list.filter((o) => now - o.at < YAPE_KEEP_MS), y].slice(-YAPE_MAX_ITEMS);
}

// ---------------------------------------------------------------------------------------------------------------
// Manejador HTTP (puro: el almacén y los límites se inyectan)

export interface YapeApiDeps {
  store: YapeInboxStore;
  limiters: Record<keyof typeof YAPE_LIMITS, Limiter>;
  now?: () => number;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' } as const;
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const fail = (status: number, error: string, extra: Record<string, string> = {}) => json({ error }, status, extra);

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function allowed(limiter: Limiter, request: Request, now: number): Promise<boolean> {
  try {
    return (await limiter(clientKey(request.headers), now)).ok;
  } catch {
    return true;
  }
}

function tokenOf(request: Request): string | null {
  const header = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (header) return header;
  const q = new URL(request.url).searchParams.get('clave');
  return q && /^[A-Za-z0-9_-]{20,}$/.test(q) ? q : null;
}

async function tokenOk(request: Request, record: YapeInboxRecord): Promise<boolean> {
  const t = tokenOf(request);
  return !!t && sameText(await tokenHash(t), record.tokenHash);
}

/** Lo que llega del celular: JSON {text, title?} (o {mensaje}/{body}) o texto plano. */
export function forwardedText(body: string): { text: string; title?: string } | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const o = JSON.parse(trimmed) as Record<string, unknown>;
      const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v): v is string => typeof v === 'string' && v.trim() !== '');
      const text = pick('text', 'texto', 'mensaje', 'message', 'body', 'notification');
      const title = pick('title', 'titulo');
      if (!text && !title) return null;
      return { text: text ?? '', ...(title ? { title } : {}) };
    } catch {
      /* no era JSON: se toma como texto */
    }
  }
  return { text: trimmed };
}

/** Manejador de `/api/yapeos…`. */
export function yapeInboxApi(deps: YapeApiDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;
  return async (request) => {
    const url = new URL(request.url);
    const rest = url.pathname.replace(/^\/api\/yapeos\/?/, '');
    const t = now();

    if (!rest) {
      if (request.method !== 'POST') return fail(405, 'Usa POST.', { allow: 'POST' });
      if (!fromOurApp(request)) return fail(403, 'Solo desde la app Facturo.');
      if (!(await allowed(deps.limiters.create, request, t))) return fail(429, 'Demasiados buzones nuevos: espera un minuto.', { 'retry-after': '60' });
      const id = randomId();
      const token = randomId(32);
      await deps.store.put({ id, tokenHash: await tokenHash(token), createdAt: t, yapeos: [], ignored: 0 });
      return json({ id, token }, 201);
    }

    const id = rest.split('/')[0];
    if (!YAPE_INBOX_ID_RE.test(id) || rest !== id) return fail(404, 'No existe.');
    const record = await deps.store.get(id);
    if (!record) return fail(404, 'Este buzón no existe.');
    if (!(await tokenOk(request, record))) return fail(403, 'La clave del buzón no es correcta.');

    if (request.method === 'GET') {
      if (!(await allowed(deps.limiters.read, request, t))) return fail(429, 'Muchas consultas: espera un momento.', { 'retry-after': '10' });
      const since = Number(url.searchParams.get('desde') ?? '0');
      const from = Number.isFinite(since) ? since : 0;
      return json({ yapeos: record.yapeos.filter((y) => y.at > from), ignored: record.ignored, lastAt: record.lastAt ?? null });
    }

    if (request.method !== 'POST') return fail(405, 'Usa GET o POST.', { allow: 'GET, POST' });
    if (!(await allowed(deps.limiters.post, request, t))) return fail(429, 'Demasiados avisos: espera un momento.', { 'retry-after': '30' });
    const body = await request.text();
    if (body.length > YAPE_BODY_MAX) return fail(413, 'El aviso es demasiado largo.');
    const input = forwardedText(body);
    if (!input) return fail(400, 'El aviso llegó vacío: revisa que la app de reenvío mande el texto de la notificación.');
    const parsed = parseYapeNotification(input, t);
    if (!parsed) {
      // Se contesta 200 para que la app de reenvío no lo reintente: simplemente no era un yapeo recibido.
      await deps.store.put({ ...record, ignored: record.ignored + 1, lastAt: t });
      return json({ ok: true, yapeo: null, motivo: 'No parece un yapeo recibido (sin monto, o es una solicitud o un pago tuyo).' });
    }
    if (isDuplicate(record.yapeos, parsed)) return json({ ok: true, yapeo: null, motivo: 'Repetido: ya llegó ese mismo aviso.' });
    const yapeo: Yapeo = { id: randomId(9), ...parsed };
    await deps.store.put({ ...record, yapeos: addYapeo(record.yapeos, yapeo, t), lastAt: t });
    return json({ ok: true, yapeo }, 201);
  };
}

/** Almacén en memoria (servidor de Vite y pruebas). */
export function memoryYapeStore(max = 1_000): YapeInboxStore {
  const map = new Map<string, YapeInboxRecord>();
  return {
    get: async (id) => map.get(id),
    put: async (r) => {
      if (!map.has(r.id) && map.size >= max) map.delete(map.keys().next().value!);
      map.set(r.id, r);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Lado de la app

export interface YapeInboxLink {
  id: string;
  token: string;
}

export function parseInboxLink(raw: string | null): YapeInboxLink | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<YapeInboxLink>;
    return typeof o.id === 'string' && YAPE_INBOX_ID_RE.test(o.id) && typeof o.token === 'string' && /^[A-Za-z0-9_-]{20,}$/.test(o.token) ? { id: o.id, token: o.token } : null;
  } catch {
    return null;
  }
}

/** Dirección que se pega en la app de reenvío. */
export const inboxPostUrl = (origin: string, id: string) => `${origin.replace(/\/+$/, '')}/api/yapeos/${id}`;

/** Limpia la respuesta del servidor (no se confía en ella a ciegas). */
export function cleanYapeos(raw: unknown): Yapeo[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((y) => {
    if (!y || typeof y !== 'object') return [];
    const o = y as Record<string, unknown>;
    if (typeof o.id !== 'string' || !Number.isInteger(o.amountCents) || typeof o.at !== 'number') return [];
    return [{ id: o.id, amountCents: o.amountCents as number, name: typeof o.name === 'string' ? o.name : '', ...(typeof o.code === 'string' ? { code: o.code } : {}), at: o.at, raw: typeof o.raw === 'string' ? o.raw : '' }];
  });
}

/** Yapeos de un día (Lima): cantidad y total. */
export function yapeosOfDay(list: readonly Yapeo[], day: string, dayOf: (iso: string) => string): { items: Yapeo[]; count: number; totalCents: Cents } {
  const items = list.filter((y) => dayOf(new Date(y.at).toISOString()) === day).sort((a, b) => a.at - b.at);
  return { items, count: items.length, totalCents: items.reduce((s, y) => s + y.amountCents, 0) };
}

/** Cuadre del cierre: yapeos avisados vs. cobros con Yape registrados en las ventas del día. */
export function yapeReconcile(noticedCents: Cents, registeredCents: Cents): { diffCents: Cents; text: string } {
  const diff = noticedCents - registeredCents;
  const s = (c: number) => `S/ ${(Math.abs(c) / 100).toFixed(2)}`;
  if (diff === 0) return { diffCents: 0, text: 'Cuadra: lo avisado por Yape es igual a lo cobrado con Yape.' };
  return diff > 0
    ? { diffCents: diff, text: `Llegaron ${s(diff)} más por Yape de lo registrado en las ventas (¿un yapeo sin venta o cobrado con otro medio?).` }
    : { diffCents: diff, text: `Faltan ${s(diff)}: hay ventas cobradas con Yape sin aviso de Yape (revisa la app de Yape).` };
}

/** El yapeo que probablemente paga este cobro: el más reciente con ese monto desde que se abrió el cobro. */
export function matchingYapeo(list: readonly Yapeo[], amountCents: Cents, since: number, usedIds: ReadonlySet<string> = new Set()): Yapeo | null {
  const hits = list.filter((y) => y.at >= since && y.amountCents === amountCents && !usedIds.has(y.id));
  return hits.length ? hits[hits.length - 1] : null;
}

/** Texto corto para la referencia de la venta: «Yape de Juan P. · cód. 123». */
export function yapeoReference(y: Yapeo): string {
  return ['Yape', y.name ? `de ${y.name}` : '', y.code ? `· cód. ${y.code}` : ''].filter(Boolean).join(' ').slice(0, 60);
}
