/**
 * Leer el texto de una factura o boleta (bloque 126), puro para poder probarlo sin pantalla.
 *
 * `parseInvoiceText(texto)` saca del texto de un comprobante peruano (copiado de un PDF, de un correo o, más adelante,
 * leído de la foto) el RUC y la razón social del emisor, el tipo y la serie-número (F001-123, B001-…), la fecha de
 * emisión, la condición (contado/crédito y vencimiento), la op. gravada, el IGV, el total y las líneas probables
 * (cantidad, descripción, costo unitario e importe). Cada campo trae su confianza:
 * - `alta`: tiene su etiqueta y cuadra con el resto (base + IGV = total, cantidad × costo = importe, RUC válido…).
 * - `media`: se encontró pero sin etiqueta o sin poder comprobarlo.
 * - `baja`: es una suposición (calculado de otros montos, no cuadra, el RUC no pasa el dígito verificador…).
 *
 * Nada se guarda solo: `fillFormFromInvoice` llena la plantilla del borrador (domain/purchaseDraft.ts) y la persona la
 * revisa antes de guardar; las líneas que no se pudieron unir a un producto del catálogo se devuelven aparte.
 *
 * El lector de fotos (bloque 139, OCR o IA con visión) se conecta con `InvoicePhotoReader`: solo tiene que devolver el
 * texto de la foto; `readInvoicePhoto` lo pasa por este mismo lector de texto.
 */
import { isValidRUC } from './customer';
import { isValidDay } from './expiry';
import { IGV_RATE } from './money';
import { SUPPLIER_LEGAL_NAME_MAX, normalizeDocNumber, type PurchaseCondition, type PurchaseDocType } from './purchaseDocs';
import { centsText, setDocType, type PurchaseForm, type PurchaseFormLine } from './purchaseDraft';
import { roundQty } from './scale';
import { foldText } from './search';
import { supplierByName, type Supplier } from './suppliers';
import type { Cents, Product } from './types';

export type Confidence = 'alta' | 'media' | 'baja';

export interface Parsed<T> {
  value: T;
  confidence: Confidence;
}

export interface ParsedInvoiceLine {
  /** La línea del texto tal como venía. */
  text: string;
  /** Código del producto si la línea empieza con uno (código de barras o del proveedor). */
  code?: string;
  description: string;
  quantity: number;
  /** Costo unitario en céntimos con fracción (S/ 2.5423 → 254.23), como `parseUnitCost`. */
  unitCostCents?: number;
  amountCents?: Cents;
  confidence: Confidence;
}

export interface ParsedInvoice {
  type?: Parsed<PurchaseDocType>;
  supplierRuc?: Parsed<string>;
  supplierName?: Parsed<string>;
  number?: Parsed<string>;
  issuedOn?: Parsed<string>;
  condition?: Parsed<PurchaseCondition>;
  dueOn?: Parsed<string>;
  baseCents?: Parsed<Cents>;
  igvCents?: Parsed<Cents>;
  totalCents?: Parsed<Cents>;
  /** Si los importes de las líneas suman el total (con IGV) o la base (sin IGV). */
  linesIncludeIgv?: Parsed<boolean>;
  lines: ParsedInvoiceLine[];
  /** Avisos para la persona (nota de crédito, montos que no cuadran…). */
  warnings: string[];
}

export interface ParseInvoiceOptions {
  /** RUC del propio negocio: en una factura de compra aparece como cliente y no es el del proveedor. */
  ownRuc?: string;
}

/** Interfaz para el lector de fotos del bloque 139 (OCR en el celular o IA con visión): solo devuelve el texto. */
export interface InvoicePhotoReader {
  id: string;
  label: string;
  /** Lee la foto (data URL JPG/PNG) y devuelve su texto, línea por línea. */
  readText(photoDataUrl: string): Promise<string>;
}

export async function readInvoicePhoto(reader: InvoicePhotoReader, photoDataUrl: string, opts: ParseInvoiceOptions = {}): Promise<ParsedInvoice> {
  return parseInvoiceText(await reader.readText(photoDataUrl), opts);
}

export const CONFIDENCE_LABELS: Record<Confidence, string> = { alta: 'Confianza alta', media: 'Confianza media', baja: 'Revisar' };

// ---------------------------------------------------------------------------------------------------------------
// Números

/**
 * Un monto escrito como en los comprobantes: «118.00», «S/ 1,180.00», «1.180,00», «2,50», «2.5423». Devuelve soles
 * (con decimales) o null. No acepta negativos ni porcentajes.
 */
export function parseAmountToken(token: string): number | null {
  const t = token.trim().replace(/^S\/\.?/i, '').replace(/[:;]$/, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^\d+[.,]\d+$/.test(t)) return Number(t.replace(',', '.'));
  if (/^\d+$/.test(t)) return Number(t);
  return null;
}

const hasDecimals = (token: string) => /[.,]\d{2,4}$/.test(token.trim().replace(/[:;]$/, ''));
const toCents = (soles: number): Cents => Math.round(soles * 100);

/** El último monto con decimales de una línea («IGV (18%) S/ 18.00» → 18). Se ignoran los porcentajes. */
function lastMoney(line: string): number | null {
  const clean = line.replace(/\(?\d{1,2}(?:[.,]\d+)?\s*%\)?/g, ' ');
  const tokens = clean.split(/\s+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (!hasDecimals(tokens[i])) continue;
    const n = parseAmountToken(tokens[i]);
    if (n != null) return n;
  }
  return null;
}

/** Una línea que solo trae un monto («S/ 84.75»): es el valor de la etiqueta de la línea anterior. */
function onlyMoney(line: string): number | null {
  const t = line.trim().replace(/^S\/\.?\s*/i, '');
  return /^[\d.,]+$/.test(t) && hasDecimals(t) ? parseAmountToken(t) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Partes del texto

interface Line {
  raw: string;
  /** Sin tildes y en minúsculas, para buscar etiquetas. */
  f: string;
}

const CUSTOMER_LABEL = /se(ñ|n)or|cliente|adquir|comprador|usuario/;
const COMPANY_SUFFIX = /\b(s\.?\s?a\.?\s?c\.?|e\.?\s?i\.?\s?r\.?\s?l\.?|s\.?\s?r\.?\s?l\.?|s\.?\s?a\.?\s?a\.?|s\.?\s?a\.?)(\s|$)/;

const BASE_LABELS: [RegExp, number][] = [
  [/op(\.|eracion(es)?)?\s*gravad|total\s*gravad|gravad[ao]s?\b/, 1],
  [/valor\s*(de\s*)?venta|sub\s*-?\s*total/, 2],
];
const IGV_LABEL = /\bi\.?\s?g\.?\s?v\b/;
const TOTAL_LABELS: [RegExp, number][] = [
  [/importe\s*total|total\s*a\s*pagar|monto\s*total|total\s*(de\s*)?venta|precio\s*total/, 1],
  [/^\s*total\b/, 2],
];
const NOT_TOTAL = /sub\s*-?\s*total|gravad|desc|i\.?\s?g\.?\s?v|exoner|inafect|gratuit|anticip|items?\b|cantidad|percep|retenc|redondeo|isc\b|icbper|bolsa/;

function findLabeledAmount(lines: Line[], test: (l: Line) => number | null): { cents: Cents; index: number } | null {
  let best: { cents: Cents; index: number; prio: number } | null = null;
  for (const [i, l] of lines.entries()) {
    const prio = test(l);
    if (prio == null || (best && best.prio <= prio)) continue;
    let n = lastMoney(l.raw);
    if (n == null && lines[i + 1]) n = onlyMoney(lines[i + 1].raw);
    if (n == null) continue;
    best = { cents: toCents(n), index: i, prio };
  }
  return best ? { cents: best.cents, index: best.index } : null;
}

const baseTest = (l: Line) => {
  if (/exoner|inafect|gratuit|desc/.test(l.f)) return null;
  for (const [re, p] of BASE_LABELS) if (re.test(l.f)) return p;
  return null;
};
const igvTest = (l: Line) => (IGV_LABEL.test(l.f) && !/incluye|inc\.|sin\s*i/.test(l.f) && !/gravad|total\s*(a\s*pagar|venta)|importe\s*total/.test(l.f) ? 1 : null);
const totalTest = (l: Line) => {
  if (NOT_TOTAL.test(l.f) || /^son\b/.test(l.f.trim())) return null;
  for (const [re, p] of TOTAL_LABELS) if (re.test(l.f)) return p;
  return null;
};

const isTotalsLine = (l: Line) => baseTest(l) != null || igvTest(l) != null || totalTest(l) != null || /^\s*son\s*:/.test(l.f) || /op(\.|eracion(es)?)?\s*(exonerad|inafect|gratuit)/.test(l.f);

// ---------------------------------------------------------------------------------------------------------------
// RUC, razón social, tipo, número y fechas

function findRuc(lines: Line[], customerFrom: number, ownRuc: string): Parsed<string> | undefined {
  const found: { ruc: string; valid: boolean; labeled: boolean; customer: boolean }[] = [];
  lines.forEach((l, i) => {
    for (const m of l.raw.matchAll(/(?<!\d)((?:10|15|17|20)\d{9})(?!\d)/g)) {
      const ruc = m[1];
      if (ruc === ownRuc) continue;
      const near = `${lines[i - 1]?.f ?? ''} ${l.f}`;
      found.push({ ruc, valid: isValidRUC(ruc), labeled: /r\.?\s?u\.?\s?c/.test(l.f), customer: i >= customerFrom || CUSTOMER_LABEL.test(l.f) || (i > 0 && CUSTOMER_LABEL.test(near) && !/r\.?\s?u\.?\s?c/.test(lines[i - 1].f)) });
    }
  });
  const issuer = found.find((r) => !r.customer && r.valid) ?? found.find((r) => !r.customer);
  if (issuer) return { value: issuer.ruc, confidence: issuer.valid && issuer.labeled ? 'alta' : issuer.valid ? 'media' : 'baja' };
  // Solo hay RUC en la parte del cliente: si es uno solo y no es el nuestro, puede ser el emisor mal ubicado.
  if (found.length === 1) return { value: found[0].ruc, confidence: 'baja' };
  return undefined;
}

const TITLE_WORDS = /factura|boleta|nota\s*de\s*(venta|credito|debito)|guia|remision|electronica|r\.?\s?u\.?\s?c|^\s*(n[°ºo]\.?|nro)\b|direcci|dom(icilio)?\s*fiscal|av\.|jr\.|calle|telf|tel[eé]?f|cel|www|@|http|ruc|fecha|pagina/;

function cleanName(s: string): string {
  return s.replace(/^\s*(raz[oó]n\s*social|emisor|nombre)\s*:?\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, SUPPLIER_LEGAL_NAME_MAX);
}

function findSupplierName(lines: Line[], customerFrom: number): Parsed<string> | undefined {
  const header = lines.slice(0, customerFrom);
  const labeled = header.find((l) => /^\s*(raz[oó]n\s*social|emisor)\s*:/.test(l.f) && cleanName(l.raw).length >= 3);
  if (labeled) return { value: cleanName(labeled.raw), confidence: 'alta' };
  const withSuffix = header.find((l) => COMPANY_SUFFIX.test(l.f) && !TITLE_WORDS.test(l.f) && /[a-zñ]{3}/.test(l.f));
  if (withSuffix) return { value: cleanName(withSuffix.raw), confidence: 'alta' };
  const letters = header.find((l) => !TITLE_WORDS.test(l.f) && /[a-zñ]{3}/.test(l.f) && !/\d{5,}/.test(l.f) && (l.f.match(/[a-zñ]/g)?.length ?? 0) >= 4);
  if (letters) return { value: cleanName(letters.raw), confidence: 'baja' };
  return undefined;
}

const TITLES: [RegExp, PurchaseDocType | 'nota_credito'][] = [
  [/nota\s*de\s*(credito|debito)/, 'nota_credito'],
  [/nota\s*de\s*venta/, 'nota_venta'],
  [/guia\s*(de\s*)?remision/, 'guia'],
  [/boleta/, 'boleta'],
  [/factura/, 'factura'],
];

function typeOfSeries(series: string): PurchaseDocType | undefined {
  if (/^EB/.test(series) || /^B/.test(series)) return 'boleta';
  if (/^EG/.test(series) || /^T/.test(series)) return 'guia';
  if (/^[FE]/.test(series)) return 'factura';
  return undefined;
}

/** El título del comprobante: la primera línea (del encabezado) que dice qué es. Una referencia «Guía: T001-5» no cuenta. */
function findTitle(lines: Line[], customerFrom: number): PurchaseDocType | 'nota_credito' | undefined {
  for (const l of lines.slice(0, Math.max(customerFrom, 1))) {
    if (/remitente\s*:|guia\s*(de\s*remision)?\s*(n[°ºo]\.?|nro)?\s*:/.test(l.f)) continue;
    for (const [re, t] of TITLES) if (re.test(l.f)) return t;
  }
  return undefined;
}

const NUMBER_RE = /(?<![A-Z0-9])([FBTE][A-Z0-9]{3})\s*(?:[-–—]|N[°ºO]\.?)\s*(\d{1,8})(?!\d)|(?<![A-Z0-9])([FBTE][A-Z0-9]{3})\s+(\d{4,8})(?!\d)/g;

function findNumber(lines: Line[], type: PurchaseDocType | undefined): { number: string; seriesType?: PurchaseDocType; viaDash: boolean } | undefined {
  const all: { number: string; seriesType?: PurchaseDocType; viaDash: boolean }[] = [];
  for (const l of lines) {
    const up = l.raw.toUpperCase();
    for (const m of up.matchAll(NUMBER_RE)) {
      const series = m[1] ?? m[3];
      if (!/\d/.test(series)) continue;
      const number = normalizeDocNumber(`${series}-${m[2] ?? m[4]}`);
      if (number) all.push({ number, seriesType: typeOfSeries(series), viaDash: m[1] != null });
    }
  }
  return (type ? all.find((n) => n.seriesType === type) : undefined) ?? all[0];
}

/** Número libre de una nota de venta: lo que sigue a «N°» en su línea o en la siguiente. */
function findFreeNumber(lines: Line[]): string | undefined {
  for (const l of lines) {
    const m = l.raw.match(/(?:N[°ºo]\.?|Nro\.?|N[uú]mero)\s*:?\s*([A-Za-z0-9-]{1,20})/);
    if (m && /\d/.test(m[1])) return m[1].replace(/^0+(?=\d)/, '');
  }
  return undefined;
}

const DATE_RE = /(?<!\d)(?:(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})|(\d{4})-(\d{2})-(\d{2}))(?!\d)/;

function dateIn(s: string): string | null {
  const m = s.match(DATE_RE);
  if (!m) return null;
  let day: string;
  if (m[4]) day = `${m[4]}-${m[5]}-${m[6]}`;
  else {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    day = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return isValidDay(day) ? day : null;
}

function findDate(lines: Line[], label: RegExp): string | null {
  for (const [i, l] of lines.entries()) {
    if (!label.test(l.f)) continue;
    // Las fechas son dígitos: se buscan en el texto plegado, desde la etiqueta («Emisión: … Vencimiento: …»).
    const d = dateIn(l.f.slice(l.f.search(label))) ?? (lines[i + 1] ? dateIn(lines[i + 1].raw) : null);
    if (d) return d;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Líneas del detalle

const UNIT_WORDS = /^(und|unid|unidad(es)?|un|niu|nia|zz|kg|kgm|kgs|kilos?|gr|grm|g|lt|lts|l|ltr|gln|cja|caja|cj|bol|bolsa|pqt|paq|paquete|doc|docena|dz|bx|sac|saco|far|fardo|tira|pack|bot|bote|lata|und\.|uni|mt|m|par|ciento|millar)\.?$/i;
const HEADER_LINE = (l: Line) => /\bcant/.test(l.f) && /descrip|producto|detalle|articulo|concepto/.test(l.f);

function parseItemLine(raw: string): ParsedInvoiceLine | null {
  const tokens = raw.trim().split(/\s+/).filter((t) => !/^S\/\.?$/i.test(t));
  if (tokens.length < 2) return null;
  let code: string | undefined;
  let leadQty: number | undefined;
  let i = 0;
  if (/^\d{6,14}$/.test(tokens[i])) code = tokens[i++];
  if (i < tokens.length && /^\d{1,5}([.,]\d{1,3})?$/.test(tokens[i])) leadQty = parseAmountToken(tokens[i++]) ?? undefined;
  if (code == null && i < tokens.length && /^\d{6,14}$/.test(tokens[i])) code = tokens[i++];
  if (i < tokens.length && UNIT_WORDS.test(tokens[i]) && leadQty != null) i++;

  const tail: string[] = [];
  let j = tokens.length - 1;
  const maxTail = leadQty != null ? 2 : 3;
  while (j >= i && tail.length < maxTail && parseAmountToken(tokens[j]) != null) tail.unshift(tokens[j--]);
  if (!tail.length || !hasDecimals(tail[tail.length - 1])) return null;
  // Una unidad suelta entre la descripción y los números («ARROZ 5KG UND 2 18.64 37.28»).
  const descTokens = tokens.slice(i, j + 1);
  while (descTokens.length > 1 && UNIT_WORDS.test(descTokens[descTokens.length - 1]) && leadQty == null && tail.length === 3) descTokens.pop();
  const description = descTokens.join(' ').replace(/\s+/g, ' ').trim();
  if ((foldText(description).match(/[a-zñ]/g)?.length ?? 0) < 2) return null;

  const nums = tail.map((t) => parseAmountToken(t) as number);
  const amount = nums[nums.length - 1];
  let quantity: number | undefined = leadQty;
  let unit: number | undefined;
  if (nums.length === 3) {
    [quantity, unit] = [nums[0], nums[1]];
    // La cantidad suele ser la que no tiene decimales: si vinieron al revés, se cambian.
    if (hasDecimals(tail[0]) && !Number.isInteger(nums[0]) && Number.isInteger(nums[1])) [quantity, unit] = [nums[1], nums[0]];
  } else if (nums.length === 2) {
    if (quantity != null) unit = nums[0];
    else if (!hasDecimals(tail[0]) && nums[0] <= 999) quantity = nums[0];
    else unit = nums[0];
  }
  let confidence: Confidence;
  if (quantity != null && unit != null) {
    confidence = Math.abs(Math.round(quantity * unit * 100) - toCents(amount)) <= 1 ? 'alta' : 'baja';
  } else if (quantity == null && unit != null) {
    const q = amount / unit;
    quantity = Math.abs(q - Math.round(q)) < 0.001 && Math.round(q) > 0 ? Math.round(q) : 1;
    confidence = Math.abs(Math.round(quantity * unit * 100) - toCents(amount)) <= 1 ? 'media' : 'baja';
  } else {
    quantity = quantity ?? 1;
    confidence = 'media';
  }
  if (!(quantity > 0)) return null;
  return {
    text: raw.trim(),
    ...(code ? { code } : {}),
    description,
    quantity: roundQty(quantity),
    ...(unit != null ? { unitCostCents: Math.round(unit * 10000) / 100 } : {}),
    amountCents: toCents(amount),
    confidence,
  };
}

function findItems(lines: Line[], totalsFrom: number): ParsedInvoiceLine[] {
  const header = lines.findIndex(HEADER_LINE);
  const from = header >= 0 ? header + 1 : 0;
  const items: ParsedInvoiceLine[] = [];
  for (let i = from; i < lines.length; i++) {
    const l = lines[i];
    if (i >= totalsFrom || isTotalsLine(l)) {
      if (header >= 0 || items.length) break;
      continue;
    }
    if (header < 0 && (/r\.?\s?u\.?\s?c|fecha|telf|tel[eé]?f|direcci|dni|n[°º]/.test(l.f) || DATE_RE.test(l.raw))) continue;
    const item = parseItemLine(l.raw);
    if (item) items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------
// El lector

/**
 * Lee el texto de una factura, boleta, nota de venta o guía y devuelve cada dato con su confianza. Lo que no
 * encuentra queda sin poner. Nunca lanza error: un texto vacío o sin sentido devuelve todo vacío y un aviso.
 */
export function parseInvoiceText(text: string, opts: ParseInvoiceOptions = {}): ParsedInvoice {
  const lines: Line[] = text
    .replace(/\r/g, '')
    .split('\n')
    .map((raw) => raw.replace(/\t/g, '  ').trim())
    .filter(Boolean)
    .map((raw) => ({ raw, f: foldText(raw) }));
  const out: ParsedInvoice = { lines: [], warnings: [] };
  if (!lines.length) {
    out.warnings.push('No hay texto para leer.');
    return out;
  }

  const customerIdx = lines.findIndex((l) => CUSTOMER_LABEL.test(l.f));
  const customerFrom = customerIdx >= 0 ? customerIdx : lines.length;

  // Tipo y número
  const title = findTitle(lines, customerFrom);
  if (title === 'nota_credito') out.warnings.push('Parece una nota de crédito o débito: no es un comprobante de compra. Revisa el tipo.');
  const titleType = title === 'nota_credito' ? undefined : title;
  if (titleType === 'nota_venta') {
    out.type = { value: 'nota_venta', confidence: 'alta' };
    const n = findNumber(lines, undefined);
    const free = n?.number ?? findFreeNumber(lines);
    if (free) out.number = { value: free, confidence: 'media' };
  } else {
    const n = findNumber(lines, titleType);
    const type = titleType ?? n?.seriesType;
    if (type) out.type = { value: type, confidence: titleType && n?.seriesType === titleType ? 'alta' : titleType && n?.seriesType && n.seriesType !== titleType ? 'baja' : 'media' };
    if (n) out.number = { value: n.number, confidence: n.viaDash && n.seriesType === type ? 'alta' : 'media' };
  }

  // Proveedor
  const ruc = findRuc(lines, customerFrom, (opts.ownRuc ?? '').trim());
  if (ruc) out.supplierRuc = ruc;
  const name = findSupplierName(lines, customerFrom);
  if (name) out.supplierName = name;

  // Fechas y condición
  const issued = findDate(lines, /emisi[oó]n|f\.\s*emis/);
  if (issued) out.issuedOn = { value: issued, confidence: 'alta' };
  else {
    const any = lines.map((l) => (/venc/.test(l.f) ? null : dateIn(l.raw))).find(Boolean);
    if (any) out.issuedOn = { value: any, confidence: 'media' };
  }
  const due = findDate(lines, /venc/);
  const creditLine = lines.find((l) => /(forma|condici[oó]n|tipo)\s*(de\s*)?(pago|venta)|pago\s*:/.test(l.f));
  const creditText = creditLine?.f ?? '';
  if (/credito/.test(creditText)) out.condition = { value: 'credito', confidence: 'alta' };
  else if (/contado/.test(creditText)) out.condition = { value: 'contado', confidence: 'alta' };
  else if (lines.some((l) => /\bcredito\b/.test(l.f) && !/nota\s*de\s*credito|tarjeta/.test(l.f))) out.condition = { value: 'credito', confidence: 'media' };
  if (due && out.condition?.value === 'credito' && due !== out.issuedOn?.value) out.dueOn = { value: due, confidence: 'alta' };

  // Montos
  const base = findLabeledAmount(lines, baseTest);
  const igv = findLabeledAmount(lines, igvTest);
  const total = findLabeledAmount(lines, totalTest);
  const exact = (a: number, b: number) => Math.abs(a - b) <= 1;
  if (base && igv && total) {
    const ok = exact(base.cents + igv.cents, total.cents);
    const c: Confidence = ok ? 'alta' : 'media';
    out.baseCents = { value: base.cents, confidence: c };
    out.igvCents = { value: igv.cents, confidence: c };
    out.totalCents = { value: total.cents, confidence: c };
    if (!ok) out.warnings.push('La op. gravada más el IGV no da el total: revisa los montos (puede haber exonerados o descuentos).');
  } else {
    // Con dos de los tres se calcula el que falta (confianza baja: hay que mirarlo).
    const igvLooksRight = (b: Cents, t: Cents) => exact(Math.round(b * IGV_RATE), t);
    if (base) out.baseCents = { value: base.cents, confidence: igv && igvLooksRight(base.cents, igv.cents) ? 'alta' : 'media' };
    if (igv) out.igvCents = { value: igv.cents, confidence: base && igvLooksRight(base.cents, igv.cents) ? 'alta' : 'media' };
    if (total) out.totalCents = { value: total.cents, confidence: 'media' };
    if (base && igv && !total) out.totalCents = { value: base.cents + igv.cents, confidence: 'baja' };
    if (!base && igv && total) out.baseCents = { value: total.cents - igv.cents, confidence: 'baja' };
    if (base && !igv && total && total.cents >= base.cents) out.igvCents = { value: total.cents - base.cents, confidence: 'baja' };
  }

  // Líneas
  const totalsIdx = [base, igv, total].filter((x): x is { cents: Cents; index: number } => x != null).map((x) => x.index);
  const totalsFrom = totalsIdx.length ? Math.min(...totalsIdx) : lines.length;
  out.lines = findItems(lines, totalsFrom);
  if (out.lines.length && out.type?.value !== 'guia') {
    const sum = out.lines.reduce((s, l) => s + (l.amountCents ?? 0), 0);
    const tol = Math.max(1, out.lines.length);
    if (out.totalCents && Math.abs(sum - out.totalCents.value) <= tol) out.linesIncludeIgv = { value: true, confidence: 'alta' };
    else if (out.baseCents && Math.abs(sum - out.baseCents.value) <= tol) out.linesIncludeIgv = { value: false, confidence: 'alta' };
    else if (out.totalCents || out.baseCents) out.warnings.push('Las líneas leídas no suman la base ni el total: puede faltar alguna línea.');
  }

  if (!out.type && !out.number && !out.supplierRuc && !out.totalCents && !out.lines.length) {
    out.warnings.push('No se reconoció un comprobante en el texto.');
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Unir las líneas al catálogo y llenar la plantilla

const words = (s: string) =>
  foldText(s)
    .replace(/(\d)\s+(ml|lt|l|gr|g|kg|und|un|oz)\b/g, '$1$2')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 2 || /\d/.test(w));

/**
 * El producto del catálogo de una línea leída: primero por código (de barras o alterno), luego por nombre (todas o
 * casi todas las palabras del nombre del producto en la descripción). Si dos productos empatan, no elige ninguno.
 */
export function matchInvoiceLine(line: Pick<ParsedInvoiceLine, 'code' | 'description'>, products: Product[]): { product: Product; confidence: Confidence } | null {
  const active = products.filter((p) => p.active);
  if (line.code) {
    const byCode = active.find((p) => p.barcode === line.code || (p.altBarcodes ?? []).includes(line.code as string));
    if (byCode) return { product: byCode, confidence: 'alta' };
  }
  const desc = new Set(words(line.description));
  if (!desc.size) return null;
  let best: { product: Product; score: number; cover: number } | null = null;
  let tie = false;
  for (const p of active) {
    const pw = words(p.name);
    if (!pw.length) continue;
    const common = pw.filter((w) => desc.has(w)).length;
    const score = common / pw.length;
    const cover = common / desc.size;
    if (score < 0.75 || common < Math.min(2, pw.length)) continue;
    if (!best || score > best.score || (score === best.score && cover > best.cover)) {
      best = { product: p, score, cover };
      tie = false;
    } else if (score === best.score && cover === best.cover) tie = true;
  }
  if (!best || tie) return null;
  return { product: best.product, confidence: best.score === 1 ? 'media' : 'baja' };
}

/** Costo unitario en céntimos con fracción a texto, con 2 a 4 decimales (254.23 → «2.5423», 250 → «2.50»). */
export function unitCostText(cents: number): string {
  return (Math.round(cents * 100) / 10000).toFixed(4).replace(/(\.\d\d\d?)0+$/, '$1').replace(/(\.\d\d)0$/, '$1');
}

export interface FilledField {
  field: 'type' | 'supplierRuc' | 'supplierName' | 'number' | 'issuedOn' | 'condition' | 'dueOn' | 'base' | 'igv' | 'total' | 'linesIncludeIgv' | 'lines';
  label: string;
  value: string;
  confidence: Confidence;
}

export interface FillResult {
  form: PurchaseForm;
  filled: FilledField[];
  /** Líneas leídas que no se pudieron unir a un producto: hay que agregarlas a mano (o crear el producto). */
  unmatched: ParsedInvoiceLine[];
}

const TYPE_TEXT: Record<PurchaseDocType, string> = { factura: 'Factura', boleta: 'Boleta', nota_venta: 'Nota de venta', guia: 'Guía de remisión' };

/**
 * Llena la plantilla del borrador con lo leído. Cada campo encontrado reemplaza al del formulario (la persona revisa
 * antes de guardar: `filled` dice qué se llenó y con qué confianza). Las líneas unidas a un producto se agregan, o
 * cambian la línea de ese producto si ya estaba; si el mismo producto viene en varias líneas, se suman.
 */
export function fillFormFromInvoice(form: PurchaseForm, parsed: ParsedInvoice, products: Product[], suppliers: Supplier[] = []): FillResult {
  let f: PurchaseForm = { ...form, lines: form.lines.slice() };
  const filled: FilledField[] = [];
  const put = (field: FilledField['field'], label: string, value: string, confidence: Confidence) => filled.push({ field, label, value, confidence });

  if (parsed.type) {
    f = setDocType(f, parsed.type.value);
    put('type', 'Tipo', TYPE_TEXT[parsed.type.value], parsed.type.confidence);
  }
  if (parsed.number) {
    f.number = parsed.number.value;
    put('number', 'Serie-número', parsed.number.value, parsed.number.confidence);
  }
  if (parsed.supplierRuc) {
    f.supplierRuc = parsed.supplierRuc.value;
    put('supplierRuc', 'RUC', parsed.supplierRuc.value, parsed.supplierRuc.confidence);
  }
  if (parsed.supplierName) {
    f.supplierName = parsed.supplierName.value;
    const s = supplierByName(suppliers, parsed.supplierName.value);
    if (s) f.supplierId = s.id;
    else delete f.supplierId;
    put('supplierName', 'Razón social', parsed.supplierName.value, parsed.supplierName.confidence);
  }
  if (parsed.issuedOn) {
    f.issuedOn = parsed.issuedOn.value;
    put('issuedOn', 'Emisión', parsed.issuedOn.value, parsed.issuedOn.confidence);
  }
  if (parsed.condition) {
    f.condition = parsed.condition.value;
    put('condition', 'Condición', parsed.condition.value === 'credito' ? 'Crédito' : 'Contado', parsed.condition.confidence);
  }
  if (parsed.dueOn) {
    f.dueOn = parsed.dueOn.value;
    put('dueOn', 'Vence', parsed.dueOn.value, parsed.dueOn.confidence);
  }
  const money = (key: 'base' | 'igv' | 'total', label: string, p?: Parsed<Cents>) => {
    if (!p) return;
    f[key] = centsText(p.value, true);
    put(key, label, f[key], p.confidence);
  };
  money('base', 'Op. gravada', parsed.baseCents);
  money('igv', 'IGV', parsed.igvCents);
  money('total', 'Total', parsed.totalCents);
  if (parsed.linesIncludeIgv) {
    f.linesIncludeIgv = parsed.linesIncludeIgv.value;
    put('linesIncludeIgv', 'Costos de las líneas', parsed.linesIncludeIgv.value ? 'con IGV' : 'sin IGV', parsed.linesIncludeIgv.confidence);
  }

  // Líneas: agrupadas por producto.
  const unmatched: ParsedInvoiceLine[] = [];
  const groups = new Map<string, { product: Product; quantity: number; amount: number; hasAmount: boolean; unit?: number; confidence: Confidence }>();
  const worst = (a: Confidence, b: Confidence): Confidence => (a === 'baja' || b === 'baja' ? 'baja' : a === 'media' || b === 'media' ? 'media' : 'alta');
  for (const line of parsed.lines) {
    const m = matchInvoiceLine(line, products);
    if (!m) {
      unmatched.push(line);
      continue;
    }
    const conf = worst(m.confidence, line.confidence);
    const g = groups.get(m.product.id);
    if (g) {
      g.quantity = roundQty(g.quantity + line.quantity);
      g.amount += line.amountCents ?? 0;
      g.hasAmount = g.hasAmount && line.amountCents != null;
      g.unit = undefined;
      g.confidence = worst(g.confidence, conf);
    } else {
      groups.set(m.product.id, { product: m.product, quantity: line.quantity, amount: line.amountCents ?? 0, hasAmount: line.amountCents != null, unit: line.unitCostCents, confidence: conf });
    }
  }
  let linesConf: Confidence | null = null;
  for (const g of groups.values()) {
    const unit = g.unit ?? (g.hasAmount ? g.amount / g.quantity : undefined);
    const line: PurchaseFormLine = {
      productId: g.product.id,
      name: g.product.name,
      unit: g.product.unit,
      quantity: String(g.quantity),
      unitCost: unit != null ? unitCostText(unit) : '',
      amount: g.hasAmount ? centsText(g.amount, true) : '',
    };
    const i = f.lines.findIndex((l) => l.productId === g.product.id);
    if (i >= 0) f.lines[i] = line;
    else f.lines.push(line);
    linesConf = linesConf ? worst(linesConf, g.confidence) : g.confidence;
  }
  if (linesConf) {
    const n = groups.size;
    put('lines', 'Líneas', `${n} producto${n === 1 ? '' : 's'}${unmatched.length ? ` (${unmatched.length} sin producto)` : ''}`, linesConf);
  }
  return { form: f, filled, unmatched };
}
