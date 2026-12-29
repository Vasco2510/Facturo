/**
 * Base pública de productos (bloque 157): dado un código de barras, propone la ficha (nombre, marca, contenido,
 * categoría y foto) desde una base abierta. Hoy hay un adaptador: Open Food Facts (gratis, sin clave ni cuenta; sus
 * datos están bajo la licencia ODbL, así que se cita la fuente en la nota del producto).
 *
 * - **Apagado por defecto** (`Settings.lookup.enabled`): solo al encenderlo en Equipo › Configuración se consulta. Lo
 *   único que sale de la app es el **código de barras** (nunca nombres, precios ni nada del negocio), y solo si es un
 *   EAN/UPC válido de producto: los códigos internos (200…, prefijos 20–29) y los de QR no se envían.
 * - Sin conexión (o si la base tarda más de unos segundos) no se rompe: devuelve `unavailable` y se sigue a mano.
 * - La **foto** nunca se descarga sola: la pantalla la ofrece y solo se baja si la persona la confirma (y solo si lo
 *   permite `lookup.usePhoto`).
 * - Navegador: `fetch` no deja poner `User-Agent` (y un encabezado propio obligaría a un permiso previo de CORS que la
 *   API pública no da), así que no se manda; la API de Open Food Facts funciona sin él desde páginas web.
 *
 * El adaptador recibe `fetch` por parámetro: las pruebas usan uno falso (sin red).
 */
import { isValidGS1 } from './barcode';
import { contentFromText } from './productRegister';
import { guessCategory } from './productDictation';
import { foldText } from './search';

export interface LookupSettings {
  /** Consultar la base pública al escanear un código desconocido. */
  enabled: boolean;
  /** Permitir ofrecer la foto de la base (se baja solo si la persona lo confirma). */
  usePhoto: boolean;
}

export const DEFAULT_LOOKUP: LookupSettings = { enabled: false, usePhoto: false };

export function normalizeLookup(raw: unknown): LookupSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { enabled: r.enabled === true, usePhoto: r.usePhoto === true };
}

export function lookupProblem(l: LookupSettings): string | null {
  if (typeof l?.enabled !== 'boolean' || typeof l?.usePhoto !== 'boolean') return 'La base pública de productos debe ser sí o no';
  return null;
}

/** Aviso que acompaña al interruptor en Configuración. */
export const LOOKUP_NOTICE =
  'Al encender esta opción, al escanear un código que no tienes, la app consulta Open Food Facts (base pública y gratuita) ' +
  'para proponer el nombre, la marca y el contenido. Solo se envía el código de barras: ningún dato de tu negocio. ' +
  'Los datos son de Open Food Facts y están bajo la licencia ODbL (se cita la fuente en la nota del producto).';

export const OFF_NAME = 'Open Food Facts';
export const OFF_SOURCE_NOTE = 'Datos: Open Food Facts (ODbL)';
export const OFF_PHOTO_NOTE = 'Foto: Open Food Facts (CC BY-SA)';

/** Lo que la base sabe de un código, ya limpio. */
export interface LookupInfo {
  code: string;
  name: string;
  brand?: string;
  /** «500 ml». */
  content?: string;
  /** Nombre de categoría propuesto (de la lista de la tienda o de las conocidas), si se pudo adivinar. */
  category?: string;
  /** Foto de la base (solo se ofrece; no se baja sola). */
  imageUrl?: string;
  source: string;
  /** Enlace a la ficha en la fuente; vacío si no hay (plantilla, lo agregado a mano). */
  sourceUrl: string;
  /** Cita para la nota del producto; sin el campo = la de Open Food Facts; vacía = no se cita (bloque 188). */
  credit?: string;
  /** Cita de la foto; sin el campo = la de Open Food Facts. */
  photoCredit?: string;
}

export type LookupOutcome =
  | { status: 'found'; info: LookupInfo }
  | { status: 'not_found' }
  /** Sin conexión, tardó demasiado o la base falló: se sigue a mano. */
  | { status: 'unavailable'; reason: string }
  /** El código no es de un producto con código de barras (interno, QR…): no se consultó. */
  | { status: 'skipped'; reason: string };

export interface ProductLookup {
  readonly label: string;
  lookup(code: string): Promise<LookupOutcome>;
}

/** ¿Es un EAN/UPC de producto que se puede consultar? Los internos (prefijo 20–29) y los inválidos no salen de la app. */
export function isLookupCode(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  if (!isValidGS1(code)) return false;
  const ean13 = code.length === 14 ? code.slice(1) : code.length === 12 ? `0${code}` : code;
  return !(ean13.length === 13 && /^2[0-9]/.test(ean13));
}

// ---------------------------------------------------------------------------------------------------------------
// Open Food Facts

const OFF_FIELDS = 'code,product_name,product_name_es,generic_name,generic_name_es,brands,quantity,categories_tags,image_front_small_url,image_front_url';

export function offUrl(code: string, base = 'https://world.openfoodfacts.org'): string {
  return `${base}/api/v2/product/${encodeURIComponent(code)}?fields=${OFF_FIELDS}`;
}

/** Texto de una sola línea, sin marcas HTML ni caracteres de control, con tope de largo. */
function clean(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max).trim() : t;
}

/** Solo fotos servidas por Open Food Facts por https. */
export function isOffImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)openfoodfacts\.(org|net)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Nombre sin la marca ni el contenido repetidos («Inca Kola Gaseosa 500ml» + marca «Inca Kola» → «Gaseosa»). */
export function nameWithoutExtras(name: string, brand?: string, content?: string): string {
  let n = name.replace(/(\d)(ml|l|lt|g|gr|kg|und)\b/gi, '$1 $2');
  const drop = (x?: string) => {
    if (!x) return;
    const r = n.replace(new RegExp(`(^|\\s)${escapeRe(x)}(?=\\s|$)`, 'i'), ' ').replace(/\s+/g, ' ').trim();
    if (r) n = r;
  };
  drop(brand);
  drop(content);
  return n.replace(/^[-–,\s]+|[-–,\s]+$/g, '');
}

/**
 * Lee la respuesta de la API de producto de Open Food Facts. `null` si no hay producto o no trae ni nombre ni marca.
 * Desconfía de todo: es texto de terceros (se limpia y se acorta); la foto solo se acepta si es https de OFF.
 */
export function parseOffProduct(json: unknown, code: string, categories: readonly string[] = []): LookupInfo | null {
  if (!json || typeof json !== 'object') return null;
  const root = json as Record<string, unknown>;
  if (root.status !== 1 && root.status !== '1') return null;
  const p = root.product;
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const brand = clean(typeof o.brands === 'string' ? o.brands.split(',')[0] : '', 40);
  const rawName = clean(o.product_name_es, 120) || clean(o.product_name, 120) || clean(o.generic_name_es, 120) || clean(o.generic_name, 120);
  if (!rawName && !brand) return null;
  const quantity = clean(o.quantity, 30);
  const content = quantity ? contentFromText(quantity).label : '';
  const name = clean(nameWithoutExtras(rawName, brand || undefined, content || undefined), 80) || brand;
  const tags = Array.isArray(o.categories_tags) ? o.categories_tags.filter((t): t is string => typeof t === 'string') : [];
  // Etiquetas en español («es:gaseosas»); las demás se descartan (guessCategory trabaja con palabras en español).
  const hint = tags.filter((t) => t.startsWith('es:')).map((t) => t.slice(3).replace(/-/g, ' ')).join(' ');
  const guess = guessCategory(`${name} ${hint}`, brand || undefined, categories);
  const imageUrl = [o.image_front_small_url, o.image_front_url].find(isOffImageUrl);
  return {
    code,
    name,
    ...(brand ? { brand } : {}),
    ...(content ? { content } : {}),
    ...(guess ? { category: guess.value.name } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    source: OFF_NAME,
    sourceUrl: `https://world.openfoodfacts.org/product/${encodeURIComponent(code)}`,
  };
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface OffOptions {
  fetchFn?: FetchLike;
  /** Milisegundos antes de rendirse (por defecto 4 s). */
  timeoutMs?: number;
  /** ¿Hay red? (por defecto `navigator.onLine`); sin red ni se intenta. */
  online?: () => boolean;
  categories?: () => readonly string[];
  baseUrl?: string;
}

export const LOOKUP_TIMEOUT_MS = 4000;

export function createOffLookup(opts: OffOptions = {}): ProductLookup {
  return {
    label: OFF_NAME,
    async lookup(code: string): Promise<LookupOutcome> {
      if (!isLookupCode(code)) return { status: 'skipped', reason: 'Este código no es de un producto con código de barras: no se consulta' };
      const online = opts.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
      if (!online()) return { status: 'unavailable', reason: 'Sin conexión: completa la ficha a mano' };
      const fetchFn = opts.fetchFn ?? (typeof fetch === 'function' ? (fetch as unknown as FetchLike) : undefined);
      if (!fetchFn) return { status: 'unavailable', reason: 'Este navegador no puede consultar la base' };
      const ctrl = typeof AbortController === 'function' ? new AbortController() : undefined;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? LOOKUP_TIMEOUT_MS) : undefined;
      try {
        const res = await fetchFn(offUrl(code, opts.baseUrl), { ...(ctrl ? { signal: ctrl.signal } : {}), headers: { Accept: 'application/json' } });
        if (res.status === 404) return { status: 'not_found' };
        if (!res.ok) return { status: 'unavailable', reason: `La base respondió con un error (${res.status})` };
        const info = parseOffProduct(await res.json(), code, opts.categories?.() ?? []);
        return info ? { status: 'found', info } : { status: 'not_found' };
      } catch {
        return { status: 'unavailable', reason: 'No se pudo consultar la base (sin conexión o muy lenta): completa la ficha a mano' };
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** Texto para mostrar de dónde viene la ficha propuesta. */
export function lookupCredit(info: Pick<LookupInfo, 'source' | 'credit'>): string {
  return info.credit === '' ? `Fuente: ${info.source}` : `Fuente: ${info.source} (licencia ODbL)`;
}

/**
 * Nota del producto con la cita de la fuente, sin pisar una nota que ya tenga. Sin `info`, la de Open Food Facts; con
 * una ficha del catálogo base, la de su fuente (o ninguna si no hace falta citarla).
 */
export function noteWithSource(current: string, photo: boolean, info?: Pick<LookupInfo, 'credit' | 'photoCredit'>): string {
  const credit = info?.credit ?? OFF_SOURCE_NOTE;
  const photoCredit = info?.photoCredit ?? OFF_PHOTO_NOTE;
  const parts = [credit, ...(photo ? [photoCredit] : [])].filter(Boolean);
  const base = current.trim();
  const missing = parts.filter((p) => !foldText(base).includes(foldText(p)));
  const out = [base, ...missing].filter(Boolean).join(' · ');
  return out.slice(0, 200);
}
