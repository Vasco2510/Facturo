import { type Confidence, type ParsedInvoice } from './invoiceText';
import { matchSupplierLine, presentationClash, type MatchLevel, type SupplierCodes } from './productMatch';
import { BOM, csvRow } from './csv';
import { IGV_RATE, formatPEN } from './money';
import type { CostOffer } from './purchaseDocs';
import { productLabel } from './productProfile';
import type { Cents, Product } from './types';

/**
 * Costos unitarios desde la factura (bloque 241). La foto la lee la IA con visión (`ai-proxy`, tarea «factura») o la
 * persona pega el texto; las dos llegan aquí como `InvoiceRead`. De cada línea sale el costo de UNA unidad de venta:
 *
 *   costo unitario (con IGV) = monto neto de la línea (con IGV) ÷ ((cantidad + bonificación) × unidades por paquete)
 *
 * Las unidades por paquete salen de la descripción («X12», «PQ 6», «DISPLAY 24», «12X500ML», «DOCENA»), de lo que dijo
 * la IA o de la ficha del producto (`caseUnits`); las bonificaciones (unidades gratis) bajan el costo. Solo calcula:
 * nunca mueve stock. Todo en céntimos; el costo exacto se guarda con fracción para mostrarlo con 4 decimales.
 */

export interface InvoiceReadLine {
  code?: string;
  description: string;
  /** Cantidad facturada, en la unidad de la factura (paquetes, cajas, unidades o kg). */
  quantity: number;
  /** Unidad de la factura tal como viene: «PQ», «CJ», «UND», «NIU», «KG»… */
  unitLabel?: string;
  /** Unidades por paquete si la IA las dijo. */
  packUnits?: number;
  /** Valor unitario de la factura, en céntimos con fracción. */
  unitValueCents?: number;
  /** Importe de la línea (ya con el descuento), en céntimos. */
  amountCents?: Cents;
  discountCents?: Cents;
  /** Paquetes gratis (bonificación), en la misma unidad que la cantidad. */
  freeQty?: number;
  /** La cantidad tal como está escrita («1-», «-6», «0.15», «0.016»): se interpreta cuando ya se sabe el paquete. */
  quantityText?: string;
  /** Unidades sueltas además de `quantity` paquetes (notación «cajas-unidades» de la factura: «2-3» = 2 cajas y 3). */
  looseUnits?: number;
}

export interface InvoiceRead {
  supplierName?: string;
  supplierRuc?: string;
  number?: string;
  issuedOn?: string;
  /** Si los valores unitarios e importes de las líneas ya incluyen IGV; null = no se sabe (se deduce). */
  pricesIncludeIgv: boolean | null;
  subtotalCents?: Cents;
  igvCents?: Cents;
  totalCents?: Cents;
  lines: InvoiceReadLine[];
  /** Quién leyó: «IA (groq qwen/qwen3.8-27b)», «Texto pegado»… */
  via: string;
}

export const MAX_INVOICE_LINES = 120;
export const MAX_PACK_UNITS = 1000;
/** Diferencia aceptada entre cantidad × valor unitario − descuento y el importe (redondeos de la factura). */
export const LINE_TOLERANCE = 0.02;
/** Cambio de costo que merece una revisión (casi siempre son las unidades por paquete). */
export const BIG_CHANGE_PCT = 30;

// ---------------------------------------------------------------------------------------------------------------
// Lectura: respuesta de la IA → InvoiceRead

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Número de la IA: acepta 12, «12», «1,234.50», «S/ 3.50»; null si no es un número finito ≥ 0. */
export function aiNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  let t = v.replace(/s\/\.?|soles|\s/gi, '');
  if (!t) return null;
  // «1.234,50» (coma decimal) → «1234.50»; «1,234.50» → «1234.50»; «3,50» → «3.50».
  if (/,\d{1,2}$/.test(t) && !/\.\d{1,4}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const aiText = (v: unknown, max = 160): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  return t && t.toLowerCase() !== 'null' ? t.slice(0, max) : undefined;
};

const solesToCents = (n: number | null): number | undefined => (n == null ? undefined : Math.round(n * 10000) / 100);
const solesToWholeCents = (n: number | null): Cents | undefined => (n == null ? undefined : Math.round(n * 100));

function aiDate(v: unknown): string | undefined {
  const t = aiText(v, 20);
  if (!t) return undefined;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return t;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t);
  if (!m) return undefined;
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Orden de las columnas cuando la IA manda cada línea como lista (mismo orden que en `ai-proxy`). */
export const AI_LINE_KEYS = ['codigo', 'descripcion', 'cantidad', 'unidad', 'unidades_por_paquete', 'valor_unitario', 'importe', 'descuento', 'bonificacion'] as const;

/**
 * La cantidad de la factura: un número («2», «1.000», «0.25») o la notación «cajas-unidades» de las distribuidoras
 * («1-» = 1 caja, «-6» = 6 sueltas, «2-3» = 2 cajas y 3 sueltas). null si no se entiende o es cero.
 */
export function quantityFromText(v: unknown): { quantity: number; looseUnits?: number } | null {
  if (typeof v === 'string') {
    const m = /^\s*(\d{0,4})\s*-\s*(\d{0,4})\s*$/.exec(v);
    if (m && (m[1] || m[2])) {
      const quantity = Number(m[1] || 0);
      const looseUnits = Number(m[2] || 0);
      return quantity + looseUnits > 0 ? { quantity, looseUnits } : null;
    }
  }
  const n = aiNumber(v);
  return n != null && n > 0 ? { quantity: n } : null;
}

/**
 * La factura que devolvió la IA (claves en español del esquema de `ai-proxy`) → `InvoiceRead`; null si no trae líneas
 * usables. Las líneas sin descripción o sin cantidad se descartan; los montos van en soles y aquí pasan a céntimos.
 */
export function invoiceFromAi(v: unknown, via: string): InvoiceRead | null {
  if (!isObj(v) || !Array.isArray(v.lineas)) return null;
  const lines: InvoiceReadLine[] = [];
  for (const item of v.lineas.slice(0, MAX_INVOICE_LINES)) {
    // La IA puede mandar cada línea como lista compacta (cabe en el límite de salida de los modelos gratis).
    const raw = Array.isArray(item) ? Object.fromEntries(AI_LINE_KEYS.map((k, i) => [k, item[i]])) : item;
    if (!isObj(raw)) continue;
    const description = aiText(raw.descripcion);
    const qty = quantityFromText(raw.cantidad);
    if (!description || !qty) continue;
    const quantity = qty.quantity;
    const pack = aiNumber(raw.unidades_por_paquete);
    // La bonificación a veces llega como texto («1 PQ»): vale el número del inicio.
    const free = aiNumber(raw.bonificacion) ?? aiNumber(typeof raw.bonificacion === 'string' ? (/^\s*(\d+(?:[.,]\d+)?)/.exec(raw.bonificacion)?.[1] ?? '') : null);
    const line: InvoiceReadLine = { description, quantity };
    if (qty.looseUnits != null) line.looseUnits = qty.looseUnits;
    if (typeof raw.cantidad === 'string' && qty.looseUnits == null) line.quantityText = raw.cantidad.trim();
    const code = aiText(raw.codigo, 40);
    if (code) line.code = code.replace(/\s+/g, '');
    const unitLabel = aiText(raw.unidad, 20);
    if (unitLabel) line.unitLabel = unitLabel.toUpperCase();
    if (pack != null && Number.isInteger(pack) && pack >= 1 && pack <= MAX_PACK_UNITS) line.packUnits = pack;
    const uv = solesToCents(aiNumber(raw.valor_unitario));
    if (uv != null) line.unitValueCents = uv;
    const amount = solesToWholeCents(aiNumber(raw.importe));
    if (amount != null) line.amountCents = amount;
    const disc = solesToWholeCents(aiNumber(raw.descuento));
    if (disc) line.discountCents = disc;
    if (free != null && free > 0) line.freeQty = free;
    lines.push(line);
  }
  if (!lines.length) return null;
  const inc = v.precios_incluyen_igv;
  const read: InvoiceRead = { pricesIncludeIgv: typeof inc === 'boolean' ? inc : null, lines, via };
  const name = aiText(v.proveedor, 120);
  if (name) read.supplierName = name;
  const ruc = aiText(v.ruc, 20)?.replace(/\D/g, '');
  if (ruc && /^\d{11}$/.test(ruc)) read.supplierRuc = ruc;
  const number = aiText(v.numero, 30);
  if (number) read.number = number;
  const day = aiDate(v.fecha);
  if (day) read.issuedOn = day;
  const sub = solesToWholeCents(aiNumber(v.subtotal));
  if (sub) read.subtotalCents = sub;
  const igv = solesToWholeCents(aiNumber(v.igv));
  if (igv != null) read.igvCents = igv;
  const total = solesToWholeCents(aiNumber(v.total));
  if (total) read.totalCents = total;
  return read;
}

/** Tope del archivo de lectura (una factura de 120 líneas ocupa ~20 KB). */
export const MAX_READING_FILE = 200_000;

/**
 * El archivo `.json` que deja Claude al leer las fotos en la PC (bloque 253, `/leer-facturas`): el mismo esquema que
 * devuelve `ai-proxy`, solo o dentro de `{ factura }`. Lo que trae se revisa igual que una respuesta de la IA.
 */
export function invoiceFromReadingFile(text: string, via = 'Claude (lectura en la PC)'): InvoiceRead | null {
  if (text.length > MAX_READING_FILE) return null;
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  return invoiceFromAi(isObj(v) && isObj(v.factura) ? v.factura : v, via);
}

/** El texto pegado (lector de reglas `parseInvoiceText`) → `InvoiceRead`, para cuando no hay IA. */
export function invoiceFromParsed(p: ParsedInvoice): InvoiceRead {
  const read: InvoiceRead = {
    pricesIncludeIgv: p.linesIncludeIgv && p.linesIncludeIgv.confidence !== 'baja' ? p.linesIncludeIgv.value : null,
    lines: p.lines.map((l) => {
      const line: InvoiceReadLine = { description: l.description, quantity: l.quantity };
      if (l.code) line.code = l.code;
      if (l.unitCostCents != null) line.unitValueCents = l.unitCostCents;
      if (l.amountCents != null) line.amountCents = l.amountCents;
      return line;
    }),
    via: 'Texto pegado',
  };
  if (p.supplierName) read.supplierName = p.supplierName.value;
  if (p.supplierRuc) read.supplierRuc = p.supplierRuc.value;
  if (p.number) read.number = p.number.value;
  if (p.issuedOn) read.issuedOn = p.issuedOn.value;
  if (p.baseCents) read.subtotalCents = p.baseCents.value;
  if (p.igvCents) read.igvCents = p.igvCents.value;
  if (p.totalCents) read.totalCents = p.totalCents.value;
  return read;
}

// ---------------------------------------------------------------------------------------------------------------
// Unidades por paquete

const MEASURE = '(?:ML|CC|G|GR|GRS|KG|KGS|L|LT|LTS|LITROS?|OZ|M|MT|CM|MM|W)';
const PACK_WORDS = '(?:PQT?|PAQ(?:UETE)?|CAX|CJ|CAJA|DISPLAY|DISP|DSP|FARDO|FD|BLISTER|BLS|BL|TIRA|PACK|BOLSA|BOL|SACO|TIRA|PAQUETE|SIX)';

export type PackSource = 'texto' | 'ia' | 'ficha' | 'unidad';

/** Unidades por paquete escritas en la descripción o la unidad de la factura; null si no dice. */
export function packUnitsFromText(text: string): number | null {
  const t = ` ${text.toUpperCase().replace(/[“”"]/g, ' ')} `;
  const ok = (n: number) => (Number.isInteger(n) && n >= 2 && n <= MAX_PACK_UNITS ? n : null);
  let m: RegExpExecArray | null;
  // «12X500ML», «6 X 1 L»: el número de adelante es el paquete.
  if ((m = new RegExp(`(?:^|[^\\d.,])(\\d{1,3})\\s*[X*]\\s*\\d+(?:[.,]\\d+)?\\s*${MEASURE}\\b`).exec(t))) {
    const n = ok(Number(m[1]));
    if (n) return n;
  }
  // «500MLX12», «1LX6»: la medida pegada a la X.
  if ((m = new RegExp(`\\d${MEASURE}\\s*[X*]\\s*(\\d{1,4})\\b(?!\\s*(?:[.,]\\d)|\\s*${MEASURE}\\b)`).exec(t))) {
    const n = ok(Number(m[1]));
    if (n) return n;
  }
  // «PQ X 6», «CJ12», «CAX30», «DISPLAY 24», «BOLSA DE 50».
  if ((m = new RegExp(`\\b${PACK_WORDS}\\.?\\s*(?:X|DE|\\*)?\\s*(\\d{1,4})\\b(?!\\s*(?:[.,]\\d)|\\s*${MEASURE}\\b)`).exec(t))) {
    const n = ok(Number(m[1]));
    if (n) return n;
  }
  // «500ML X12», «X 6 UND», «*24»: «x» seguido de un número que no es una medida.
  if ((m = new RegExp(`(?:\\b|\\d|\\s)[X*]\\s*(\\d{1,4})\\b(?!\\s*(?:[.,]\\d)|\\s*${MEASURE}\\b)`).exec(t))) {
    const n = ok(Number(m[1]));
    if (n) return n;
  }
  // «12 UND», «24 UNIDADES».
  if ((m = /\b(\d{1,4})\s*(?:UND|UNDS|UNID|UNIDADES|UNDS?)\b/.exec(t))) {
    const n = ok(Number(m[1]));
    if (n) return n;
  }
  if (/\bSIX\s*-?\s*PACK\b/.test(t)) return 6;
  if (/\b(?:DOCENA|DOC|DCN)\b/.test(t)) return 12;
  if (/\bCIENTO\b/.test(t)) return 100;
  return null;
}

/** Paquetes gratis escritos en la descripción: «(BONIF 1 PQ)», «BONIFICACION 2». */
export function freeQtyFromText(text: string): number | null {
  const m = /\bBONIF(?:ICACI[OÓ]N|ICADO|\.)?\s*:?\s*(\d{1,3})\b/i.exec(text);
  return m ? Number(m[1]) : null;
}

/** La unidad de la factura habla de una sola unidad (UND, NIU, UNIDAD) o de peso. */
const singleUnitLabel = (label: string | undefined) => !!label && /^(?:X\s*)?(?:UND|UNI|UNID|UNIDAD|NIU|U|UN|PZA|PIEZA)\.?$|^NIU\s*-\s*UND$/i.test(label.trim());
const weightLabel = (label: string | undefined) => !!label && /^(?:X\s*)?(?:KG|KGM|KILO|KILOS|KGS)\.?$/i.test(label.trim());

export interface PackChoice {
  units: number;
  source: PackSource;
  warning?: string;
}

/** Cuántas unidades de venta trae cada unidad facturada de esta línea. */
export function packUnitsOf(line: InvoiceReadLine, product: Product | undefined): PackChoice {
  if (product?.unit === 'kg' || weightLabel(line.unitLabel)) return { units: 1, source: 'unidad' };
  // «NIU», «UND»: la factura cobra por unidad aunque la descripción diga el empaque del fabricante («X48», «30X108G»).
  if (singleUnitLabel(line.unitLabel)) return { units: 1, source: 'unidad' };
  const fromText = packUnitsFromText(`${line.unitLabel ?? ''} ${line.description}`);
  const ai = line.packUnits && line.packUnits >= 1 ? line.packUnits : null;
  if (fromText) {
    const choice: PackChoice = { units: fromText, source: 'texto' };
    if (ai && ai !== fromText) choice.warning = `La IA dijo ${ai} por paquete y la descripción dice ${fromText}: se usa ${fromText}`;
    return choice;
  }
  if (ai && ai > 1) return { units: ai, source: 'ia' };
  if (product?.caseUnits && product.caseUnits > 1) {
    return { units: product.caseUnits, source: 'ficha', warning: `Unidades por paquete tomadas de la ficha (${product.caseUnits})` };
  }
  return { units: 1, source: 'unidad' };
}

// ---------------------------------------------------------------------------------------------------------------
// IGV de la factura

export type IgvSource = 'factura' | 'cuadra-base' | 'cuadra-total' | 'supuesto';

export interface IgvDecision {
  includesIgv: boolean;
  source: IgvSource;
  text: string;
}

const near = (a: number, b: number) => b > 0 && Math.abs(a - b) <= Math.max(3, b * 0.01);

const lineNet = (l: InvoiceReadLine): number | null =>
  l.amountCents != null ? l.amountCents : l.unitValueCents != null ? l.quantity * l.unitValueCents - (l.discountCents ?? 0) : null;

/**
 * Si los montos de las líneas vienen con IGV. Primero se ve con qué cuadra la suma de las líneas (la base = sin IGV, el
 * total = con IGV); si no se sabe, lo que diga la factura (la IA); si tampoco, una factura con IGV aparte se toma sin
 * IGV (el «valor unitario» de SUNAT) y lo demás con IGV. La percepción nunca es costo.
 */
export function igvDecision(inv: InvoiceRead): IgvDecision {
  const nets = inv.lines.map(lineNet);
  const sum = nets.every((n) => n != null) ? (nets as number[]).reduce((a, b) => a + b, 0) : null;
  if (sum != null && inv.subtotalCents && near(sum, inv.subtotalCents) && !(inv.totalCents && near(sum, inv.totalCents))) {
    return { includesIgv: false, source: 'cuadra-base', text: 'Las líneas suman la base imponible: van sin IGV y se les suma el 18 %' };
  }
  if (sum != null && inv.totalCents && near(sum, inv.totalCents)) {
    return { includesIgv: true, source: 'cuadra-total', text: 'Las líneas suman el total: ya incluyen IGV' };
  }
  // Las sumas mandan: en las fotos reales la IA se confunde con el «precio unitario (c. IGV)» de una columna y el
  // importe sin IGV de otra. Lo que diga la IA vale solo si las sumas no deciden.
  if (inv.pricesIncludeIgv != null) {
    return { includesIgv: inv.pricesIncludeIgv, source: 'factura', text: inv.pricesIncludeIgv ? 'La factura muestra los precios con IGV' : 'La factura muestra los valores sin IGV' };
  }
  if ((inv.igvCents ?? 0) > 0) return { includesIgv: false, source: 'supuesto', text: 'Factura con IGV aparte: se toman los valores sin IGV (revisa)' };
  return { includesIgv: true, source: 'supuesto', text: 'Sin IGV aparte: se toman los precios como finales (revisa)' };
}

// ---------------------------------------------------------------------------------------------------------------
// Costos por línea

export interface UnitCostLine {
  index: number;
  description: string;
  productId?: string;
  productName?: string;
  match: Confidence | null;
  /** Cómo se unió con el producto (bloque 253) y por qué, para mostrarlo. */
  matchLevel?: MatchLevel;
  matchReason?: string;
  quantity: number;
  /** Bloque 258: paquetes ya interpretados («0.15» con cajas de 30 = 0 paquetes y 15 sueltas). */
  packs: number;
  /** Unidades sueltas además de los paquetes («2-3», «0.15» con cajas de 30). */
  looseUnits: number;
  /** Línea gratis (bonificación a S/ 0.00): sus unidades se suman al costo del mismo producto. */
  free: boolean;
  unitLabel?: string;
  pack: PackChoice;
  freeQty: number;
  /** Unidades de venta que entran: (cantidad + bonificación) × unidades por paquete. */
  totalUnits: number;
  /** Monto neto de la línea como viene en la factura (con o sin IGV), en céntimos. */
  netCents: number | null;
  /** Monto neto con IGV (el costo del producto va con IGV). */
  withIgvCents: number | null;
  /** Costo de una unidad con IGV, con fracción (para mostrar con 4 decimales). */
  unitCostExact: number | null;
  /** El mismo, redondeado al céntimo: es el que se guarda en el producto. */
  unitCostCents: Cents | null;
  currentCostCents: Cents | null;
  /** Cambio frente al costo actual, en %. */
  changePct: number | null;
  warnings: string[];
  confidence: Confidence;
}

export interface UnitCostResult {
  lines: UnitCostLine[];
  igv: IgvDecision;
  /** Avisos de toda la factura (no cuadra la suma, líneas sin producto…). */
  warnings: string[];
  matched: number;
}

const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Respaldo de `matchInvoiceLine` para la foto: la IA a veces junta palabras («GLORIAAZUL»). Busca cada palabra del
 * nombre (de 3 letras o más, o con número) dentro de la descripción sin espacios; solo si un único producto las tiene
 * todas. Confianza baja: la persona lo confirma.
 */
export function looseMatch(description: string, products: Product[]): Product | null {
  const compact = fold(description).replace(/[^a-z0-9ñ]/g, '');
  if (compact.length < 4) return null;
  let best: Product | null = null;
  let bestLen = 0;
  let tie = false;
  for (const p of products) {
    const words = fold(p.name).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 3 || /\d/.test(w));
    if (words.length < 2 || !words.every((w) => compact.includes(w))) continue;
    const len = words.join('').length;
    if (len > bestLen) {
      best = p;
      bestLen = len;
      tie = false;
    } else if (len === bestLen) tie = true;
  }
  return tie ? null : best;
}

const lower = (a: Confidence, b: Confidence): Confidence => (a === 'baja' || b === 'baja' ? 'baja' : a === 'media' || b === 'media' ? 'media' : 'alta');

/** Afecto al IGV: un producto exonerado o inafecto no paga IGV en la compra. */
const paysIgv = (p: Product | undefined) => !p?.igv || p.igv === 'gravado';

/** Línea gratis: importe 0, «BONIF.», «B.» delante o «100 %» de descuento. Sus unidades bajan el costo de la pagada. */
export function isFreeLine(l: InvoiceReadLine): boolean {
  if (l.amountCents === 0) return true;
  return /^\s*(?:BONIF(?:ICACI[OÓ]N|\.)?\s|B\.\s?\S)/i.test(l.description) || /\(\s*100(?:[.,]0+)?\s*%\s*\)/.test(l.description);
}

/** La descripción sin el «BONIF.»/«B.» de adelante ni el «(100.00 %)», para buscar el producto. */
export const descriptionForMatch = (d: string) => d.replace(/^\s*(?:BONIF(?:ICACI[OÓ]N|\.)?\s+|B\.\s?)/i, '').replace(/\(\s*100(?:[.,]0+)?\s*%\s*\)/, '').trim();

export interface QuantityRead {
  /** Paquetes (en la unidad de la factura). */
  packs: number;
  /** Unidades sueltas además de los paquetes. */
  loose: number;
  note?: string;
}

const ratioErr = (a: number, b: number) => (b > 0 ? Math.abs(a - b) / b : Infinity);

/**
 * La cantidad, ya sabiendo cuántas unidades trae el paquete. «2-3» = 2 cajas y 3 sueltas. «0.15» con cajas de 30 o
 * «0.016» pueden ser «cajas.unidades» (0 cajas y 15; 0 y 16) o un decimal de verdad (0.25 docenas = 3): decide el
 * precio (cantidad × valor ≈ importe, con o sin IGV); sin precio, 3 decimales = «cajas.unidades».
 */
export function resolveQuantity(l: InvoiceReadLine, packUnits: number, weight: boolean): QuantityRead {
  if (l.looseUnits != null) return { packs: l.quantity, loose: l.looseUnits };
  const m = !weight && l.quantityText ? /^(\d{1,4})[.,](\d{2,3})$/.exec(l.quantityText) : null;
  const loose = m ? Number(m[2]) : 0;
  if (!m || loose === 0 || (packUnits > 1 && loose >= packUnits)) return { packs: l.quantity, loose: 0 };
  const packs = Number(m[1]);
  const asBoxes: QuantityRead = { packs, loose, note: `«${l.quantityText}» se leyó como ${packs} caja${packs === 1 ? '' : 's'} y ${loose} unidad${loose === 1 ? '' : 'es'}` };
  if (l.unitValueCents != null && l.amountCents != null && l.amountCents > 0 && packUnits > 1) {
    const best = (q: number) => Math.min(...[1, 1 + IGV_RATE, 1 / (1 + IGV_RATE)].map((f) => ratioErr(q * l.unitValueCents! * f - (l.discountCents ?? 0), l.amountCents!)));
    return best(packs + loose / packUnits) < best(l.quantity) ? asBoxes : { packs: l.quantity, loose: 0 };
  }
  return m[2].length === 3 ? asBoxes : { packs: l.quantity, loose: 0 };
}

/**
 * La IA a veces pone el total de cada línea en «valor unitario» y lo multiplica por la cantidad (pasó con una nota de
 * pedido de una sola columna de montos). Se nota porque los «valores unitarios» suman el total de la factura y los
 * importes no: entonces el valor unitario es el importe de la línea.
 */
export function fixSwappedColumns(inv: InvoiceRead): { inv: InvoiceRead; swapped: boolean } {
  const ls = inv.lines.filter((l) => !isFreeLine(l));
  // Toda línea trae valor unitario; el importe puede faltar en alguna (la IA no lo copió).
  if (!inv.totalCents || !ls.length || !ls.every((l) => l.unitValueCents != null) || !ls.some((l) => l.amountCents != null)) return { inv, swapped: false };
  const sumUnit = ls.reduce((a, l) => a + l.unitValueCents!, 0);
  const sumAmount = ls.reduce((a, l) => a + (l.amountCents ?? 0), 0);
  const amountFits = near(sumAmount, inv.totalCents) || (!!inv.subtotalCents && near(sumAmount, inv.subtotalCents));
  if (amountFits || !near(sumUnit, inv.totalCents)) return { inv, swapped: false };
  return {
    inv: { ...inv, lines: inv.lines.map((l) => (isFreeLine(l) || l.unitValueCents == null ? l : { ...l, amountCents: Math.round(l.unitValueCents), unitValueCents: undefined })) },
    swapped: true,
  };
}

/**
 * IGV de una sola línea: si cantidad × valor y el importe se diferencian justo en el 18 %, el mayor es el que trae IGV
 * (Bimbo: precio con IGV, importe sin IGV; Cynkat: al revés). null = no se puede saber por la línea.
 */
function lineWithIgv(expected: number, amount: number): number | null {
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, b * LINE_TOLERANCE);
  if (close(expected, amount * (1 + IGV_RATE))) return expected;
  if (close(expected * (1 + IGV_RATE), amount)) return amount;
  return null;
}

export function unitCosts(original: InvoiceRead, products: Product[], opts: { supplierCodes?: SupplierCodes } = {}): UnitCostResult {
  const { inv, swapped } = fixSwappedColumns(original);
  const igv = igvDecision(inv);
  // El IGV de la factura se redondea sobre el total: si base y total cuadran con el 18 %, se usa el factor real
  // (total ÷ base) para que los costos sumen lo que de verdad se pagó.
  const factor =
    !igv.includesIgv && inv.subtotalCents && inv.totalCents && Math.abs(inv.totalCents - inv.subtotalCents * (1 + IGV_RATE)) <= Math.max(3, inv.totalCents * 0.002)
      ? inv.totalCents / inv.subtotalCents
      : 1 + IGV_RATE;
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: UnitCostLine[] = inv.lines.map((l, index) => {
    const warnings: string[] = [];
    const free = isFreeLine(l);
    const desc = descriptionForMatch(l.description);
    // Bloque 253: código de barras → código del proveedor ya asociado → marca + presentación → nombre; por último las
    // palabras pegadas, siempre sin unir una presentación o variante distinta.
    const strict = matchSupplierLine({ code: l.code, description: desc }, products, { supplierRuc: inv.supplierRuc, supplierCodes: opts.supplierCodes });
    const loose = strict ? null : looseMatch(desc, products);
    const found = strict ?? (loose && !presentationClash(desc, loose) ? { product: loose, confidence: 'baja' as Confidence, level: 'nombre' as MatchLevel, reason: 'palabras del nombre (pegadas)' } : null);
    const product = found ? byId.get(found.product.id) : undefined;
    const pack = packUnitsOf(l, product);
    if (pack.warning) warnings.push(pack.warning);
    const q = resolveQuantity(l, pack.units, product?.unit === 'kg' || weightLabel(l.unitLabel));
    if (q.note) warnings.push(q.note);
    if (q.loose > 0 && pack.units === 1 && q.packs > 0) warnings.push('Trae cajas y unidades sueltas pero no se sabe cuántas trae la caja: revisa las unidades por paquete');
    const freeQty = free ? 0 : l.freeQty ?? freeQtyFromText(l.description) ?? 0;
    const totalUnits = (q.packs + freeQty) * pack.units + q.loose;
    const net = free ? 0 : lineNet(l);
    const effQty = q.packs + (pack.units > 1 ? q.loose / pack.units : q.loose);
    let perLine: number | null = null;
    if (!free && l.amountCents != null && l.unitValueCents != null) {
      const expected = effQty * l.unitValueCents - (l.discountCents ?? 0);
      perLine = paysIgv(product) ? lineWithIgv(expected, l.amountCents) : null;
      // Hay facturas con el precio unitario con IGV y el importe sin IGV (o al revés): eso también cuadra.
      const fits = [1, 1 + IGV_RATE, 1 / (1 + IGV_RATE)].some((f) => Math.abs(expected * f - l.amountCents!) <= Math.max(2, l.amountCents! * LINE_TOLERANCE));
      if (!fits) {
        warnings.push(`El importe ${formatPEN(l.amountCents)} no cuadra con ${Math.round(effQty * 1000) / 1000} × ${formatPEN(Math.round(l.unitValueCents))}${l.discountCents ? ` − ${formatPEN(l.discountCents)}` : ''}: se usa el importe`);
      }
    }
    if (net == null) warnings.push('La línea no trae importe ni valor unitario');
    if (free) warnings.push(product ? 'Línea gratis (bonificación): sus unidades bajan el costo del producto' : 'Línea gratis (bonificación) sin producto: no cambia ningún costo');
    const withIgv = net == null ? null : perLine != null ? perLine : igv.includesIgv || !paysIgv(product) ? net : net * factor;
    const exact = free || withIgv == null || totalUnits <= 0 ? null : withIgv / totalUnits;
    const unitCostCents = exact == null ? null : Math.round(exact);
    const current = product?.costCents ?? null;
    const changePct = unitCostCents != null && current ? Math.round(((unitCostCents - current) / current) * 1000) / 10 : null;
    if (changePct != null && Math.abs(changePct) >= BIG_CHANGE_PCT) {
      warnings.push(`El costo cambia ${changePct > 0 ? '+' : ''}${changePct} % frente al actual (${formatPEN(current!)}): revisa las unidades por paquete`);
    }
    if (freeQty > 0) warnings.push(`Incluye ${freeQty} de bonificación: baja el costo unitario`);
    let confidence: Confidence = found ? found.confidence : 'baja';
    if (pack.source === 'ficha' || pack.warning) confidence = lower(confidence, 'media');
    if (net == null || (changePct != null && Math.abs(changePct) >= BIG_CHANGE_PCT)) confidence = 'baja';
    return {
      index,
      description: l.description,
      ...(product ? { productId: product.id, productName: productLabel(product) } : {}),
      match: found?.confidence ?? null,
      ...(found ? { matchLevel: found.level, matchReason: found.reason } : {}),
      quantity: l.quantity,
      packs: q.packs,
      looseUnits: q.loose,
      free,
      ...(l.unitLabel ? { unitLabel: l.unitLabel } : {}),
      pack,
      freeQty,
      totalUnits,
      netCents: net,
      withIgvCents: withIgv == null ? null : Math.round(withIgv * 100) / 100,
      unitCostExact: exact == null ? null : Math.round(exact * 100) / 100,
      unitCostCents,
      currentCostCents: current,
      changePct,
      warnings,
      confidence,
    };
  });
  const warnings: string[] = [];
  if (swapped) warnings.push('Los «valores unitarios» suman el total de la factura: se tomaron como el importe de cada línea (revisa)');
  const nets = lines.map((l) => l.netCents);
  if (nets.every((n) => n != null)) {
    const sum = Math.round((nets as number[]).reduce((a, b) => a + b, 0));
    const target = igv.includesIgv ? inv.totalCents : inv.subtotalCents;
    if (target && !near(sum, target)) warnings.push(`Las líneas suman ${formatPEN(sum)} y la factura dice ${formatPEN(target)}: puede faltar una línea o un descuento`);
  }
  const unmatched = lines.filter((l) => !l.productId).length;
  if (unmatched) warnings.push(`${unmatched} línea${unmatched === 1 ? '' : 's'} sin producto del catálogo: elige el producto o regístralo`);
  return { lines, igv, warnings, matched: lines.length - unmatched };
}

/** Cambia el producto de una línea (la persona lo eligió) y la vuelve a calcular. */
export function withLineProduct(inv: InvoiceRead, products: Product[], index: number, productId: string): UnitCostResult {
  const r = unitCosts(inv, products);
  const p = products.find((x) => x.id === productId);
  if (!p || !r.lines[index]) return r;
  // Se fuerza el producto pasando su código: es la coincidencia más fuerte de `matchInvoiceLine`.
  const lines = inv.lines.map((l, i) => (i === index ? { ...l, code: p.barcode } : l));
  return unitCosts({ ...inv, lines }, products);
}

/**
 * Costos que se ofrecen guardar, uno por producto. Si un producto viene en varias líneas (la pagada y la bonificada),
 * se junta todo: lo pagado ÷ todas las unidades. Las líneas sin producto o sin monto no se ofrecen.
 */
export function unitCostOffers(result: UnitCostResult, products: Product[]): CostOffer[] {
  const acc = new Map<string, { cents: number; units: number }>();
  for (const l of result.lines) {
    if (!l.productId || l.withIgvCents == null || l.totalUnits <= 0) continue;
    const a = acc.get(l.productId) ?? { cents: 0, units: 0 };
    a.cents += l.withIgvCents;
    a.units += l.totalUnits;
    acc.set(l.productId, a);
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: CostOffer[] = [];
  for (const [productId, a] of acc) {
    const p = byId.get(productId);
    if (!p || a.cents <= 0) continue;
    const newCents = Math.round(a.cents / a.units);
    const currentCents = p.costCents ?? null;
    out.push({ productId, name: productLabel(p), currentCents, newCents, changed: currentCents !== newCents });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** Una línea para la tabla: «2 PQ × 12 + 0 bonif. = 24 und · S/ 50.01 con IGV → S/ 2.0836 c/u». */
export function unitCostExplain(l: UnitCostLine): string {
  const packs = Math.round(((l.totalUnits - l.looseUnits) / l.pack.units - l.freeQty) * 1000) / 1000;
  const units = `${packs}${l.unitLabel ? ` ${l.unitLabel}` : ''}${l.freeQty ? ` + ${l.freeQty} bonif.` : ''}${l.pack.units > 1 ? ` × ${l.pack.units}` : ''}${l.looseUnits ? ` + ${l.looseUnits} sueltas` : ''} = ${Math.round(l.totalUnits * 1000) / 1000} und${l.free ? ' gratis' : ''}`;
  if (l.withIgvCents == null || l.unitCostExact == null) return units;
  return `${units} · ${formatPEN(Math.round(l.withIgvCents))} con IGV → S/ ${(l.unitCostExact / 100).toFixed(4)} c/u`;
}

export const PACK_SOURCE_LABEL: Record<PackSource, string> = { texto: 'de la descripción', ia: 'según la IA', ficha: 'de la ficha', unidad: 'unidad suelta' };

/** CSV de la lista de costos unitarios (para el contador o para revisar en Excel). */
export function unitCostsCsv(inv: InvoiceRead, result: UnitCostResult): string {
  const head = ['proveedor', 'numero', 'descripcion', 'producto', 'cantidad', 'unidad', 'unidades_por_paquete', 'bonificacion', 'unidades', 'monto_con_igv', 'costo_unitario', 'costo_actual', 'cambio_pct', 'confianza', 'avisos'];
  const rows = result.lines.map((l) =>
    csvRow([
      inv.supplierName ?? '',
      inv.number ?? '',
      l.description,
      l.productName ?? '',
      String(l.quantity),
      l.unitLabel ?? '',
      String(l.pack.units),
      String(l.freeQty),
      String(l.totalUnits),
      l.withIgvCents == null ? '' : (l.withIgvCents / 100).toFixed(2),
      l.unitCostExact == null ? '' : (l.unitCostExact / 100).toFixed(4),
      l.currentCostCents == null ? '' : (l.currentCostCents / 100).toFixed(2),
      l.changePct == null ? '' : String(l.changePct),
      l.confidence,
      l.warnings.join(' | '),
    ]),
  );
  return BOM + [csvRow(head), ...rows].join('\r\n') + '\r\n';
}
