/**
 * Armado del borrador de un comprobante de compra (bloque 124), puro para poder probarlo sin pantalla.
 *
 * La pantalla (Cuentas › Comprobantes) trabaja con un formulario de textos tal como se escriben («118.00»,
 * «2,5»); aquí se pasa a `PurchaseDocInput` (céntimos y números) para guardarlo con `savePurchaseDraft`. Un borrador
 * puede ir a medias: un campo vacío queda vacío o en cero. Lo que está mal escrito (un monto con letras, una
 * cantidad en cero) sí se avisa, con el número de línea, para no guardar un dato equivocado sin darse cuenta.
 */
import { productLabel } from './productProfile';
import { IGV_RATE, parsePEN } from './money';
import { defaultLinesIncludeIgv, type PurchaseCondition, type PurchaseDoc, type PurchaseDocInput, type PurchaseDocLine, type PurchaseDocType } from './purchaseDocs';
import { roundQty } from './scale';
import { isValidDay } from './expiry';
import type { Cents, Product, Unit } from './types';

export interface PurchaseFormLine {
  productId: string;
  /** Nombre para mostrar (el del catálogo al agregarla). */
  name: string;
  unit: Unit;
  quantity: string;
  /** Costo unitario como viene en el comprobante; admite hasta 4 decimales (S/ 2.5423). */
  unitCost: string;
  /** Importe impreso de la línea (opcional). */
  amount: string;
  /** Vencimiento AAAA-MM-DD del lote (opcional, bloque 167). */
  expiresOn?: string;
}

export interface PurchaseForm {
  id?: string;
  type: PurchaseDocType;
  supplierRuc: string;
  supplierName: string;
  supplierId?: string;
  number: string;
  issuedOn: string;
  condition: PurchaseCondition;
  dueOn: string;
  base: string;
  igv: string;
  total: string;
  linesIncludeIgv: boolean;
  lines: PurchaseFormLine[];
  note: string;
}

/** Un comprobante nuevo: factura de hoy, al contado, sin líneas. */
export function emptyPurchaseForm(today: string, type: PurchaseDocType = 'factura'): PurchaseForm {
  return {
    type,
    supplierRuc: '',
    supplierName: '',
    number: '',
    issuedOn: today,
    condition: 'contado',
    dueOn: '',
    base: '',
    igv: '',
    total: '',
    linesIncludeIgv: defaultLinesIncludeIgv(type),
    lines: [],
    note: '',
  };
}

/** Céntimos a texto para el campo («1180» → «11.80»); 0 queda vacío para no ensuciar un borrador nuevo. */
export const centsText = (c: Cents | undefined, keepZero = false): string => (c == null || (c === 0 && !keepZero) ? '' : (c / 100).toFixed(2));

/** Costo unitario: hasta 4 decimales, en céntimos con fracción (S/ 2.5423 → 254.23). Null si no es un monto. */
export function parseUnitCost(input: string): number | null {
  const clean = input.trim().replace(/^S\/\s*/i, '').replace(',', '.');
  if (!/^\d+(\.\d{0,4})?$/.test(clean)) return null;
  return Math.round(parseFloat(clean) * 10000) / 100;
}

/** Cantidad con coma o punto; null si no es un número mayor que cero. */
export function parseQuantity(input: string): number | null {
  const clean = input.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const n = Number(clean);
  return n > 0 ? roundQty(n) : null;
}

/** Abre un borrador guardado en el formulario (los productos dan el nombre y la unidad de cada línea). */
export function formFromDoc(doc: PurchaseDoc, products: Product[]): PurchaseForm {
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    id: doc.id,
    type: doc.type,
    supplierRuc: doc.supplierRuc,
    supplierName: doc.supplierName,
    ...(doc.supplierId ? { supplierId: doc.supplierId } : {}),
    number: doc.number,
    issuedOn: doc.issuedOn,
    condition: doc.condition,
    dueOn: doc.dueOn ?? '',
    base: centsText(doc.baseCents),
    igv: centsText(doc.igvCents),
    total: centsText(doc.totalCents),
    linesIncludeIgv: doc.linesIncludeIgv,
    lines: doc.lines.map((l) => {
      const p = byId.get(l.productId);
      return {
        productId: l.productId,
        name: p ? productLabel(p) : '(producto que ya no existe)',
        unit: p?.unit ?? 'und',
        quantity: String(l.quantity),
        unitCost: centsText(l.unitCostCents, true),
        amount: centsText(l.amountCents, true),
        ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}),
      };
    }),
    note: doc.note ?? '',
  };
}

/**
 * Costo sugerido al agregar un producto: su costo del catálogo (con IGV), sin IGV si las líneas del comprobante van
 * sin IGV (factura). Vacío si el producto no tiene costo.
 */
export function suggestedUnitCost(p: Pick<Product, 'costCents'>, linesIncludeIgv: boolean): string {
  if (!p.costCents) return '';
  return centsText(linesIncludeIgv ? p.costCents : Math.round(p.costCents / (1 + IGV_RATE)), true);
}

/**
 * Agrega un producto escaneado o buscado. Si ya está en el comprobante suma la cantidad a esa línea (al escanear
 * diez cajas iguales queda una sola línea); si no, agrega una línea al final con el costo sugerido.
 */
export function addProductLine(form: PurchaseForm, p: Product, qty = 1): PurchaseForm {
  const i = form.lines.findIndex((l) => l.productId === p.id);
  if (i >= 0) {
    const lines = form.lines.slice();
    const prev = parseQuantity(lines[i].quantity) ?? 0;
    lines[i] = { ...lines[i], quantity: String(roundQty(prev + qty)) };
    return { ...form, lines };
  }
  const line: PurchaseFormLine = { productId: p.id, name: productLabel(p), unit: p.unit, quantity: String(qty), unitCost: suggestedUnitCost(p, form.linesIncludeIgv), amount: '' };
  return { ...form, lines: [...form.lines, line] };
}

export function updateLine(form: PurchaseForm, index: number, patch: Partial<Pick<PurchaseFormLine, 'quantity' | 'unitCost' | 'amount' | 'expiresOn'>>): PurchaseForm {
  if (!form.lines[index]) return form;
  const lines = form.lines.slice();
  lines[index] = { ...lines[index], ...patch };
  return { ...form, lines };
}

export function removeLine(form: PurchaseForm, index: number): PurchaseForm {
  return { ...form, lines: form.lines.filter((_, i) => i !== index) };
}

/** Cambiar el tipo pone las líneas con o sin IGV según el tipo (factura sin IGV; boleta y nota de venta con IGV). */
export function setDocType(form: PurchaseForm, type: PurchaseDocType): PurchaseForm {
  return { ...form, type, linesIncludeIgv: defaultLinesIncludeIgv(type) };
}

/**
 * Completa los montos que faltan a partir de los que hay: con la base calcula el IGV (18 %) y el total; con solo el
 * total, separa base e IGV; con base e IGV, el total. Nunca cambia un monto ya escrito.
 */
export function completeAmounts(form: PurchaseForm): PurchaseForm {
  const base = form.base.trim() ? parsePEN(form.base) : null;
  const igv = form.igv.trim() ? parsePEN(form.igv) : null;
  const total = form.total.trim() ? parsePEN(form.total) : null;
  if (base != null && total == null) {
    const tax = igv ?? Math.round(base * IGV_RATE);
    return { ...form, igv: igv != null ? form.igv : centsText(tax, true), total: centsText(base + tax, true) };
  }
  if (base != null && total != null && igv == null) return { ...form, igv: centsText(Math.max(0, total - base), true) };
  if (base == null && total != null) {
    const b = igv != null ? Math.max(0, total - igv) : Math.round(total / (1 + IGV_RATE));
    return { ...form, base: centsText(b, true), igv: centsText(total - b, true) };
  }
  return form;
}

/**
 * El formulario como `PurchaseDocInput` listo para `savePurchaseDraft`. Los montos vacíos van en 0; un monto,
 * cantidad o costo mal escrito devuelve el error (con la línea). Si el costo unitario trae más de 2 decimales y no
 * se anotó el importe, el importe se calcula (cantidad × costo, al céntimo) para no perder los decimales.
 */
export function buildPurchaseDraft(form: PurchaseForm): { input: PurchaseDocInput } | { error: string } {
  const money = (label: string, v: string): Cents | { error: string } => {
    if (!v.trim()) return 0;
    const c = parsePEN(v);
    return c == null ? { error: `${label}: «${v.trim()}» no es un monto (ej. 118.00)` } : c;
  };
  const base = money('Base', form.base);
  if (typeof base !== 'number') return base;
  const igv = money('IGV', form.igv);
  if (typeof igv !== 'number') return igv;
  const total = money('Total', form.total);
  if (typeof total !== 'number') return total;

  const lines: PurchaseDocLine[] = [];
  for (const [i, l] of form.lines.entries()) {
    const n = `Línea ${i + 1} (${l.name})`;
    const quantity = parseQuantity(l.quantity);
    if (quantity == null) return { error: `${n}: la cantidad debe ser un número mayor que cero` };
    const cost = l.unitCost.trim() ? parseUnitCost(l.unitCost) : 0;
    if (cost == null) return { error: `${n}: el costo «${l.unitCost.trim()}» no es un monto (hasta 4 decimales)` };
    let amountCents: Cents | undefined;
    if (l.amount.trim()) {
      const a = parsePEN(l.amount);
      if (a == null) return { error: `${n}: el importe «${l.amount.trim()}» no es un monto (ej. 25.40)` };
      amountCents = a;
    } else if (!Number.isInteger(cost)) {
      amountCents = Math.round(quantity * cost);
    }
    const expiresOn = (l.expiresOn ?? '').trim();
    if (expiresOn && !isValidDay(expiresOn)) return { error: `${n}: la fecha de vencimiento «${expiresOn}» no es válida` };
    lines.push({ productId: l.productId, quantity, unitCostCents: Math.round(cost), ...(amountCents != null ? { amountCents } : {}), ...(expiresOn ? { expiresOn } : {}) });
  }

  const input: PurchaseDocInput = {
    ...(form.id ? { id: form.id } : {}),
    type: form.type,
    supplierRuc: form.supplierRuc,
    supplierName: form.supplierName,
    ...(form.supplierId ? { supplierId: form.supplierId } : {}),
    number: form.number,
    issuedOn: form.issuedOn,
    condition: form.condition,
    ...(form.condition === 'credito' && form.dueOn ? { dueOn: form.dueOn } : {}),
    baseCents: base,
    igvCents: igv,
    totalCents: total,
    linesIncludeIgv: form.linesIncludeIgv,
    lines,
    ...(form.note.trim() ? { note: form.note } : {}),
  };
  return { input };
}
