import { localDayKey } from './closing';
import { formatPEN } from './money';
import type { Settings } from './settings';
import type { Cents, DocType, Sale } from './types';

/**
 * Boleta de venta electrónica (bloque 249): lo mínimo de la representación impresa de SUNAT, con su QR, generada al
 * confirmar la venta sin internet ni servicios pagados.
 *
 * MIENTRAS NO SE ENVÍE A SUNAT NO TIENE VALOR LEGAL. Una boleta electrónica vale cuando el XML firmado llega a SUNAT
 * (directo con certificado digital o por un OSE/PSE): eso es un bloque aparte. Hasta entonces se emite con el RUC de
 * prueba de SUNAT y lleva el sello «PRUEBA» en grande, para que nadie la tome por un comprobante real.
 */

/** RUC del ambiente de pruebas (beta) de SUNAT; pasa el dígito verificador. */
export const SUNAT_TEST_RUC = '20000000001';

export interface BoletaConfig {
  ruc: string;
  serie: string;
  /** true = de prueba: no se envió a SUNAT y lo dice en el papel. */
  test: boolean;
}

/** La configuración de hoy: RUC de prueba y serie B001 (lo pidió V45C0 el 2026-12-25). */
export const BOLETA_CONFIG: BoletaConfig = { ruc: SUNAT_TEST_RUC, serie: 'B001', test: true };

export const BOLETA_TITLE = 'BOLETA DE VENTA ELECTRÓNICA';
export const TEST_STAMP = 'PRUEBA · SIN VALOR LEGAL';
export const TEST_NOTE = 'Emitida con el RUC de prueba de SUNAT: no fue enviada a SUNAT.';
export const LEGAL_NOTE = 'Representación impresa de la Boleta de Venta Electrónica';

export type BoletaUnit = 'NIU' | 'KGM';

export interface BoletaLine {
  qty: number;
  /** Catálogo 03 de SUNAT: NIU = unidad, KGM = kilo. */
  unit: BoletaUnit;
  description: string;
  unitPriceCents: Cents;
  /** Importe de la línea con IGV, ya con su descuento. */
  totalCents: Cents;
}

export interface Boleta {
  ruc: string;
  businessName: string;
  address: string;
  serie: string;
  numero: number;
  issuedAt: string; // ISO
  customer: { docType: DocType; docNumber: string; name?: string } | null;
  lines: BoletaLine[];
  /** Descuento a toda la venta (los de línea ya están en cada importe). */
  discountCents: Cents;
  opGravadaCents: Cents;
  igvCents: Cents;
  totalCents: Cents;
  test: boolean;
}

export const MAX_BOLETA_LINES = 300;

export function boletaFromSale(sale: Sale, settings: Pick<Settings, 'businessName' | 'address'>, config: BoletaConfig = BOLETA_CONFIG): Boleta {
  const c = sale.customer && sale.customer.docType !== 'NONE' && sale.customer.docNumber ? sale.customer : null;
  return {
    ruc: config.ruc,
    businessName: settings.businessName.trim(),
    address: settings.address.trim(),
    serie: config.serie,
    numero: sale.number,
    issuedAt: sale.createdAt,
    customer: c ? { docType: c.docType, docNumber: c.docNumber, ...(c.name?.trim() ? { name: c.name.trim() } : {}) } : null,
    lines: sale.lines.map((l) => ({
      qty: l.quantity,
      // La venta no guarda la unidad del producto: una cantidad con decimales solo puede ser de un producto por kilo.
      unit: Number.isInteger(l.quantity) ? 'NIU' : 'KGM',
      description: l.name,
      unitPriceCents: l.unitPriceCents,
      totalCents: l.lineTotalCents - (l.discount?.cents ?? 0),
    })),
    discountCents: sale.discount?.cents ?? 0,
    opGravadaCents: sale.subtotalCents,
    igvCents: sale.taxCents,
    totalCents: sale.totalCents,
    test: config.test,
  };
}

/** «B001-00000007»: serie y correlativo de 8 dígitos. */
export const boletaCode = (b: Pick<Boleta, 'serie' | 'numero'>) => `${b.serie}-${String(b.numero).padStart(8, '0')}`;

/** Catálogo 06 de SUNAT (tipo de documento de identidad); «-» = varios (ventas menores sin documento). */
const DOC_CODE: Record<DocType, string> = { DNI: '1', CE: '4', RUC: '6', NONE: '-' };
const soles = (c: Cents) => (c / 100).toFixed(2);

/**
 * Texto del QR de SUNAT: RUC | tipo (03 = boleta) | serie | número | IGV | total | fecha (AAAA-MM-DD) | tipo doc. del
 * cliente | número |. El resumen (hash) de la firma se agrega cuando haya envío a SUNAT.
 */
export function sunatQrText(b: Boleta, dayOf: (iso: string) => string = localDayKey, digestValue?: string): string {
  const doc = b.customer ? [DOC_CODE[b.customer.docType], b.customer.docNumber] : ['-', '-'];
  // Con la boleta firmada (bloque 251) se agrega el valor resumen (DigestValue de la firma).
  const hash = digestValue ? [digestValue] : [];
  return [b.ruc, '03', b.serie, String(b.numero).padStart(8, '0'), soles(b.igvCents), soles(b.totalCents), dayOf(b.issuedAt), ...doc, ...hash, ''].join('|');
}

// ---------------------------------------------------------------------------------------------------------------
// Monto en letras («SON: VEINTE CON 94/100 SOLES»)

const UNITS = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function below1000(n: number): string {
  if (n === 100) return 'CIEN';
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r && r < 30) parts.push(UNITS[r]);
  else if (r) parts.push(r % 10 ? `${TENS[Math.floor(r / 10)]} Y ${UNITS[r % 10]}` : TENS[Math.floor(r / 10)]);
  return parts.join(' ');
}

/** «uno» delante de «mil» o «millones» se acorta: veintiún mil, treinta y un mil. */
const apocope = (s: string) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');

/** Entero en letras (mayúsculas), hasta 999 999 999. */
export function numberInWords(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999_999) throw new Error('Fuera de rango');
  if (n === 0) return 'CERO';
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor(n / 1000) % 1000;
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? 'UN MILLÓN' : `${apocope(below1000(millions))} MILLONES`);
  if (thousands) parts.push(thousands === 1 ? 'MIL' : `${apocope(below1000(thousands))} MIL`);
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
}

export function amountInWords(cents: Cents): string {
  return `SON: ${numberInWords(Math.floor(cents / 100))} CON ${String(cents % 100).padStart(2, '0')}/100 SOLES`;
}

// ---------------------------------------------------------------------------------------------------------------
// El papel: las mismas filas para la pantalla, la imagen JPG y la impresora

export type PaperRow =
  | { kind: 'stamp'; text: string }
  | { kind: 'text'; text: string; center?: boolean; strong?: boolean; big?: boolean; small?: boolean }
  | { kind: 'pair'; left: string; right: string; strong?: boolean; big?: boolean }
  | { kind: 'rule' }
  | { kind: 'qr'; text: string; label: string };

const DOC_LABEL: Record<DocType, string> = { DNI: 'DNI', CE: 'C.E.', RUC: 'RUC', NONE: '' };
const qtyText = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, ''));

export function issuedText(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function boletaPaper(b: Boleta, dayOf: (iso: string) => string = localDayKey): PaperRow[] {
  const rows: PaperRow[] = [];
  if (b.test) rows.push({ kind: 'stamp', text: TEST_STAMP });
  rows.push({ kind: 'text', text: b.businessName || 'Mi tienda', center: true, strong: true, big: true });
  rows.push({ kind: 'text', text: `RUC ${b.ruc}`, center: true });
  if (b.address) rows.push({ kind: 'text', text: b.address, center: true, small: true });
  rows.push({ kind: 'rule' });
  rows.push({ kind: 'text', text: BOLETA_TITLE, center: true, strong: true });
  rows.push({ kind: 'text', text: boletaCode(b), center: true, strong: true, big: true });
  rows.push({ kind: 'text', text: `Fecha: ${issuedText(b.issuedAt)}` });
  const c = b.customer;
  rows.push({ kind: 'text', text: c ? `Cliente: ${DOC_LABEL[c.docType]} ${c.docNumber}${c.name ? ` · ${c.name}` : ''}` : 'Cliente: varios' });
  rows.push({ kind: 'rule' });
  for (const l of b.lines) {
    rows.push({ kind: 'text', text: `${qtyText(l.qty)}${l.unit === 'KGM' ? ' kg' : ''} × ${l.description}` });
    rows.push({ kind: 'pair', left: `${formatPEN(l.unitPriceCents)}${l.unit === 'KGM' ? '/kg' : ' c/u'}`, right: formatPEN(l.totalCents) });
  }
  rows.push({ kind: 'rule' });
  if (b.discountCents > 0) rows.push({ kind: 'pair', left: 'Descuento', right: `−${formatPEN(b.discountCents)}` });
  rows.push({ kind: 'pair', left: 'Op. gravada', right: formatPEN(b.opGravadaCents) });
  rows.push({ kind: 'pair', left: 'IGV 18 %', right: formatPEN(b.igvCents) });
  rows.push({ kind: 'pair', left: 'TOTAL', right: formatPEN(b.totalCents), strong: true, big: true });
  rows.push({ kind: 'text', text: amountInWords(b.totalCents), small: true });
  rows.push({ kind: 'qr', text: sunatQrText(b, dayOf), label: 'QR SUNAT' });
  rows.push({ kind: 'text', text: LEGAL_NOTE, center: true, small: true });
  if (b.test) rows.push({ kind: 'text', text: TEST_NOTE, center: true, small: true, strong: true });
  return rows;
}

/** Nombre del archivo: «boleta-B001-00000007.jpg». */
export const boletaFileName = (b: Boleta, ext: 'jpg' | 'pdf') => `boleta-${boletaCode(b)}.${ext}`;
