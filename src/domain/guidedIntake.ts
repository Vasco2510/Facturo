/**
 * Bloque 258: pasar la factura leída al inventario producto por producto, campo por campo.
 *
 * Por cada línea de la factura se muestran: lo leído, y luego cada dato que necesita el inventario con lo que propone
 * la IA (producto, unidades por caja, unidades que llegan, costo por unidad). La persona confirma (check verde) o
 * corrige (lápiz) cada uno, avanzando o volviendo con flechas; al final ve el resumen y lo registra en el pedido.
 * Las reglas que ya interpretan la factura están en `invoiceCosts.ts` («0.15» = 0 cajas y 15 unidades, «CAX30» = 30
 * por caja, bonificaciones); aquí solo se arma el paso a paso y se recalcula lo que depende de lo corregido.
 *
 * Lógica pura: la pantalla es `components/almacen/GuidedIntake.tsx`.
 */
import type { Cents } from './types';
import { formatPEN, parsePEN } from './money';
import type { Product } from './types';
import { PACK_SOURCE_LABEL, unitCosts, type InvoiceRead, type UnitCostLine } from './invoiceCosts';
import type { SupplierCodes } from './productMatch';
import type { PurchaseFormLine } from './purchaseDraft';
import { productLabel } from './productProfile';
import { readSupplier, rememberedProduct, type IntakeDone, type IntakeMemory } from './invoiceInbox';
import { suggestProducts, type ProductSuggestion } from './invoiceSuggest';

export type GuidedFieldId = 'producto' | 'unidades_caja' | 'cantidad' | 'costo';
export const GUIDED_FIELDS: readonly GuidedFieldId[] = ['producto', 'unidades_caja', 'cantidad', 'costo'];
export const GUIDED_FIELD_LABELS: Record<GuidedFieldId, string> = {
  producto: 'Producto de tu catálogo',
  unidades_caja: 'Unidades por caja o paquete',
  cantidad: 'Unidades que llegan',
  costo: 'Costo por unidad (con IGV)',
};
/** Productos que se muestran a la vez (pedido de V45C0: «2 productos a la vez»). */
export const GUIDED_PAGE_SIZE = 2;

export type FieldStatus = 'sugerido' | 'confirmado' | 'editado';

export interface GuidedField {
  id: GuidedFieldId;
  /** Valor como texto editable: id del producto, número de unidades o soles («2.50»). */
  value: string;
  /** Lo que propuso la IA (o las reglas), para mostrarlo aunque se haya corregido. */
  suggested: string;
  /** Por qué se propone eso («"0.15" se leyó como 0 cajas y 15 unidades», «de la descripción»). */
  note?: string;
  status: FieldStatus;
}

export interface GuidedItem {
  /** Posición de la línea en la factura. */
  index: number;
  /** Lo leído tal cual: descripción, cantidad, unidad e importe. */
  read: { description: string; quantity: string; unit: string; amount: string };
  free: boolean;
  /** Para recalcular: paquetes, sueltas y bonificación leídos, y el importe con IGV. */
  packs: number;
  loose: number;
  freeQty: number;
  withIgvCents: Cents | null;
  fields: GuidedField[];
  /** 0..3 = el campo que se revisa; 4 = el resumen. */
  step: number;
  state: 'revisando' | 'registrado' | 'omitido';
  warnings: string[];
  /** Bloque 262: hasta 3 productos que se parecen a la línea (para elegir con un toque). */
  suggestions: ProductSuggestion[];
}

const SUMMARY_STEP = GUIDED_FIELDS.length;
const num = (v: string) => Number(v.replace(',', '.'));
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const solesText = (cents: number) => (cents / 100).toFixed(2);

function unitCostOf(withIgvCents: Cents | null, units: number, free: boolean): string {
  if (free) return '0.00';
  if (withIgvCents == null || !(units > 0)) return '';
  return solesText(Math.round(withIgvCents / units));
}

function itemFromLine(l: UnitCostLine, inv: InvoiceRead): GuidedItem {
  const raw = inv.lines[l.index];
  const quantityNote = l.warnings.find((w) => w.includes('se leyó como'));
  const units = round3(l.totalUnits);
  const fields: GuidedField[] = [
    { id: 'producto', value: l.productId ?? '', suggested: l.productId ?? '', note: l.productId ? l.matchReason : 'No se encontró en tu catálogo: búscalo con el lápiz u omite la línea', status: 'sugerido' },
    { id: 'unidades_caja', value: String(l.pack.units), suggested: String(l.pack.units), note: l.pack.warning ?? PACK_SOURCE_LABEL[l.pack.source], status: 'sugerido' },
    {
      id: 'cantidad',
      value: String(units),
      suggested: String(units),
      note: quantityNote ?? countNote(l.packs, l.looseUnits, l.freeQty, l.pack.units),
      status: 'sugerido',
    },
    { id: 'costo', value: unitCostOf(l.withIgvCents, units, l.free), suggested: unitCostOf(l.withIgvCents, units, l.free), note: l.free ? 'Bonificación: entra gratis' : l.withIgvCents == null ? 'La línea no trae importe: escríbelo' : `Importe con IGV ${formatPEN(l.withIgvCents)} ÷ ${units} unidades`, status: 'sugerido' },
  ];
  return {
    index: l.index,
    read: {
      description: l.description,
      quantity: raw?.quantityText ?? String(l.quantity),
      unit: l.unitLabel ?? '',
      amount: l.netCents == null ? '' : formatPEN(l.netCents),
    },
    free: l.free,
    packs: l.packs,
    loose: l.looseUnits,
    freeQty: l.freeQty,
    withIgvCents: l.withIgvCents,
    fields,
    step: 0,
    state: 'revisando',
    warnings: l.warnings.filter((w) => w !== quantityNote),
    suggestions: [],
  };
}

function countNote(packs: number, loose: number, freeQty: number, pack: number): string {
  const parts = [`${packs} × ${pack}`];
  if (freeQty) parts.push(`${freeQty} × ${pack} de bonificación`);
  if (loose) parts.push(`${loose} sueltas`);
  return pack === 1 && !freeQty && !loose ? `${packs} unidades` : `${parts.join(' + ')}`;
}

/**
 * La factura leída → un producto por línea, listo para revisar campo por campo. Bloque 262: si las reglas no unieron
 * la línea, se propone el producto que se eligió antes para esa descripción (`memory`), y cada línea trae sus
 * sugerencias (`suggestProducts`).
 */
export function guidedItems(inv: InvoiceRead, products: Product[], opts: { supplierCodes?: SupplierCodes; memory?: IntakeMemory } = {}): GuidedItem[] {
  const supplier = readSupplier(inv);
  const ids = new Set(products.map((p) => p.id));
  return unitCosts(inv, products, opts).lines.map((l) => {
    let item = itemFromLine(l, inv);
    const raw = inv.lines[l.index];
    if (!l.productId && opts.memory) {
      const r = rememberedProduct(opts.memory, supplier, l.description);
      if (r && ids.has(r.productId)) {
        const note = r.sameSupplier ? 'Lo elegiste antes para esta descripción de este proveedor' : 'Lo elegiste antes para esta descripción';
        item = rederive(withField(item, 'producto', { value: r.productId, suggested: r.productId, note }));
      }
    }
    const suggestions = suggestProducts(l.description, products, { memory: opts.memory, supplier, supplierRuc: inv.supplierRuc, code: raw?.code, supplierCodes: opts.supplierCodes });
    return { ...item, suggestions };
  });
}

/**
 * Bloque 262: retoma una factura del almacén donde se quedó. Las líneas ya registradas toman la cantidad y el costo
 * que se guardaron en el borrador (emparejadas por producto, en orden); las omitidas quedan omitidas. Las líneas del
 * borrador que no salieron de este paso a paso (agregadas en la plantilla) vuelven en `extra` para no perderlas.
 */
export function resumeGuided(items: GuidedItem[], done: readonly IntakeDone[], saved: readonly PurchaseFormLine[]): { items: GuidedItem[]; lines: Map<number, PurchaseFormLine>; extra: PurchaseFormLine[] } {
  const used = new Set<number>();
  const lines = new Map<number, PurchaseFormLine>();
  const out = items.map((item) => {
    const d = done.find((x) => x.index === item.index);
    if (!d) return item;
    if (d.state === 'omitido') return { ...item, state: 'omitido' as const };
    const k = saved.findIndex((l, i) => !used.has(i) && l.productId === d.productId);
    if (k < 0) return item;
    used.add(k);
    const l = saved[k];
    lines.set(item.index, l);
    const values: Record<GuidedFieldId, string> = { producto: l.productId, unidades_caja: fieldOf(item, 'unidades_caja').value, cantidad: l.quantity, costo: l.unitCost };
    const fields = item.fields.map((f) => ({ ...f, value: values[f.id], status: f.value === values[f.id] ? ('confirmado' as const) : ('editado' as const) }));
    return { ...item, fields, step: SUMMARY_STEP, state: 'registrado' as const };
  });
  return { items: out, lines, extra: saved.filter((_, i) => !used.has(i)) };
}

/** Elegir una sugerencia = corregir el producto con ella (queda «editado» si no era lo propuesto). */
export function pickSuggestion(item: GuidedItem, productId: string, products: Product[]): { item: GuidedItem } | { error: string } {
  if (fieldOf(item, 'producto').value === productId) return confirmField(item, 'producto', products);
  return editField(item, 'producto', productId, products);
}

const fieldOf = (item: GuidedItem, id: GuidedFieldId) => item.fields.find((f) => f.id === id)!;

function withField(item: GuidedItem, id: GuidedFieldId, patch: Partial<GuidedField>): GuidedItem {
  return { ...item, fields: item.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

/**
 * Lo que depende de lo corregido se vuelve a proponer si la persona aún no lo tocó: otras unidades por caja cambian
 * las unidades que llegan, y otras unidades cambian el costo por unidad.
 */
function rederive(item: GuidedItem): GuidedItem {
  let next = item;
  const pack = num(fieldOf(next, 'unidades_caja').value);
  const qty = fieldOf(next, 'cantidad');
  if (qty.status === 'sugerido' && pack > 0) {
    const units = String(round3((next.packs + next.freeQty) * pack + next.loose));
    next = withField(next, 'cantidad', { value: units, suggested: units, note: countNote(next.packs, next.loose, next.freeQty, pack) });
  }
  const cost = fieldOf(next, 'costo');
  if (cost.status === 'sugerido') {
    const units = num(fieldOf(next, 'cantidad').value);
    const v = unitCostOf(next.withIgvCents, units, next.free);
    next = withField(next, 'costo', { value: v, suggested: v });
  }
  return next;
}

/** Problema del valor de un campo, o null si sirve. */
export function fieldProblem(id: GuidedFieldId, value: string, products: Product[]): string | null {
  const v = value.trim();
  if (id === 'producto') return products.some((p) => p.id === v) ? null : 'Elige el producto de tu catálogo';
  if (id === 'unidades_caja') return /^\d{1,4}$/.test(v) && Number(v) >= 1 ? null : 'Escribe un número entero (1 si viene suelto)';
  if (id === 'cantidad') return Number.isFinite(num(v)) && num(v) > 0 ? null : 'Escribe cuántas unidades llegan (más de 0)';
  const c = parsePEN(v);
  return c != null && c >= 0 ? null : 'Escribe el costo en soles (ej. 2.50)';
}

/** Check verde: lo propuesto está bien. Pasa al campo siguiente (o al resumen). */
export function confirmField(item: GuidedItem, id: GuidedFieldId, products: Product[]): { item: GuidedItem } | { error: string } {
  const f = fieldOf(item, id);
  const problem = fieldProblem(id, f.value, products);
  if (problem) return { error: problem };
  const next = withField(item, id, { status: f.status === 'editado' ? 'editado' : 'confirmado' });
  return { item: { ...rederive(next), step: Math.min(SUMMARY_STEP, GUIDED_FIELDS.indexOf(id) + 1) } };
}

/** Lápiz: la persona corrige lo propuesto. Queda «editado» y se recalcula lo que depende de él. */
export function editField(item: GuidedItem, id: GuidedFieldId, value: string, products: Product[]): { item: GuidedItem } | { error: string } {
  const problem = fieldProblem(id, value, products);
  if (problem) return { error: problem };
  const next = withField(item, id, { value: value.trim(), status: 'editado' });
  return { item: { ...rederive(next), step: Math.min(SUMMARY_STEP, GUIDED_FIELDS.indexOf(id) + 1) } };
}

/** Flechas: un campo adelante o atrás (del primero al resumen). */
export function moveStep(item: GuidedItem, delta: -1 | 1): GuidedItem {
  return { ...item, step: Math.max(0, Math.min(SUMMARY_STEP, item.step + delta)) };
}

export const isSummary = (item: GuidedItem) => item.step >= SUMMARY_STEP;
export const currentField = (item: GuidedItem): GuidedField | null => (isSummary(item) ? null : item.fields[item.step]);

/** ¿Están todos los campos confirmados o corregidos? */
export function itemReady(item: GuidedItem): boolean {
  return item.fields.every((f) => f.status !== 'sugerido');
}

/** El producto revisado → la línea del pedido (unidades de venta e importe con IGV). */
export function itemToLine(item: GuidedItem, products: Product[]): { line: PurchaseFormLine } | { error: string } {
  if (!itemReady(item)) return { error: 'Confirma o corrige cada dato antes de registrarlo' };
  const p = products.find((x) => x.id === fieldOf(item, 'producto').value);
  if (!p) return { error: 'Elige el producto de tu catálogo' };
  const units = num(fieldOf(item, 'cantidad').value);
  const cost = parsePEN(fieldOf(item, 'costo').value) ?? 0;
  return {
    line: {
      productId: p.id,
      name: productLabel(p),
      unit: p.unit,
      quantity: String(round3(units)),
      unitCost: solesText(cost),
      amount: solesText(Math.round(cost * units)),
    },
  };
}

/** Resumen de lo que se registrará, en palabras. */
export function itemSummary(item: GuidedItem, products: Product[]): { label: string; value: string; status: FieldStatus }[] {
  return item.fields.map((f) => ({
    label: GUIDED_FIELD_LABELS[f.id],
    value: f.id === 'producto' ? (products.find((p) => p.id === f.value) ? productLabel(products.find((p) => p.id === f.value)!) : 'Sin elegir') : f.id === 'costo' ? (parsePEN(f.value) != null ? formatPEN(parsePEN(f.value)!) : f.value) : f.value,
    status: f.status,
  }));
}

/** Los productos de una página (2 a la vez) y cuántas páginas hay. */
export function guidedPage<T>(items: readonly T[], page: number, size = GUIDED_PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.max(0, Math.min(pages - 1, page));
  return { items: items.slice(p * size, p * size + size), page: p, pages };
}

/** Avance: registrados, omitidos y por revisar. */
export function guidedProgress(items: readonly GuidedItem[]): { registered: number; skipped: number; pending: number } {
  return {
    registered: items.filter((i) => i.state === 'registrado').length,
    skipped: items.filter((i) => i.state === 'omitido').length,
    pending: items.filter((i) => i.state === 'revisando').length,
  };
}
