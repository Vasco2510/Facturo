/**
 * Lista de comprobantes de compra (bloque 128): buscar por proveedor, número, fecha o estado, los totales del
 * período y el CSV para el contador (con base e IGV).
 *
 * Todo es puro: recibe los comprobantes y devuelve datos. La fecha que manda es la de emisión (`issuedOn`), que es
 * la que usa el contador; un borrador sin fecha solo aparece cuando no se filtra por fechas.
 *
 * Totales: lo comprado de verdad son los comprobantes **aplicados** (con montos: una guía no trae). Los borradores
 * se suman aparte («por aplicar») y los anulados solo se cuentan.
 */
import { BOM, amount, csvRow } from './csv';
import { localDayKey } from './closing';
import { PURCHASE_STATUS_LABELS, hasAmounts, normalizeDocNumber, purchaseDocTypeLabel, type PurchaseDoc, type PurchaseDocStatus, type PurchaseDocType } from './purchaseDocs';
import { foldText } from './search';
import type { Cents } from './types';

export interface PurchaseListFilter {
  /** Proveedor (razón social o RUC) o serie-número; varias palabras deben estar todas. */
  text?: string;
  /** Desde / hasta (AAAA-MM-DD, inclusive) por fecha de emisión. */
  from?: string;
  to?: string;
  status?: PurchaseDocStatus | 'todos';
  type?: PurchaseDocType | 'todos';
}

/** El serie-número de una búsqueda escrita con ceros («f001-00000123») se compara normalizado. */
function matchesText(doc: PurchaseDoc, text: string): boolean {
  const q = text.trim();
  if (!q) return true;
  const asNumber = normalizeDocNumber(q);
  if (asNumber && doc.number.toUpperCase() === asNumber) return true;
  const hay = foldText([doc.number, doc.supplierName, doc.supplierRuc, purchaseDocTypeLabel(doc.type)].join(' '));
  return foldText(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** Día con el que se ordena: la emisión, o el día en que se tocó el borrador si todavía no la tiene. */
const sortDay = (d: PurchaseDoc) => d.issuedOn || d.updatedAt.slice(0, 10);

/** Los comprobantes que pasan el filtro, del más nuevo al más viejo (por emisión y luego por creación). */
export function filterPurchaseDocs(docs: PurchaseDoc[], f: PurchaseListFilter = {}): PurchaseDoc[] {
  const from = f.from || '';
  const to = f.to || '';
  return docs
    .filter((d) => {
      if (f.status && f.status !== 'todos' && d.status !== f.status) return false;
      if (f.type && f.type !== 'todos' && d.type !== f.type) return false;
      if (from || to) {
        if (!d.issuedOn) return false;
        if (from && d.issuedOn < from) return false;
        if (to && d.issuedOn > to) return false;
      }
      return matchesText(d, f.text ?? '');
    })
    .sort((a, b) => sortDay(b).localeCompare(sortDay(a)) || b.createdAt.localeCompare(a.createdAt));
}

/** Problema con el rango de fechas, o null. */
export function purchaseRangeProblem(from: string, to: string): string | null {
  if (from && to && from > to) return 'La fecha «desde» es posterior a «hasta».';
  return null;
}

export interface AmountTotals {
  count: number;
  baseCents: Cents;
  igvCents: Cents;
  totalCents: Cents;
}

export interface PurchaseListTotals {
  count: number;
  /** Lo comprado: aplicados (una guía cuenta en `count` pero no suma montos). */
  applied: AmountTotals;
  /** Borradores: todavía por revisar y aplicar. */
  drafts: AmountTotals;
  voided: AmountTotals;
  /** Aplicados a crédito (el total; lo pagado está en Por pagar). */
  creditCents: Cents;
}

const zero = (): AmountTotals => ({ count: 0, baseCents: 0, igvCents: 0, totalCents: 0 });

/** Totales de los comprobantes dados (normalmente, los que dejó el filtro). */
export function purchaseListTotals(docs: PurchaseDoc[]): PurchaseListTotals {
  const t: PurchaseListTotals = { count: docs.length, applied: zero(), drafts: zero(), voided: zero(), creditCents: 0 };
  for (const d of docs) {
    const bucket = d.status === 'aplicado' ? t.applied : d.status === 'borrador' ? t.drafts : t.voided;
    bucket.count += 1;
    if (!hasAmounts(d.type)) continue;
    bucket.baseCents += d.baseCents;
    bucket.igvCents += d.igvCents;
    bucket.totalCents += d.totalCents;
    if (d.status === 'aplicado' && d.condition === 'credito') t.creditCents += d.totalCents;
  }
  return t;
}

/** Código de tipo de comprobante de SUNAT (tabla 10); la nota de venta no es comprobante de SUNAT. */
export const SUNAT_DOC_CODES: Record<PurchaseDocType, string> = { factura: '01', boleta: '03', nota_venta: '', guia: '09' };

/** «F001-123» → ['F001', '123']; un número libre (nota de venta) va entero en el número. */
export function splitDocNumber(doc: Pick<PurchaseDoc, 'type' | 'number'>): [string, string] {
  const m = doc.type !== 'nota_venta' ? doc.number.match(/^([A-Z0-9]{4})-(\d+)$/) : null;
  return m ? [m[1], m[2]] : ['', doc.number];
}

export const PURCHASE_CSV_HEADER = [
  'fecha_emision', 'tipo', 'tipo_sunat', 'serie', 'numero', 'ruc_proveedor', 'proveedor', 'condicion', 'vencimiento',
  'base', 'igv', 'total', 'estado', 'aplicado_el', 'anulado_el', 'motivo_anulacion', 'nota',
];

/**
 * CSV para el contador: un comprobante por fila con base, IGV y total (montos con punto, sin «S/»), en el orden
 * dado. Una guía no trae montos (celdas vacías). El estado va en su columna: el contador decide qué hacer con los
 * borradores y anulados. `dayOf` convierte las fechas de aplicado/anulado en días de Lima.
 */
export function purchaseDocsToCsv(docs: PurchaseDoc[], dayOf: (iso: string) => string = localDayKey): string {
  const rows = [csvRow(PURCHASE_CSV_HEADER)];
  for (const d of docs) {
    const [serie, numero] = splitDocNumber(d);
    const money = hasAmounts(d.type);
    rows.push(
      csvRow([
        d.issuedOn, purchaseDocTypeLabel(d.type), SUNAT_DOC_CODES[d.type], serie, numero, d.supplierRuc, d.supplierName,
        d.condition === 'credito' ? 'crédito' : 'contado', d.condition === 'credito' ? d.dueOn ?? '' : '',
        money ? amount(d.baseCents) : '', money ? amount(d.igvCents) : '', money ? amount(d.totalCents) : '',
        PURCHASE_STATUS_LABELS[d.status].toLowerCase(),
        d.applied ? dayOf(d.applied.at) : '', d.voided ? dayOf(d.voided.at) : '', d.voided?.reason ?? '', d.note ?? '',
      ]),
    );
  }
  return BOM + rows.join('\r\n') + '\r\n';
}

/** Nombre del archivo: «compras_2026-12-01_2026-12-31.csv», o «compras_todas.csv» sin fechas. */
export function purchaseCsvFileName(from: string, to: string): string {
  if (!from && !to) return 'compras_todas.csv';
  return `compras_${from || 'inicio'}_${to || 'hoy'}.csv`;
}
