import { MAX_BOLETA_LINES, type Boleta, type BoletaLine } from './boleta';
import type { DocType } from './types';

/**
 * El QR «llévate tu boleta» (bloque 249): la boleta entera viaja comprimida en el fragmento del enlace
 * (`https://…/#boleta=…`). El navegador nunca manda el fragmento al servidor: no hay que guardar nada en la nube, no
 * cuesta nada, funciona con el backend local, y el DNI del cliente no pasa por ningún servidor. Quien abre el enlace ve
 * la boleta y la descarga en JPG o la guarda en PDF.
 *
 * Lo que llega por un enlace no es de fiar: `boletaFromWire` revisa cada campo y rechaza todo lo raro.
 */

export const BOLETA_HASH = '#boleta=';
const WIRE_VERSION = 1;
const DOC_TYPES: readonly DocType[] = ['DNI', 'CE', 'RUC'];
const MAX_TEXT = 120;
const MAX_CENTS = 1_000_000_00;

type WireLine = [number, 0 | 1, string, number, number];
interface Wire {
  v: number;
  r: string;
  n: string;
  a: string;
  s: string;
  c: number;
  t: string;
  k?: [string, string, string?];
  l: WireLine[];
  d: number;
  g: number;
  i: number;
  T: number;
  p: 0 | 1;
}

export function boletaToWire(b: Boleta): string {
  const w: Wire = {
    v: WIRE_VERSION,
    r: b.ruc,
    n: b.businessName,
    a: b.address,
    s: b.serie,
    c: b.numero,
    t: b.issuedAt,
    ...(b.customer ? { k: [b.customer.docType, b.customer.docNumber, ...(b.customer.name ? [b.customer.name] : [])] as Wire['k'] } : {}),
    l: b.lines.map((l) => [l.qty, l.unit === 'KGM' ? 1 : 0, l.description, l.unitPriceCents, l.totalCents]),
    d: b.discountCents,
    g: b.opGravadaCents,
    i: b.igvCents,
    T: b.totalCents,
    p: b.test ? 1 : 0,
  };
  return JSON.stringify(w);
}

const str = (v: unknown, max = MAX_TEXT): string | null => (typeof v === 'string' && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v : null);
const cents = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_CENTS ? v : null);

/** Lee el JSON del enlace; null si algo no es como lo escribe `boletaToWire` o los montos no cuadran. */
export function boletaFromWire(json: string): Boleta | null {
  let w: unknown;
  try {
    w = JSON.parse(json);
  } catch {
    return null;
  }
  if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
  const o = w as Record<string, unknown>;
  if (o.v !== WIRE_VERSION) return null;
  const ruc = str(o.r, 11);
  const name = str(o.n);
  const address = str(o.a, 200);
  const serie = str(o.s, 4);
  const issuedAt = str(o.t, 40);
  if (!ruc || !/^\d{11}$/.test(ruc) || name == null || address == null || !serie || !/^B[A-Z0-9]{3}$/.test(serie)) return null;
  if (!issuedAt || Number.isNaN(Date.parse(issuedAt))) return null;
  if (typeof o.c !== 'number' || !Number.isInteger(o.c) || o.c < 1 || o.c > 99_999_999) return null;
  if (o.p !== 0 && o.p !== 1) return null;
  let customer: Boleta['customer'] = null;
  if (o.k !== undefined) {
    if (!Array.isArray(o.k) || o.k.length < 2 || o.k.length > 3) return null;
    const [dt, dn, cn] = o.k;
    const docNumber = str(dn, 15);
    if (!DOC_TYPES.includes(dt as DocType) || !docNumber || !/^[A-Za-z0-9]+$/.test(docNumber)) return null;
    const custName = cn === undefined ? undefined : str(cn);
    if (custName === null) return null;
    customer = { docType: dt as DocType, docNumber, ...(custName ? { name: custName } : {}) };
  }
  if (!Array.isArray(o.l) || o.l.length < 1 || o.l.length > MAX_BOLETA_LINES) return null;
  const lines: BoletaLine[] = [];
  for (const raw of o.l) {
    if (!Array.isArray(raw) || raw.length !== 5) return null;
    const [qty, unit, desc, unitPrice, total] = raw;
    const description = str(desc);
    const up = cents(unitPrice);
    const lt = cents(total);
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0 || qty > 1_000_000 || (unit !== 0 && unit !== 1) || !description || up == null || lt == null) return null;
    lines.push({ qty, unit: unit === 1 ? 'KGM' : 'NIU', description, unitPriceCents: up, totalCents: lt });
  }
  const [d, g, i, T] = [cents(o.d), cents(o.g), cents(o.i), cents(o.T)];
  if (d == null || g == null || i == null || T == null) return null;
  // Las cuentas tienen que cerrar: lo que no cuadra es un enlace roto o tocado a mano.
  const sum = lines.reduce((a, l) => a + l.totalCents, 0);
  if (Math.abs(sum - d - T) > 1 || Math.abs(g + i - T) > 1) return null;
  return { ruc, businessName: name, address, serie, numero: o.c, issuedAt, customer, lines, discountCents: d, opGravadaCents: g, igvCents: i, totalCents: T, test: o.p === 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// Compresión (deflate del navegador, sin paquetes) y base64 para URL

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Tope del fragmento: un QR más grande ya cuesta leerlo desde otra pantalla. */
export const MAX_LINK_PAYLOAD = 2000;

export async function boletaLink(b: Boleta, origin: string): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(boletaToWire(b)), new CompressionStream('deflate-raw'));
  return `${origin.replace(/\/+$/, '')}/${BOLETA_HASH}${toBase64Url(packed)}`;
}

/** La boleta de un `location.hash`; null si no es un enlace de boleta o está dañado. */
export async function boletaFromHash(hash: string): Promise<Boleta | null> {
  if (!hash.startsWith(BOLETA_HASH)) return null;
  const payload = hash.slice(BOLETA_HASH.length);
  if (!payload || payload.length > MAX_LINK_PAYLOAD * 2) return null;
  const bytes = fromBase64Url(payload);
  if (!bytes) return null;
  try {
    // Tope al descomprimir: un enlace hecho para inflarse sin fin se corta.
    const raw = await pipe(bytes, new DecompressionStream('deflate-raw'));
    if (raw.length > 200_000) return null;
    return boletaFromWire(new TextDecoder().decode(raw));
  } catch {
    return null;
  }
}

/** El enlace abre solo en esta PC o esta red (localhost, 192.168…): el celular del cliente no lo verá. */
export function isPrivateOrigin(origin: string): boolean {
  try {
    const h = new URL(origin).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
  } catch {
    return true;
  }
}
