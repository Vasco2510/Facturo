/**
 * Bloque 262 (Fase 3, pedido de V45C0 el 2026-12-27): almacén de facturas. Cada factura escaneada se guarda al
 * momento como borrador con su foto y con lo que leyó la IA (`PurchaseIntake`), aunque nadie la procese todavía. Más
 * tarde el dueño la abre y la pasa al inventario producto por producto (paso a paso del bloque 258) sin volver a
 * pagar la lectura; lo que ya registró u omitió queda anotado en `done` para seguir donde se quedó.
 *
 * Lo que se eligió en cada línea también sirve de memoria: la próxima factura del mismo proveedor con la misma
 * descripción propone el mismo producto (`intakeMemory`, usado por `invoiceSuggest.ts`).
 */
import { MAX_INVOICE_LINES, MAX_PACK_UNITS, type InvoiceRead, type InvoiceReadLine } from './invoiceCosts';
import type { PurchaseDoc } from './purchaseDocs';
import { foldText } from './search';
import { supplierCodeKey, type SupplierCodes } from './productMatch';

export type IntakeLineState = 'registrado' | 'omitido';

export interface IntakeDone {
  /** Posición de la línea en la factura leída. */
  index: number;
  state: IntakeLineState;
  /** El producto elegido, si se registró. */
  productId?: string;
}

export interface PurchaseIntake {
  /** Lo que leyó la IA (o las reglas), tal cual, para procesarlo luego sin volver a leer la foto. */
  read: InvoiceRead;
  /** Cuándo se leyó (ISO). */
  at: string;
  done: IntakeDone[];
}

/** Tope del texto de cada campo de la lectura guardada. */
const TEXT_MAX = 200;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = TEXT_MAX): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const finite = (v: unknown, min = 0): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : undefined);
const cents = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);

function cleanLine(v: unknown): InvoiceReadLine | null {
  if (!isObj(v)) return null;
  const description = text(v.description);
  const quantity = finite(v.quantity);
  if (!description || quantity == null) return null;
  const line: InvoiceReadLine = { description, quantity };
  const code = text(v.code, 40);
  if (code) line.code = code;
  const unitLabel = text(v.unitLabel, 20);
  if (unitLabel) line.unitLabel = unitLabel;
  const pack = finite(v.packUnits, 1);
  if (pack != null && Number.isInteger(pack) && pack <= MAX_PACK_UNITS) line.packUnits = pack;
  const uv = finite(v.unitValueCents);
  if (uv != null) line.unitValueCents = uv;
  const amount = cents(v.amountCents);
  if (amount != null) line.amountCents = amount;
  const disc = cents(v.discountCents);
  if (disc != null) line.discountCents = disc;
  const free = finite(v.freeQty);
  if (free) line.freeQty = free;
  const qt = text(v.quantityText, 20);
  if (qt) line.quantityText = qt;
  const loose = finite(v.looseUnits);
  if (loose != null) line.looseUnits = loose;
  return line;
}

/** Revisa una lectura guardada (viene del equipo o de la nube): forma estricta y tamaños acotados; null si no sirve. */
export function cleanInvoiceRead(v: unknown): InvoiceRead | null {
  if (!isObj(v) || !Array.isArray(v.lines)) return null;
  const lines = v.lines.slice(0, MAX_INVOICE_LINES).map(cleanLine);
  if (!lines.length || lines.some((l) => !l)) return null;
  const inc = v.pricesIncludeIgv;
  const read: InvoiceRead = { pricesIncludeIgv: typeof inc === 'boolean' ? inc : null, lines: lines as InvoiceReadLine[], via: text(v.via, 80) ?? 'Lectura guardada' };
  const name = text(v.supplierName, 120);
  if (name) read.supplierName = name;
  const ruc = typeof v.supplierRuc === 'string' && /^\d{11}$/.test(v.supplierRuc) ? v.supplierRuc : undefined;
  if (ruc) read.supplierRuc = ruc;
  const number = text(v.number, 30);
  if (number) read.number = number;
  if (typeof v.issuedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.issuedOn)) read.issuedOn = v.issuedOn;
  for (const k of ['subtotalCents', 'igvCents', 'totalCents'] as const) {
    const c = cents(v[k]);
    if (c != null) read[k] = c;
  }
  return read;
}

/** Revisa lo que se guarda con el comprobante; null si no tiene la forma esperada. */
export function cleanIntake(v: unknown): PurchaseIntake | null {
  if (!isObj(v)) return null;
  const read = cleanInvoiceRead(v.read);
  if (!read) return null;
  const at = typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at)) ? v.at : null;
  if (!at) return null;
  const done: IntakeDone[] = [];
  const seen = new Set<number>();
  for (const d of Array.isArray(v.done) ? v.done : []) {
    if (!isObj(d)) return null;
    const index = d.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= read.lines.length || seen.has(index)) return null;
    if (d.state !== 'registrado' && d.state !== 'omitido') return null;
    seen.add(index);
    const productId = d.state === 'registrado' ? text(d.productId, 80) : undefined;
    done.push({ index, state: d.state, ...(productId ? { productId } : {}) });
  }
  return { read, at, done: done.sort((a, b) => a.index - b.index) };
}

/** La lectura recién hecha, sin nada procesado todavía. */
export const newIntake = (read: InvoiceRead, at: string): PurchaseIntake => ({ read, at, done: [] });

/** Anota (o quita, con `state` null) lo que se hizo con una línea. */
export function markIntakeLine(intake: PurchaseIntake, index: number, state: IntakeLineState | null, productId?: string): PurchaseIntake {
  const done = intake.done.filter((d) => d.index !== index);
  if (state) done.push({ index, state, ...(state === 'registrado' && productId ? { productId } : {}) });
  return { ...intake, done: done.sort((a, b) => a.index - b.index) };
}

// ---------------------------------------------------------------------------------------------------------------
// Estado en el almacén

export type InboxStatus = 'por-procesar' | 'en-proceso' | 'listo' | 'borrador' | 'aplicado' | 'anulado';

export const INBOX_STATUS_LABELS: Record<InboxStatus, string> = {
  'por-procesar': 'Por procesar',
  'en-proceso': 'En proceso',
  listo: 'Listo para sumar',
  borrador: 'Borrador',
  aplicado: 'En inventario',
  anulado: 'Anulado',
};

export interface InboxState {
  status: InboxStatus;
  label: string;
  /** Líneas de la factura ya registradas u omitidas, y cuántas tiene. */
  processed: number;
  total: number;
}

/** Dónde está cada factura del almacén: por procesar (nada hecho), en proceso, lista para sumar al inventario… */
export function inboxState(doc: PurchaseDoc): InboxState {
  const total = doc.intake?.read.lines.length ?? 0;
  const processed = doc.intake?.done.length ?? 0;
  let status: InboxStatus;
  if (doc.status !== 'borrador') status = doc.status;
  else if (!doc.intake) status = 'borrador';
  else if (processed === 0 && doc.lines.length === 0) status = 'por-procesar';
  else if (processed < total) status = 'en-proceso';
  else status = 'listo';
  const label = status === 'en-proceso' ? `En proceso (${processed} de ${total})` : status === 'por-procesar' ? `Por procesar (${total} ${total === 1 ? 'línea' : 'líneas'})` : INBOX_STATUS_LABELS[status];
  return { status, label, processed, total };
}

/** Cuántas facturas esperan que alguien las procese (nada hecho o a medias). */
export function inboxPending(docs: PurchaseDoc[]): number {
  return docs.filter((d) => {
    const s = inboxState(d).status;
    return s === 'por-procesar' || s === 'en-proceso';
  }).length;
}

// ---------------------------------------------------------------------------------------------------------------
// Memoria de lo elegido

/** Descripción normalizada para recordar: sin tildes, mayúsculas, signos ni espacios de más. */
export const descriptionKey = (description: string) => foldText(description).replace(/[^a-z0-9ñ]+/g, ' ').trim();

/** Lo que se eligió antes: por proveedor + descripción, y por descripción sola (si siempre fue el mismo producto). */
export interface IntakeMemory {
  bySupplier: ReadonlyMap<string, string>;
  byDescription: ReadonlyMap<string, string>;
  /**
   * Bloque 253 (parte 2): códigos del proveedor aprendidos al confirmar líneas, `supplierCodeKey(RUC, código)` →
   * producto. Si la misma clave se confirmó con productos distintos, manda la confirmación más reciente (corrige).
   */
  supplierCodes: SupplierCodes;
}

export const memoryKey = (supplier: string, description: string) => `${supplier}|${descriptionKey(description)}`;

/** Supplier de una lectura para la memoria: el RUC, o el nombre normalizado. */
export const readSupplier = (read: Pick<InvoiceRead, 'supplierRuc' | 'supplierName'>) => read.supplierRuc || descriptionKey(read.supplierName ?? '');

/**
 * Arma la memoria con las líneas registradas de los pedidos guardados (los anulados no cuentan). Si una descripción
 * se unió con productos distintos, solo vale la del proveedor (la de «descripción sola» se descarta por ambigua).
 */
export function intakeMemory(docs: PurchaseDoc[], productIds?: ReadonlySet<string>): IntakeMemory {
  const bySupplier = new Map<string, string>();
  const byDescription = new Map<string, string | null>();
  const supplierCodes = new Map<string, string>();
  const ordered = docs.filter((d) => d.intake && d.status !== 'anulado').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const d of ordered) {
    const intake = d.intake!;
    const supplier = readSupplier(intake.read) || (d.supplierRuc || descriptionKey(d.supplierName));
    for (const done of intake.done) {
      if (done.state !== 'registrado' || !done.productId) continue;
      if (productIds && !productIds.has(done.productId)) continue;
      const line = intake.read.lines[done.index];
      if (!line) continue;
      const ruc = (intake.read.supplierRuc || d.supplierRuc || '').trim();
      const code = (line.code ?? '').trim();
      if (ruc && code && !isGtinLike(code)) supplierCodes.set(supplierCodeKey(ruc, code), done.productId);
      const desc = descriptionKey(line.description);
      if (!desc) continue;
      if (supplier) bySupplier.set(`${supplier}|${desc}`, done.productId);
      const prev = byDescription.get(desc);
      byDescription.set(desc, prev === undefined || prev === done.productId ? done.productId : null);
    }
  }
  const clean = new Map<string, string>();
  for (const [k, v] of byDescription) if (v) clean.set(k, v);
  return { bySupplier, byDescription: clean, supplierCodes };
}

export const EMPTY_MEMORY: IntakeMemory = { bySupplier: new Map(), byDescription: new Map(), supplierCodes: new Map() };

/** Un código de barras (8, 12, 13 o 14 dígitos) no es «código del proveedor»: ese se une por el código de barras. */
function isGtinLike(code: string): boolean {
  return /^(\d{8}|\d{12,14})$/.test(code);
}

/** El producto que se eligió antes para esta línea, y si fue con este mismo proveedor. */
export function rememberedProduct(memory: IntakeMemory, supplier: string, description: string): { productId: string; sameSupplier: boolean } | null {
  const bySup = supplier ? memory.bySupplier.get(memoryKey(supplier, description)) : undefined;
  if (bySup) return { productId: bySup, sameSupplier: true };
  const byDesc = memory.byDescription.get(descriptionKey(description));
  return byDesc ? { productId: byDesc, sameSupplier: false } : null;
}
