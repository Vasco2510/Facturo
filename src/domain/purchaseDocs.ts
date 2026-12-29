/**
 * Comprobantes de compra (bloque 123): las facturas, boletas, notas de venta y guías de la mercadería que llega.
 *
 * Aquí solo está el modelo y sus validaciones. El ciclo es:
 * - `borrador`: se arma con la foto al lado (bloque 124). Se puede guardar incompleto y editar cuantas veces haga falta.
 * - `aplicado`: al aplicarlo se registra la recepción (ingreso de stock con costo y proveedor) (bloque 125).
 * - `anulado`: un comprobante aplicado que se revierte con movimientos (bloque 125). Nunca se borra.
 *
 * Los chequeos (`purchaseDocChecks`) no impiden guardar un borrador: la pantalla de revisión los muestra en verde o
 * rojo y solo los de nivel `error` impiden aplicar. La foto vive aparte del estado (como las fotos de productos,
 * bloque 112), en `pos-app/purchase-photos/<id>`, con más resolución para poder leer el texto.
 *
 * Dinero en céntimos. En una factura los importes de las líneas suelen ir sin IGV (valor de venta): por eso cada
 * comprobante dice si sus líneas incluyen IGV (`linesIncludeIgv`) y la suma se compara con la base o con el total.
 */
import { productLabel } from './productProfile';
import { isValidRUC } from './customer';
import { isValidDay } from './expiry';
import { cleanIntake, type PurchaseIntake } from './invoiceInbox';
import { IGV_RATE, formatPEN } from './money';
import { roundQty } from './scale';
import type { Cents, Product } from './types';

export type PurchaseDocType = 'factura' | 'boleta' | 'nota_venta' | 'guia';
export type PurchaseDocStatus = 'borrador' | 'aplicado' | 'anulado';
export type PurchaseCondition = 'contado' | 'credito';

export const PURCHASE_DOC_TYPES: { id: PurchaseDocType; label: string }[] = [
  { id: 'factura', label: 'Factura' },
  { id: 'boleta', label: 'Boleta' },
  { id: 'nota_venta', label: 'Nota de venta' },
  { id: 'guia', label: 'Guía de remisión' },
];
export const PURCHASE_STATUS_LABELS: Record<PurchaseDocStatus, string> = { borrador: 'Borrador', aplicado: 'Aplicado', anulado: 'Anulado' };

export const purchaseDocTypeLabel = (t: PurchaseDocType) => PURCHASE_DOC_TYPES.find((x) => x.id === t)?.label ?? t;

/** La guía de remisión solo acompaña la mercadería: no trae montos. */
export const hasAmounts = (t: PurchaseDocType) => t !== 'guia';
/** La nota de venta no es comprobante de SUNAT: el RUC del vendedor es opcional y el número es libre. */
export const rucRequired = (t: PurchaseDocType) => t !== 'nota_venta';

export const SUPPLIER_LEGAL_NAME_MAX = 100;
export const PURCHASE_NOTE_MAX = 200;
export const FREE_NUMBER_MAX = 20;
export const PURCHASE_LINES_MAX = 200;

export interface PurchaseDocLine {
  productId: string;
  quantity: number;
  /** Costo por unidad (o por kg) tal como viene en el comprobante, con o sin IGV según `linesIncludeIgv`. */
  unitCostCents: Cents;
  /**
   * Importe de la línea impreso en el comprobante, si se anotó. Manda en la suma: el costo unitario a veces trae
   * más de dos decimales (S/ 2.5423) y cantidad × costo redondeado no da el importe exacto.
   */
  amountCents?: Cents;
  /** Vencimiento AAAA-MM-DD del lote que llega (bloque 167): al aplicar pasa a la recepción y abre el lote con fecha. */
  expiresOn?: string;
}

export interface PurchaseDoc {
  id: string;
  type: PurchaseDocType;
  /** RUC del proveedor (11 dígitos) o vacío en una nota de venta sin RUC. */
  supplierRuc: string;
  /** Razón social tal como figura en el comprobante. */
  supplierName: string;
  /** Proveedor de la lista (bloque 51), si se eligió. */
  supplierId?: string;
  /** Serie-número normalizado: «F001-123» (sin ceros de más). En una nota de venta, el texto tal cual. */
  number: string;
  /** Fecha de emisión AAAA-MM-DD. Vacía en un borrador recién empezado. */
  issuedOn: string;
  condition: PurchaseCondition;
  /** Vencimiento AAAA-MM-DD, solo a crédito (cuentas por pagar, bloque 127). */
  dueOn?: string;
  baseCents: Cents;
  igvCents: Cents;
  totalCents: Cents;
  linesIncludeIgv: boolean;
  lines: PurchaseDocLine[];
  /** Si tiene foto guardada (la foto está aparte, ver `purchasePhotoKey`). */
  hasPhoto: boolean;
  note?: string;
  status: PurchaseDocStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  /** Lo llena el bloque 125 al aplicar: quién, cuándo y los movimientos de recepción que generó. */
  applied?: { at: string; user: string; movementIds: string[] };
  /** Lo llena el bloque 125 al anular. */
  voided?: { at: string; user: string; reason: string };
  /** Bloque 262: lo que leyó la IA de la foto y qué líneas ya se procesaron (almacén de facturas). */
  intake?: PurchaseIntake;
}

/** Lo que llega de la pantalla: sin estado ni sellos, que pone el repositorio. */
export interface PurchaseDocInput {
  id?: string;
  type: PurchaseDocType;
  supplierRuc?: string;
  supplierName?: string;
  supplierId?: string;
  number?: string;
  issuedOn?: string;
  condition?: PurchaseCondition;
  dueOn?: string;
  baseCents?: Cents;
  igvCents?: Cents;
  totalCents?: Cents;
  linesIncludeIgv?: boolean;
  lines?: PurchaseDocLine[];
  note?: string;
  /** Bloque 262: si no viene, el repositorio conserva la que ya tenía el borrador. */
  intake?: PurchaseIntake;
}

/** Por defecto: en una factura las líneas van sin IGV; en boleta y nota de venta, con IGV. */
export const defaultLinesIncludeIgv = (t: PurchaseDocType) => t !== 'factura';

const SUNAT_NUMBER = /^([A-Z0-9]{4})\s*-\s*0*(\d{1,8})$/;

/**
 * Serie-número de SUNAT: 4 caracteres de serie, guion y hasta 8 dígitos («F001-00000123» → «F001-123»).
 * Devuelve null si no tiene esa forma. Acepta minúsculas y espacios alrededor del guion.
 */
export function normalizeDocNumber(raw: string): string | null {
  const m = raw.trim().toUpperCase().match(SUNAT_NUMBER);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

/** Clave del proveedor para buscar repetidos: el RUC, o el nombre si no hay RUC. */
export function supplierKeyOf(doc: Pick<PurchaseDoc, 'supplierRuc' | 'supplierName'>): string {
  if (doc.supplierRuc) return `ruc:${doc.supplierRuc}`;
  return `nombre:${doc.supplierName.trim().toLocaleLowerCase('es').replace(/\s+/g, ' ')}`;
}

const isCents = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * Limpia lo que llega de la pantalla y revisa solo la forma (tipos, montos enteros no negativos, fechas válidas si
 * vienen, líneas con cantidad positiva). Lo que falta queda vacío: un borrador se puede guardar a medias.
 */
export function cleanPurchaseDoc(input: PurchaseDocInput): { error: string } | { doc: Omit<PurchaseDoc, 'id' | 'hasPhoto' | 'status' | 'createdAt' | 'createdBy' | 'updatedAt'> } {
  if (!PURCHASE_DOC_TYPES.some((t) => t.id === input.type)) return { error: 'Tipo de comprobante desconocido' };
  const supplierRuc = (input.supplierRuc ?? '').replace(/\s+/g, '');
  if (supplierRuc && !/^\d{11}$/.test(supplierRuc)) return { error: 'El RUC tiene 11 dígitos' };
  const supplierName = (input.supplierName ?? '').trim().replace(/\s+/g, ' ');
  if (supplierName.length > SUPPLIER_LEGAL_NAME_MAX) return { error: `La razón social puede tener hasta ${SUPPLIER_LEGAL_NAME_MAX} caracteres` };
  const rawNumber = (input.number ?? '').trim().replace(/\s+/g, ' ');
  let number = rawNumber;
  if (rawNumber && input.type !== 'nota_venta') number = normalizeDocNumber(rawNumber) ?? rawNumber.toUpperCase();
  if (number.length > FREE_NUMBER_MAX) return { error: `El número puede tener hasta ${FREE_NUMBER_MAX} caracteres` };
  const issuedOn = (input.issuedOn ?? '').trim();
  if (issuedOn && !isValidDay(issuedOn)) return { error: 'Fecha de emisión inválida' };
  const condition: PurchaseCondition = input.condition ?? 'contado';
  if (condition !== 'contado' && condition !== 'credito') return { error: 'Condición de pago desconocida' };
  const dueOn = condition === 'credito' ? (input.dueOn ?? '').trim() || undefined : undefined;
  if (dueOn && !isValidDay(dueOn)) return { error: 'Fecha de vencimiento inválida' };
  const baseCents = input.baseCents ?? 0;
  const igvCents = input.igvCents ?? 0;
  const totalCents = input.totalCents ?? 0;
  if (![baseCents, igvCents, totalCents].every(isCents)) return { error: 'Los montos deben ser cero o más, en céntimos' };
  const lines: PurchaseDocLine[] = [];
  for (const l of input.lines ?? []) {
    if (!l || typeof l.productId !== 'string' || !l.productId) return { error: 'Cada línea necesita un producto' };
    if (typeof l.quantity !== 'number' || !Number.isFinite(l.quantity) || l.quantity <= 0) return { error: 'La cantidad de cada línea debe ser mayor que cero' };
    if (!isCents(l.unitCostCents)) return { error: 'El costo unitario debe ser cero o más, en céntimos' };
    if (l.amountCents != null && !isCents(l.amountCents)) return { error: 'El importe de la línea debe ser cero o más, en céntimos' };
    if (l.expiresOn != null && l.expiresOn !== '' && !isValidDay(l.expiresOn)) return { error: 'Fecha de vencimiento inválida' };
    lines.push({
      productId: l.productId, quantity: roundQty(l.quantity), unitCostCents: l.unitCostCents,
      ...(l.amountCents != null ? { amountCents: l.amountCents } : {}),
      ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}),
    });
  }
  if (lines.length > PURCHASE_LINES_MAX) return { error: `Un comprobante puede tener hasta ${PURCHASE_LINES_MAX} líneas` };
  const note = input.note?.trim() || undefined;
  if (note && note.length > PURCHASE_NOTE_MAX) return { error: `La nota puede tener hasta ${PURCHASE_NOTE_MAX} caracteres` };
  const supplierId = input.supplierId?.trim() || undefined;
  let intake: PurchaseIntake | undefined;
  if (input.intake !== undefined) {
    const c = cleanIntake(input.intake);
    if (!c) return { error: 'La lectura guardada de la factura no tiene la forma esperada' };
    intake = c;
  }
  return {
    doc: {
      type: input.type,
      supplierRuc,
      supplierName,
      ...(supplierId ? { supplierId } : {}),
      number,
      issuedOn,
      condition,
      ...(dueOn ? { dueOn } : {}),
      baseCents,
      igvCents,
      totalCents,
      linesIncludeIgv: input.linesIncludeIgv ?? defaultLinesIncludeIgv(input.type),
      lines,
      ...(note ? { note } : {}),
      ...(intake ? { intake } : {}),
    },
  };
}

/** Importe de una línea: el impreso si se anotó; si no, cantidad × costo, redondeado al céntimo. */
export const lineAmount = (l: PurchaseDocLine): Cents => l.amountCents ?? Math.round(l.quantity * l.unitCostCents);

export const linesSum = (lines: PurchaseDocLine[]): Cents => lines.reduce((a, l) => a + lineAmount(l), 0);

/** IGV esperado de una base (18 %), redondeado al céntimo. */
export const expectedIgv = (baseCents: Cents): Cents => Math.round(baseCents * IGV_RATE);

/**
 * Costo por unidad con IGV, para comparar con el costo del producto (bloque 125 ofrecerá actualizarlo).
 * Usa el importe de la línea si existe, para no perder los decimales del costo unitario.
 */
export function unitCostWithIgv(l: PurchaseDocLine, linesIncludeIgv: boolean): Cents {
  const unit = l.amountCents != null ? l.amountCents / l.quantity : l.unitCostCents;
  return Math.round(linesIncludeIgv ? unit : unit * (1 + IGV_RATE));
}

export type CheckLevel = 'error' | 'aviso';

export interface PurchaseDocCheck {
  id: string;
  ok: boolean;
  /** `error` impide aplicar; `aviso` solo pide mirar. */
  level: CheckLevel;
  message: string;
}

export interface CheckContext {
  products: Product[];
  /** Los demás comprobantes, para el serie-número repetido (se ignoran el mismo y los anulados). */
  docs: PurchaseDoc[];
  /** Hoy en Lima (AAAA-MM-DD), para no aceptar fechas futuras. */
  today: string;
}

/** Diferencia aceptada entre base + IGV y el total: 1 céntimo, por redondeo. */
export const TOTAL_TOLERANCE_CENTS = 1;

/**
 * Todos los chequeos del comprobante, en el orden en que se muestran. Cada uno dice si pasó (verde) o no (rojo,
 * o ámbar si es un aviso). Los que no aplican a ese tipo de comprobante no aparecen.
 */
export function purchaseDocChecks(doc: PurchaseDoc, ctx: CheckContext): PurchaseDocCheck[] {
  const out: PurchaseDocCheck[] = [];
  const add = (id: string, ok: boolean, level: CheckLevel, message: string) => out.push({ id, ok, level, message });

  // Proveedor
  if (doc.supplierRuc || rucRequired(doc.type)) {
    const ok = isValidRUC(doc.supplierRuc);
    add('ruc', ok, 'error', ok ? `RUC ${doc.supplierRuc} válido` : doc.supplierRuc ? `RUC ${doc.supplierRuc} inválido (revisa los 11 dígitos)` : 'Falta el RUC del proveedor');
  }
  add('proveedor', !!doc.supplierName, 'error', doc.supplierName ? `Proveedor: ${doc.supplierName}` : 'Falta la razón social del proveedor');

  // Serie-número
  if (!doc.number) add('numero', false, 'error', doc.type === 'nota_venta' ? 'Falta el número de la nota de venta' : 'Falta la serie y el número (ej. F001-123)');
  else if (doc.type !== 'nota_venta' && !normalizeDocNumber(doc.number)) add('numero', false, 'error', `«${doc.number}» no es una serie-número válida (ej. F001-123)`);
  else {
    add('numero', true, 'error', `Número ${doc.number}`);
    const first = doc.number[0];
    const expected = doc.type === 'factura' ? 'F' : doc.type === 'boleta' ? 'B' : doc.type === 'guia' ? 'T' : null;
    // Las series de papel empiezan con un número (0001-…): esas no se revisan.
    if (expected && /[A-Z]/.test(first)) {
      const ok = first === expected;
      add('serie', ok, 'aviso', ok ? `La serie corresponde a ${purchaseDocTypeLabel(doc.type).toLowerCase()}` : `Una ${purchaseDocTypeLabel(doc.type).toLowerCase()} electrónica suele tener serie que empieza con ${expected}: ¿es otro tipo de comprobante?`);
    }
  }
  if (doc.number) {
    const key = supplierKeyOf(doc);
    const twin = ctx.docs.find((d) => d.id !== doc.id && d.status !== 'anulado' && d.number === doc.number && supplierKeyOf(d) === key);
    add('repetido', !twin, 'error', twin ? `Ya está registrado: ${purchaseDocTypeLabel(twin.type)} ${twin.number} de este proveedor (${PURCHASE_STATUS_LABELS[twin.status].toLowerCase()})` : 'No está registrado antes');
  }

  // Fechas
  if (!doc.issuedOn) add('fecha', false, 'error', 'Falta la fecha de emisión');
  else add('fecha', doc.issuedOn <= ctx.today, 'error', doc.issuedOn <= ctx.today ? `Emitido el ${dayLabel(doc.issuedOn)}` : `La fecha ${dayLabel(doc.issuedOn)} es posterior a hoy`);
  if (doc.condition === 'credito') {
    if (!doc.dueOn) add('vencimiento', false, 'error', 'A crédito: falta la fecha de vencimiento');
    else {
      const ok = !doc.issuedOn || doc.dueOn >= doc.issuedOn;
      add('vencimiento', ok, 'error', ok ? `A crédito, vence el ${dayLabel(doc.dueOn)}` : 'El vencimiento es anterior a la emisión');
    }
  }

  // Montos
  if (hasAmounts(doc.type)) {
    add('total', doc.totalCents > 0, 'error', doc.totalCents > 0 ? `Total ${formatPEN(doc.totalCents)}` : 'Falta el total');
    const diff = doc.baseCents + doc.igvCents - doc.totalCents;
    const sumOk = Math.abs(diff) <= TOTAL_TOLERANCE_CENTS;
    add('suma', sumOk, 'error', sumOk ? `Base ${formatPEN(doc.baseCents)} + IGV ${formatPEN(doc.igvCents)} = total` : `Base ${formatPEN(doc.baseCents)} + IGV ${formatPEN(doc.igvCents)} = ${formatPEN(doc.baseCents + doc.igvCents)}, no ${formatPEN(doc.totalCents)}`);
    if (doc.igvCents > 0 || doc.type === 'factura') {
      const exp = expectedIgv(doc.baseCents);
      const ok = Math.abs(doc.igvCents - exp) <= TOTAL_TOLERANCE_CENTS;
      add('igv', ok, 'aviso', ok ? 'El IGV es el 18 % de la base' : doc.igvCents === 0 ? 'Factura sin IGV: ¿productos exonerados?' : `El 18 % de la base sería ${formatPEN(exp)}, no ${formatPEN(doc.igvCents)} (¿hay productos exonerados?)`);
    }
  }

  // Líneas
  if (!doc.lines.length) add('lineas', false, 'error', 'Agrega al menos una línea (producto y cantidad)');
  else {
    const byId = new Map(ctx.products.map((p) => [p.id, p]));
    const missing = doc.lines.filter((l) => !byId.has(l.productId)).length;
    const combos = doc.lines.filter((l) => byId.get(l.productId)?.combo?.length).map((l) => byId.get(l.productId)!.name);
    const halfUnits = doc.lines.filter((l) => byId.get(l.productId)?.unit === 'und' && !Number.isInteger(l.quantity)).map((l) => byId.get(l.productId)!.name);
    const problems: string[] = [];
    if (missing) problems.push(missing === 1 ? 'una línea tiene un producto que ya no existe' : `${missing} líneas tienen productos que ya no existen`);
    if (combos.length) problems.push(`${combos.join(', ')}: un combo no recibe stock (registra sus partes)`);
    if (halfUnits.length) problems.push(`${halfUnits.join(', ')}: se vende por unidad, la cantidad va sin decimales`);
    add('productos', !problems.length, 'error', problems.length ? cap(problems.join('; ')) : `${doc.lines.length} ${doc.lines.length === 1 ? 'línea' : 'líneas'} con productos del catálogo`);
    if (hasAmounts(doc.type)) {
      const sum = linesSum(doc.lines);
      const target = doc.linesIncludeIgv ? doc.totalCents : doc.baseCents;
      const what = doc.linesIncludeIgv ? 'el total' : 'la base (sin IGV)';
      const ok = Math.abs(sum - target) <= TOTAL_TOLERANCE_CENTS;
      add('lineas', ok, 'error', ok ? `Las líneas suman ${formatPEN(sum)}, igual que ${what}` : `Las líneas suman ${formatPEN(sum)} y ${what} es ${formatPEN(target)} (diferencia ${formatPEN(Math.abs(sum - target))})`);
      const odd = doc.lines.filter((l) => l.amountCents != null && Math.abs(l.amountCents - l.quantity * l.unitCostCents) > Math.max(1, Math.ceil(l.quantity / 2)));
      if (odd.length) add('importes', false, 'aviso', `${odd.length === 1 ? 'Una línea' : `${odd.length} líneas`}: cantidad × costo unitario no da el importe anotado`);
    }
  }
  return out;
}

/** El primer chequeo que impide aplicar, o null si se puede aplicar. */
export function purchaseDocProblem(doc: PurchaseDoc, ctx: CheckContext): string | null {
  return purchaseDocChecks(doc, ctx).find((c) => !c.ok && c.level === 'error')?.message ?? null;
}

// ——— Aplicar y anular (bloque 125) ———

/** Documento que queda en la recepción y el kardex: «Factura F001-123». */
export function purchaseDocReference(doc: Pick<PurchaseDoc, 'type' | 'number'>): string {
  return `${purchaseDocTypeLabel(doc.type)} ${doc.number || '(sin número)'}`;
}

export interface CostOffer {
  productId: string;
  name: string;
  /** Costo actual del producto (con IGV), o null si no tiene. */
  currentCents: Cents | null;
  /** Costo por unidad con IGV según el comprobante. */
  newCents: Cents;
  /** Si cambia el costo del producto (los que no cambian no se ofrecen marcados). */
  changed: boolean;
}

/**
 * Costos que el comprobante ofrece actualizar, uno por producto (si el producto viene en varias líneas, el promedio
 * ponderado). El costo del producto va con IGV (`unitCostWithIgv`). La guía no trae montos y las líneas a costo 0
 * (bonificaciones) no se ofrecen solas: sus unidades bajan el costo de la línea pagada del mismo producto (bloque 254).
 */
export function costUpdateOffers(doc: Pick<PurchaseDoc, 'type' | 'lines' | 'linesIncludeIgv'>, products: Product[]): CostOffer[] {
  if (!hasAmounts(doc.type)) return [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const acc = new Map<string, { qty: number; cents: number }>();
  const free = new Map<string, number>();
  for (const l of doc.lines) {
    if (!byId.has(l.productId) || l.quantity <= 0) continue;
    if (l.unitCostCents === 0 && !l.amountCents) {
      free.set(l.productId, (free.get(l.productId) ?? 0) + l.quantity);
      continue;
    }
    const a = acc.get(l.productId) ?? { qty: 0, cents: 0 };
    a.qty += l.quantity;
    a.cents += unitCostWithIgv(l, doc.linesIncludeIgv) * l.quantity;
    acc.set(l.productId, a);
  }
  // Bloque 254: la bonificación (línea a S/ 0 del mismo producto) baja el costo por unidad, como en Precios › Costos.
  for (const [id, qty] of free) {
    const a = acc.get(id);
    if (a) a.qty += qty;
  }
  return [...acc].map(([productId, a]) => {
    const p = byId.get(productId)!;
    const newCents = Math.round(a.cents / a.qty);
    const currentCents = p.costCents ?? null;
    return { productId, name: productLabel(p), currentCents, newCents, changed: currentCents !== newCents };
  });
}

/** Texto de la bitácora para un costo actualizado: «Costo de Arroz: S/ 3.50 → S/ 3.80». */
export function costChangeText(o: Pick<CostOffer, 'name' | 'currentCents' | 'newCents'>): string {
  return `Costo de ${o.name}: ${o.currentCents == null ? 'sin costo' : formatPEN(o.currentCents)} → ${formatPEN(o.newCents)}`;
}

export const VOID_REASON_MAX = 200;

/** Por qué no se puede anular, o null. Solo se anula un comprobante aplicado y con motivo. */
export function voidPurchaseProblem(doc: Pick<PurchaseDoc, 'status'>, reason: string): string | null {
  if (doc.status === 'borrador') return 'Un borrador no se anula: se descarta';
  if (doc.status === 'anulado') return 'Este comprobante ya está anulado';
  const r = reason.trim();
  if (!r) return 'Indica el motivo de la anulación';
  if (r.length > VOID_REASON_MAX) return `El motivo puede tener hasta ${VOID_REASON_MAX} caracteres`;
  return null;
}

/** Nota de los ajustes que revierten un comprobante anulado: «Anulación de Factura F001-123 · mal registrado». */
export function purchaseVoidNote(doc: Pick<PurchaseDoc, 'type' | 'number'>, reason: string): string {
  return `Anulación de ${purchaseDocReference(doc)} · ${reason.trim()}`;
}

const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Texto corto para la bitácora y las listas: «Factura F001-123 de Distribuidora SAC por S/ 118.00». */
export function purchaseDocText(doc: Pick<PurchaseDoc, 'type' | 'number' | 'supplierName' | 'totalCents'>): string {
  const parts = [purchaseDocTypeLabel(doc.type), doc.number || '(sin número)'];
  if (doc.supplierName) parts.push(`de ${doc.supplierName}`);
  if (hasAmounts(doc.type) && doc.totalCents > 0) parts.push(`por ${formatPEN(doc.totalCents)}`);
  return parts.join(' ');
}

/**
 * Comprobantes guardados con datos raros (respaldo viejo o editado a mano): se quedan solo los que tienen forma de
 * comprobante, y se completan los campos que falten.
 */
export function normalizePurchaseDocs(raw: unknown): PurchaseDoc[] {
  if (!Array.isArray(raw)) return [];
  const out: PurchaseDoc[] = [];
  for (const x of raw as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string') continue;
    const r = cleanPurchaseDoc(x as unknown as PurchaseDocInput);
    if ('error' in r) continue;
    const status: PurchaseDocStatus = x.status === 'aplicado' || x.status === 'anulado' ? x.status : 'borrador';
    const createdAt = typeof x.createdAt === 'string' ? x.createdAt : '';
    out.push({
      ...r.doc,
      id: x.id,
      hasPhoto: x.hasPhoto === true,
      status,
      createdAt,
      createdBy: typeof x.createdBy === 'string' ? x.createdBy : '',
      updatedAt: typeof x.updatedAt === 'string' ? x.updatedAt : createdAt,
      ...(x.applied && typeof x.applied === 'object' ? { applied: x.applied as PurchaseDoc['applied'] } : {}),
      ...(x.voided && typeof x.voided === 'object' ? { voided: x.voided as PurchaseDoc['voided'] } : {}),
    });
  }
  return out;
}

// ——— Foto del comprobante ———

/** Clave de la foto de un comprobante: `pos-app/purchase-photos/<id>`, fuera del estado. */
export const PURCHASE_PHOTO_PREFIX = 'pos-app/purchase-photos/';
export const purchasePhotoKey = (docId: string) => PURCHASE_PHOTO_PREFIX + docId;
/** Más grande que la de un producto (512 px): hay que poder leer letras pequeñas. */
export const PURCHASE_PHOTO_MAX_PX = 1600;
/**
 * Bloque 257: la copia que va a la IA es más chica que la guardada (que sigue en 1600 px para acercarla): 1280 px en
 * JPG al 80 % se lee igual de bien y gasta menos (~1600 tokens por foto en Fireworks, medido con 13 facturas reales).
 */
export const AI_IMAGE_MAX_PX = 1280;
export const AI_IMAGE_QUALITY = 0.8;
/** ¿Hace falta achicarla antes de mandarla? Solo si pasa de 1280 px o no es JPG. */
export function needsAiShrink(width: number, height: number, mime: string): boolean {
  return Math.max(width, height) > AI_IMAGE_MAX_PX || mime !== 'image/jpeg';
}
/** Tope del data URL guardado (un JPG de 1600 px suele quedar entre 200 y 600 mil caracteres). */
export const MAX_PURCHASE_PHOTO_CHARS = 1_500_000;

/** Solo se guardan imágenes ya reducidas por la app, en base64 y bajo el tope. */
export function normalizePurchasePhoto(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length > MAX_PURCHASE_PHOTO_CHARS) return null;
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(raw)) return null;
  return raw;
}

/**
 * Fotos de comprobantes que vienen en un respaldo (bloque 124): solo las válidas y de comprobantes que existen en ese
 * respaldo. Lo demás se descarta sin romper la restauración.
 */
export function cleanBackupPurchasePhotos(raw: unknown, docIds: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const ids = new Set(docIds);
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const photo = normalizePurchasePhoto(v);
    if (photo && ids.has(id)) out[id] = photo;
  }
  return out;
}
