import { clientKey, fromOurApp, type Limiter } from './apiGuard';
import type { Cents } from './types';

/**
 * Carrito en vivo (bloque 255, pedido de V45C0 el 2026-12-26): un QR pequeño en la Caja que el cliente escanea para
 * ver en su celular, mientras se pasa cada producto, lo que está comprando. Dura 60 minutos si la venta no se confirma
 * y 7 días desde que se confirma (entonces muestra también el enlace de su boleta).
 *
 * Solo viaja lo que el cliente ve en la pantalla de la caja: nombre del negocio, productos, cantidades, precios,
 * descuentos y total. Nada del cliente (ni DNI ni nombre) ni del vendedor. El enlace lleva un id al azar de 128 bits;
 * para cambiar el carrito hace falta además un token que solo tiene la caja (el servidor guarda su resumen SHA-256).
 *
 * Rutas (en el Worker de Cloudflare y en el servidor de Vite):
 *   POST /api/vivo            → { id, token, expiresAt }          (solo desde la app)
 *   PUT  /api/vivo/<id>       → { version, expiresAt, status }     (Authorization: Bearer <token>)
 *   GET  /api/vivo/<id>?v=N   → la vista del cliente, o { same: true } si no cambió desde la versión N
 *   GET  /api/vivo/<id>/ws    → WebSocket (bloque 260): la vista al conectar y en cada cambio (solo en Cloudflare)
 *   POST /api/vivo/<id>/visita  → el celular del cliente avisa que abrió el enlace (bloque 260)
 *   GET  /api/vivo/<id>/visitas → quién lo abrió, solo para la caja (Authorization: Bearer <token>)
 */

export const LIVE_OPEN_MS = 60 * 60_000;
export const LIVE_CONFIRMED_MS = 7 * 24 * 60 * 60_000;
export const LIVE_HASH = '#vivo=';
export const LIVE_MAX_LINES = 150;
export const LIVE_MAX_BYTES = 24_000;
export const LIVE_NAME_MAX = 80;
/** Cada cuánto mira el celular del cliente si hubo cambios (solo con la pestaña a la vista). */
export const LIVE_POLL_MS = 2_500;
/** Pedidos por minuto y por IP: crear carritos y escribir (la caja) / leer (los clientes). */
export const LIVE_LIMITS = { create: 20, write: 240, read: 120 } as const;

export type LiveStatus = 'abierta' | 'confirmada' | 'cancelada';

export const LIVE_STATUS_TEXT: Record<LiveStatus, string> = {
  abierta: 'Se está pasando tu compra',
  confirmada: 'Venta confirmada',
  cancelada: 'La venta se canceló',
};

export interface LiveLine {
  name: string;
  quantity: number;
  unit: 'und' | 'kg';
  unitPriceCents: Cents;
  /** Importe de la línea ya con su descuento. */
  totalCents: Cents;
  /** «Promo 3×2», «−10 %»… */
  note?: string;
}

/** Lo que manda la caja en cada cambio. */
export interface LiveSnapshot {
  businessName: string;
  lines: LiveLine[];
  discountCents: Cents;
  totalCents: Cents;
}

export interface LiveConfirmation {
  saleNumber: number;
  /** El enlace «llévate tu boleta» del bloque 249 (la boleta va dentro del enlace, no en el servidor). */
  boletaLink?: string;
}

/**
 * Bloque 260: quién abrió el enlace. `device` es un id al azar que el navegador del cliente guarda (no es el IMEI ni
 * nada del celular); marca, modelo, sistema y navegador salen de lo que el propio navegador informa.
 */
export interface LiveVisit {
  device: string;
  brand: string;
  model: string;
  os: string;
  browser: string;
  firstAt: number;
  lastAt: number;
  count: number;
}

export const LIVE_MAX_VISITS = 30;
export const LIVE_DEVICE_RE = /^[A-Za-z0-9_-]{16,32}$/;
export const LIVE_VISIT_NOTICE = 'Para la seguridad de tu compra se registra el modelo de tu celular, la fecha y la hora en que abres este enlace.';

/** Lo que se guarda por carrito. */
export interface LiveRecord {
  id: string;
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
  status: LiveStatus;
  version: number;
  snapshot: LiveSnapshot | null;
  confirmation?: LiveConfirmation;
  visits?: LiveVisit[];
}

/** Lo que ve el cliente. */
export interface LiveView {
  status: LiveStatus;
  version: number;
  expiresAt: number;
  snapshot: LiveSnapshot | null;
  confirmation?: LiveConfirmation;
}

export interface LiveStore {
  get(id: string): Promise<LiveRecord | undefined>;
  put(record: LiveRecord): Promise<void>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const cents = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 1e9;
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : null);

/** Revisa lo que manda la caja: forma, tamaños y que el total cuadre con las líneas y el descuento. */
export function cleanSnapshot(v: unknown): LiveSnapshot | null {
  if (!isObj(v) || !Array.isArray(v.lines) || v.lines.length > LIVE_MAX_LINES) return null;
  const businessName = text(v.businessName, LIVE_NAME_MAX) ?? '';
  const lines: LiveLine[] = [];
  for (const l of v.lines) {
    if (!isObj(l)) return null;
    const name = text(l.name, LIVE_NAME_MAX);
    const quantity = l.quantity;
    if (!name || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000) return null;
    if (!cents(l.unitPriceCents) || !cents(l.totalCents) || l.unitPriceCents < 0 || l.totalCents < 0) return null;
    const note = text(l.note, 40);
    lines.push({ name, quantity, unit: l.unit === 'kg' ? 'kg' : 'und', unitPriceCents: l.unitPriceCents, totalCents: l.totalCents, ...(note ? { note } : {}) });
  }
  if (!cents(v.discountCents) || !cents(v.totalCents) || v.discountCents < 0 || v.totalCents < 0) return null;
  const sum = lines.reduce((s, l) => s + l.totalCents, 0);
  if (Math.abs(sum - v.discountCents - v.totalCents) > 1) return null;
  return { businessName, lines, discountCents: v.discountCents, totalCents: v.totalCents };
}

function cleanConfirmation(v: unknown): LiveConfirmation | null {
  if (!isObj(v) || !Number.isInteger(v.saleNumber) || (v.saleNumber as number) < 1) return null;
  const link = typeof v.boletaLink === 'string' && v.boletaLink.length <= 4_000 && /^https?:\/\/[^\s]+#boleta=[A-Za-z0-9_-]+$/.test(v.boletaLink) ? v.boletaLink : undefined;
  return { saleNumber: v.saleNumber as number, ...(link ? { boletaLink: link } : {}) };
}

export const viewOf = (r: LiveRecord): LiveView => ({
  status: r.status,
  version: r.version,
  expiresAt: r.expiresAt,
  snapshot: r.snapshot,
  ...(r.confirmation ? { confirmation: r.confirmation } : {}),
});

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomId = (bytes = 16) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const LIVE_ID_RE = /^[A-Za-z0-9_-]{22}$/;

export async function tokenHash(token: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

/** Igualdad en tiempo constante (el resumen del token). */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export interface LiveApiDeps {
  store: LiveStore;
  /** Un limitador por tipo de pedido (crear / escribir / leer). */
  limiters: Record<keyof typeof LIVE_LIMITS, Limiter>;
  now?: () => number;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' } as const;
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const fail = (status: number, error: string, extra: Record<string, string> = {}) => json({ error }, status, extra);

async function allowed(limiter: Limiter, request: Request, now: number): Promise<boolean> {
  try {
    return (await limiter(clientKey(request.headers), now)).ok;
  } catch {
    return true; // si el contador falla no se cae la caja
  }
}

async function tokenOk(request: Request, record: LiveRecord): Promise<boolean> {
  const auth = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  return !!auth && sameText(await tokenHash(auth), record.tokenHash);
}

/** Manejador de `/api/vivo…` (puro: el almacén y los límites se inyectan). */
export function liveCartApi(deps: LiveApiDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;
  return async (request) => {
    const url = new URL(request.url);
    const rest = url.pathname.replace(/^\/api\/vivo\/?/, '');
    const t = now();

    if (!rest) {
      if (request.method !== 'POST') return fail(405, 'Usa POST.', { allow: 'POST' });
      if (!fromOurApp(request)) return fail(403, 'Solo desde la app Facturo.');
      if (!(await allowed(deps.limiters.create, request, t))) return fail(429, 'Demasiados carritos nuevos: espera un minuto.', { 'retry-after': '60' });
      const id = randomId();
      const token = randomId(32);
      const record: LiveRecord = { id, tokenHash: await tokenHash(token), createdAt: t, expiresAt: t + LIVE_OPEN_MS, status: 'abierta', version: 0, snapshot: null };
      await deps.store.put(record);
      return json({ id, token, expiresAt: record.expiresAt }, 201);
    }

    const [cartId, sub = ''] = rest.split('/', 2);
    if (!LIVE_ID_RE.test(cartId) || !['', 'visita', 'visitas'].includes(sub)) return fail(404, 'No existe.');
    const record = await deps.store.get(cartId);
    if (!record) return fail(404, 'Este enlace no existe o ya se borró.');
    if (record.expiresAt <= t) return fail(410, 'Este enlace ya venció.');

    if (sub === 'visita') {
      if (request.method !== 'POST') return fail(405, 'Usa POST.', { allow: 'POST' });
      if (!fromOurApp(request)) return fail(403, 'Solo desde la página de la compra.');
      if (!(await allowed(deps.limiters.read, request, t))) return fail(429, 'Muchas consultas: espera un momento.', { 'retry-after': '30' });
      let input: unknown;
      try {
        input = JSON.parse((await request.text()).slice(0, 1_000));
      } catch {
        return fail(400, 'No es JSON.');
      }
      if (!isObj(input) || typeof input.device !== 'string' || !LIVE_DEVICE_RE.test(input.device)) return fail(400, 'Falta el id del equipo.');
      const info = deviceFromUa(request.headers.get('user-agent') ?? '', { model: text(input.model, 40) ?? undefined, platform: text(input.platform, 20) ?? undefined });
      await deps.store.put({ ...record, visits: addVisit(record.visits ?? [], { device: input.device, ...info }, t) });
      return json({ ok: true });
    }
    if (sub === 'visitas') {
      if (request.method !== 'GET') return fail(405, 'Usa GET.', { allow: 'GET' });
      if (!(await tokenOk(request, record))) return fail(403, 'Solo la caja ve quién abrió el enlace.');
      return json({ visits: record.visits ?? [] });
    }

    if (request.method === 'GET') {
      if (!(await allowed(deps.limiters.read, request, t))) return fail(429, 'Muchas consultas: espera un momento.', { 'retry-after': '30' });
      const v = url.searchParams.get('v');
      if (v !== null && /^\d+$/.test(v) && Number(v) === record.version) return json({ same: true, version: record.version, expiresAt: record.expiresAt });
      return json(viewOf(record));
    }

    if (request.method !== 'PUT') return fail(405, 'Usa GET o PUT.', { allow: 'GET, PUT' });
    if (!fromOurApp(request)) return fail(403, 'Solo desde la app Facturo.');
    if (!(await tokenOk(request, record))) return fail(403, 'No puedes cambiar este carrito.');
    if (!(await allowed(deps.limiters.write, request, t))) return fail(429, 'Demasiados cambios: espera un momento.', { 'retry-after': '10' });
    if (record.status !== 'abierta') return fail(409, record.status === 'confirmada' ? 'La venta ya se confirmó.' : 'La venta ya se canceló.');
    const body = await request.text();
    if (body.length > LIVE_MAX_BYTES) return fail(413, 'El carrito es demasiado grande.');
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return fail(400, 'No es JSON.');
    }
    if (!isObj(input)) return fail(400, 'No es un carrito.');
    const next: LiveRecord = { ...record, version: record.version + 1 };
    if (input.snapshot !== undefined) {
      const snap = cleanSnapshot(input.snapshot);
      if (!snap) return fail(400, 'El carrito no tiene la forma esperada o no cuadra el total.');
      next.snapshot = snap;
    }
    if (input.status === 'confirmada') {
      const c = cleanConfirmation(input.confirmation);
      if (!c) return fail(400, 'Falta el número de la venta.');
      if (!next.snapshot?.lines.length) return fail(400, 'Una venta confirmada tiene productos.');
      next.status = 'confirmada';
      next.confirmation = c;
      next.expiresAt = t + LIVE_CONFIRMED_MS; // 7 días desde que se confirma
    } else if (input.status === 'cancelada') {
      next.status = 'cancelada'; // vence a los 60 minutos de creado, como cualquier venta sin confirmar
    } else if (input.status !== undefined && input.status !== 'abierta') return fail(400, 'Estado desconocido.');
    await deps.store.put(next);
    return json({ version: next.version, expiresAt: next.expiresAt, status: next.status });
  };
}

/** Almacén en memoria (servidor de Vite y pruebas): borra lo vencido cada tanto. */
export function memoryLiveStore(now: () => number = Date.now, max = 5_000): LiveStore {
  const map = new Map<string, LiveRecord>();
  return {
    get: async (id) => {
      const r = map.get(id);
      if (r && r.expiresAt <= now()) {
        map.delete(id);
        return undefined;
      }
      return r;
    },
    put: async (r) => {
      if (map.size >= max) for (const [k, v] of map) if (v.expiresAt <= now()) map.delete(k);
      if (map.size >= max) map.delete(map.keys().next().value!);
      map.set(r.id, r);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Lado de la app

export interface LiveSourceLine {
  name: string;
  quantity: number;
  unit?: 'und' | 'kg';
  unitPriceCents: Cents;
  grossCents: Cents;
  lineDiscountCents: Cents;
  note?: string;
}

/** Lo que muestra la caja → lo que ve el cliente. El descuento a toda la venta va aparte, en `discountCents`. */
export function liveSnapshot(businessName: string, lines: LiveSourceLine[], saleDiscountCents: Cents, totalCents: Cents): LiveSnapshot {
  return {
    businessName: businessName.trim().slice(0, LIVE_NAME_MAX),
    lines: lines.slice(0, LIVE_MAX_LINES).map((l) => ({
      name: l.name.trim().slice(0, LIVE_NAME_MAX) || 'Producto',
      quantity: l.quantity,
      unit: l.unit === 'kg' ? 'kg' : 'und',
      unitPriceCents: l.unitPriceCents,
      totalCents: l.grossCents - l.lineDiscountCents,
      ...(l.note ? { note: l.note.slice(0, 40) } : {}),
    })),
    discountCents: saleDiscountCents,
    totalCents,
  };
}

export const liveLink = (origin: string, id: string) => `${origin.replace(/\/+$/, '')}/${LIVE_HASH}${id}`;

export function liveIdFromHash(hash: string): string | null {
  if (!hash.startsWith(LIVE_HASH)) return null;
  const id = hash.slice(LIVE_HASH.length);
  return LIVE_ID_RE.test(id) ? id : null;
}

/** «Se borra en 54 min» / «Disponible hasta el 02/01/2027». */
export function liveExpiryText(view: Pick<LiveView, 'status' | 'expiresAt'>, now: number): string {
  const ms = view.expiresAt - now;
  if (ms <= 0) return 'Este enlace ya venció';
  if (view.status === 'confirmada') {
    const d = new Date(view.expiresAt);
    const dd = (n: number) => String(n).padStart(2, '0');
    return `Disponible hasta el ${dd(d.getDate())}/${dd(d.getMonth() + 1)}/${d.getFullYear()}`;
  }
  const min = Math.max(1, Math.ceil(ms / 60_000));
  return `Este enlace se borra en ${min} min si la venta no se confirma`;
}

// ---------------------------------------------------------------------------------------------------------------
// Bloque 260: WebSocket y visitas

/** `wss://facturo…/api/vivo/<id>/ws` (o `ws://` en desarrollo). */
export function liveSocketUrl(origin: string, id: string): string {
  return `${origin.replace(/^http/, 'ws').replace(/\/+$/, '')}/api/vivo/${id}/ws`;
}

/** Mensaje que manda el servidor por el WebSocket: la vista entera. Estricto: cualquier otra cosa → null. */
export function viewFromSocket(raw: unknown): LiveView | null {
  if (typeof raw !== 'string' || raw.length > LIVE_MAX_BYTES * 2) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!isObj(v) || !['abierta', 'confirmada', 'cancelada'].includes(v.status as string)) return null;
    if (!Number.isInteger(v.version) || typeof v.expiresAt !== 'number') return null;
    const snapshot = v.snapshot === null ? null : cleanSnapshot(v.snapshot);
    if (v.snapshot !== null && !snapshot) return null;
    const confirmation = v.confirmation === undefined ? undefined : cleanConfirmation(v.confirmation);
    return { status: v.status as LiveStatus, version: v.version as number, expiresAt: v.expiresAt, snapshot, ...(confirmation ? { confirmation } : {}) };
  } catch {
    return null;
  }
}

const BRANDS: [RegExp, string][] = [
  [/^(iphone|ipad|ipod|mac)/i, 'Apple'],
  [/^(sm-|galaxy|samsung)/i, 'Samsung'],
  [/^(redmi|poco|mi |xiaomi|m2\d{3}|2\d{5,})/i, 'Xiaomi'],
  [/^(moto|xt\d{4})/i, 'Motorola'],
  [/^pixel/i, 'Google'],
  [/^(huawei|[a-z]{3}-(?:l|lx|al|tl)\d)/i, 'Huawei'],
  [/^(honor)/i, 'Honor'],
  [/^(cph\d|oppo)/i, 'OPPO'],
  [/^(rmx\d|realme)/i, 'realme'],
  [/^(v\d{4}|vivo)/i, 'vivo'],
  [/^infinix/i, 'Infinix'],
  [/^tecno/i, 'TECNO'],
  [/^nokia/i, 'Nokia'],
  [/^(lm-|lg)/i, 'LG'],
  [/^zte/i, 'ZTE'],
];

const clip = (s: string, max = 40) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Marca, modelo, sistema y navegador desde el User-Agent (y la pista `model` de `navigator.userAgentData`, que Chrome
 * en Android sí da: el User-Agent nuevo trae «K» en vez del modelo). Lo que no se sabe queda «¿?».
 */
export function deviceFromUa(ua: string, hint: { model?: string; platform?: string } = {}): Pick<LiveVisit, 'brand' | 'model' | 'os' | 'browser'> {
  let os = '¿?';
  const android = /Android\s?([\d.]+)?/i.exec(ua);
  const ios = /(?:iPhone|CPU) OS (\d+)[_\d]*/i.exec(ua);
  if (android) os = `Android${android[1] ? ` ${android[1].split('.')[0]}` : ''}`;
  else if (ios) os = `iOS ${ios[1]}`;
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  else if (hint.platform) os = clip(hint.platform, 20);

  let model = hint.model ? clip(hint.model) : '';
  if (!model && android) {
    const m = /Android[^;)]*;\s*(?:[a-z]{2}[-_][a-z]{2};\s*)?([^;)]+?)(?:\s+Build\/[^;)]*)?(?:;|\))/i.exec(ua);
    if (m && m[1] && m[1].trim() !== 'K' && !/^wv$/i.test(m[1].trim())) model = clip(m[1]);
  }
  if (!model) model = /iPad/i.test(ua) ? 'iPad' : /iPhone/i.test(ua) ? 'iPhone' : /Macintosh/i.test(ua) ? 'Mac' : '';

  const brand = BRANDS.find(([re]) => re.test(model))?.[1] ?? (/(SamsungBrowser)/i.test(ua) ? 'Samsung' : '¿?');
  const browser = /Instagram/i.test(ua) ? 'Instagram' : /FBAN|FBAV/i.test(ua) ? 'Facebook' : /WhatsApp/i.test(ua) ? 'WhatsApp'
    : /Edg(?:A|iOS)?\//i.test(ua) ? 'Edge' : /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : /OPR\/|Opera/i.test(ua) ? 'Opera'
    : /FxiOS|Firefox/i.test(ua) ? 'Firefox' : /CriOS|Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : '¿?';
  return { brand, model: model || '¿?', os, browser };
}

/** Suma una visita: el mismo equipo no se repite (cuenta las veces y la última hora). Guarda las últimas 30. */
export function addVisit(visits: LiveVisit[], v: Omit<LiveVisit, 'firstAt' | 'lastAt' | 'count'>, at: number): LiveVisit[] {
  const old = visits.find((x) => x.device === v.device);
  const rest = visits.filter((x) => x.device !== v.device);
  const next: LiveVisit = old ? { ...old, ...v, firstAt: old.firstAt, lastAt: at, count: old.count + 1 } : { ...v, firstAt: at, lastAt: at, count: 1 };
  return [next, ...rest].slice(0, LIVE_MAX_VISITS);
}

/** «Samsung SM-A155M · Android 14 · Chrome». */
export function visitLabel(v: Pick<LiveVisit, 'brand' | 'model' | 'os' | 'browser'>): string {
  const name = v.model.toLowerCase().startsWith(v.brand.toLowerCase()) || v.brand === '¿?' ? v.model : `${v.brand} ${v.model}`;
  return [name === '¿?' ? 'Celular' : name, v.os !== '¿?' ? v.os : '', v.browser !== '¿?' ? v.browser : ''].filter(Boolean).join(' · ');
}

/** Registro del equipo de la caja: visitas de todos los carritos (para el análisis). */
export interface VisitLogItem extends LiveVisit {
  cartId: string;
}
export const VISIT_LOG_KEY = 'pos-app/live-visits';
export const VISIT_LOG_MAX = 500;

export function mergeVisitLog(log: VisitLogItem[], cartId: string, visits: LiveVisit[]): VisitLogItem[] {
  const fresh = visits.map((v) => ({ ...v, cartId }));
  const keys = new Set(fresh.map((v) => `${cartId}|${v.device}`));
  return [...fresh, ...log.filter((x) => !keys.has(`${x.cartId}|${x.device}`))].sort((a, b) => b.lastAt - a.lastAt).slice(0, VISIT_LOG_MAX);
}

export function parseVisitLog(raw: string | null): VisitLogItem[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    return data.filter((x): x is VisitLogItem => isObj(x) && typeof x.cartId === 'string' && typeof x.device === 'string' && typeof x.lastAt === 'number' && typeof x.firstAt === 'number' && typeof x.count === 'number' && typeof x.model === 'string' && typeof x.brand === 'string' && typeof x.os === 'string' && typeof x.browser === 'string').slice(0, VISIT_LOG_MAX);
  } catch {
    return [];
  }
}
