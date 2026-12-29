/**
 * Pantalla «Registrar productos» (bloque 183): el paso a paso del alta rápida desde el celular, como funciones puras.
 *
 * 1) escanear (cámara o lector) o «sin código» (se le da un EAN-13 interno 200…); si el código ya existe se abre ese
 *    producto para completarlo; 2) dictar (o escribir) las características; 3) revisar la plantilla, que se llena con
 *    `parseProductDictation` y marca cada campo con su confianza (o «editado» si se tocó a mano); 4) «Guardar y
 *    siguiente» vuelve al escáner y suma al contador de la sesión.
 *
 * El formulario vive como texto (como `purchaseDraft.ts`) para poder corregir cualquier campo; `planSave` lo convierte
 * en lo que la pantalla manda al repositorio: un alta (con `productFromDraft`, la misma validación que el alta normal)
 * o una edición del producto existente (con `resolveProductSave`).
 */
import { productLabel } from './productProfile';
import { internalEAN13, isValidGS1 } from './barcode';
import { isValidDay } from './expiry';
import { parsePEN } from './money';
import {
  codeFromScan,
  contentLabel,
  draftProductName,
  parseProductDictation,
  productFromDraft,
  type Confidence,
  type DictationContext,
  type DraftContent,
  type ProductDraft,
} from './productDictation';
import { resolveProductSave, type ProductSaveInput } from './productSave';
import { foldText } from './search';
import type { Product, Unit } from './types';

/** Las notas que dejó la plantilla de bodega (bloque 155) empiezan así. */
export const TEMPLATE_NOTE_PREFIX = 'De la plantilla';

/** ¿Es un código interno (EAN-13 200…, el de «Sin código» y el de la plantilla)? */
export const isInternalCode = (code: string): boolean => /^200\d{10}$/.test(code) && isValidGS1(code);

export type RegisterStep = 'escanear' | 'dictar' | 'revisar';

export type RegisterField = 'name' | 'brand' | 'content' | 'note' | 'price' | 'cost' | 'category' | 'supplier' | 'stock' | 'minStock' | 'unit' | 'expiry';

/** Plantilla del producto, como texto. */
export interface RegisterForm {
  name: string;
  /** Marca, contenido («500 ml») y nota: campos propios de la ficha (bloque 154), ya no van dentro del nombre. */
  brand: string;
  content: string;
  note: string;
  price: string;
  cost: string;
  category: string;
  supplier: string;
  stock: string;
  minStock: string;
  unit: Unit;
  /** AAAA-MM-DD (vencimiento del stock inicial). */
  expiry: string;
}

/** Color de cada campo: la confianza del dictado, o «editado» si lo tocó la persona. */
export type FieldMark = Confidence | 'editado';

export interface RegisteredItem {
  id: string;
  name: string;
  isNew: boolean;
}

export interface RegisterState {
  step: RegisterStep;
  /** Código del producto en curso ('' mientras se escanea). */
  barcode: string;
  /** De dónde salió el código: escaneado/escrito o interno («sin código»). */
  codeSource: 'escaneo' | 'interno';
  scanWarning?: string;
  /** Producto existente abierto para completarlo (mismo código). */
  editingId?: string;
  /**
   * Bloque 157: el código escaneado se asocia al producto abierto (uno de la plantilla). `replace` cambia su código
   * interno 200… por el real; `extra` lo agrega como código adicional y deja el principal como estaba. Se aplica al guardar.
   */
  codeChange?: { mode: 'replace' | 'extra'; from: string };
  /** Bloque 157: la ficha salió de la base pública (para citar la fuente en la nota). */
  fromLookup?: boolean;
  /** Lo dictado o escrito (siempre editable). */
  transcript: string;
  form: RegisterForm;
  marks: Partial<Record<RegisterField, FieldMark>>;
  /** Trozos del dictado que no se entendieron. */
  leftover: string[];
  /** Avisos del dictado (costo mayor que el precio, fecha pasada…). */
  warnings: string[];
  error?: string;
  /** Productos guardados en esta sesión de la pantalla (el más nuevo al final). */
  saved: RegisteredItem[];
}

export const EMPTY_FORM: RegisterForm = { name: '', brand: '', content: '', note: '', price: '', cost: '', category: '', supplier: '', stock: '', minStock: '', unit: 'und', expiry: '' };

export function initialRegisterState(): RegisterState {
  return { step: 'escanear', barcode: '', codeSource: 'escaneo', transcript: '', form: { ...EMPTY_FORM }, marks: {}, leftover: [], warnings: [], saved: [] };
}

/** Vuelve al escáner sin guardar (conserva el contador). */
export function resetItem(state: RegisterState): RegisterState {
  return { ...initialRegisterState(), saved: state.saved };
}

const centsText = (c: number | undefined) => (c == null ? '' : (c / 100).toFixed(2));

/** Producto que tiene este código (principal o extra). */
export function productByCode(products: readonly Product[], code: string): Product | undefined {
  const c = code.trim();
  if (!c) return undefined;
  return products.find((p) => p.barcode === c) ?? products.find((p) => p.altBarcodes?.includes(c));
}

/** Plantilla con los datos de un producto existente. */
export function formFromProduct(p: Product, suppliers: readonly { id: string; name: string }[]): RegisterForm {
  return {
    name: p.name,
    brand: p.brand ?? '',
    content: p.content ?? '',
    note: p.note ?? '',
    price: centsText(p.priceCents),
    cost: centsText(p.costCents),
    category: p.category ?? '',
    supplier: suppliers.find((s) => s.id === p.supplierId)?.name ?? '',
    stock: String(p.stock),
    minStock: p.minStock ? String(p.minStock) : '',
    unit: p.unit,
    expiry: '',
  };
}

/** Paso 1: llegó un código del escáner, la cámara o escrito a mano. */
export function scanCode(state: RegisterState, text: string, products: readonly Product[], suppliers: readonly { id: string; name: string }[]): RegisterState {
  const r = codeFromScan(text);
  if ('error' in r) return { ...state, error: r.error };
  const base = { ...resetItem(state), barcode: r.code, codeSource: 'escaneo' as const, ...(r.warning ? { scanWarning: r.warning } : {}) };
  const existing = productByCode(products, r.code);
  if (existing) return { ...base, step: 'revisar', editingId: existing.id, form: formFromProduct(existing, suppliers) };
  return { ...base, step: 'dictar' };
}

/** Siguiente EAN-13 interno libre (prefijo 200, el mismo de los productos de ejemplo). */
export function nextInternalCode(products: readonly Product[]): string {
  let max = 0;
  for (const p of products) {
    for (const code of [p.barcode, ...(p.altBarcodes ?? [])]) {
      if (/^200\d{10}$/.test(code) && isValidGS1(code)) max = Math.max(max, Number(code.slice(3, 12)));
    }
  }
  return internalEAN13(max + 1);
}

/** Paso 1 sin código (pan, granel, sin etiqueta): se le asigna un código interno. */
export function withoutCode(state: RegisterState, products: readonly Product[]): RegisterState {
  return { ...resetItem(state), step: 'dictar', barcode: nextInternalCode(products), codeSource: 'interno' };
}

export function setTranscript(state: RegisterState, transcript: string): RegisterState {
  return { ...state, transcript };
}

/** Paso 2 → 3 sin dictar: la plantilla vacía (o la del producto existente) para escribir a mano. */
export function skipDictation(state: RegisterState): RegisterState {
  return { ...state, step: 'revisar', error: undefined };
}

/** Vuelve a dictar (desde la plantilla): lo ya escrito en la plantilla se conserva. */
export function backToDictation(state: RegisterState): RegisterState {
  return { ...state, step: 'dictar', error: undefined };
}


/**
 * Paso 2 → 3: lee el dictado y llena la plantilla. Lo que se dijo reemplaza al campo; lo que no se dijo queda como
 * estaba (así se puede dictar en partes, o completar un producto existente). La unidad solo cambia en un alta.
 */
export function applyDictation(state: RegisterState, ctx: DictationContext, made?: ProductDraft): RegisterState {
  if (!state.transcript.trim()) return { ...state, error: 'Dicta o escribe algo primero (o toca «Escribir a mano»)' };
  const d = made ?? parseProductDictation(state.transcript, ctx);
  const form = { ...state.form };
  const marks = { ...state.marks };
  const set = (field: RegisterField, value: string, confidence: Confidence) => {
    (form as Record<RegisterField, string>)[field] = value;
    marks[field] = confidence;
  };
  const name = draftProductName(d);
  if (name) set('name', name, (d.name ?? d.brand)!.confidence);
  if (d.brand) set('brand', d.brand.value, d.brand.confidence);
  if (d.content) set('content', d.content.value.label, d.content.confidence);
  if (d.note) set('note', d.note.value, d.note.confidence);
  if (d.priceCents) set('price', centsText(d.priceCents.value), d.priceCents.confidence);
  if (d.costCents) set('cost', centsText(d.costCents.value), d.costCents.confidence);
  if (d.category) set('category', d.category.value.name, d.category.confidence);
  if (d.supplier) set('supplier', d.supplier.value.name, d.supplier.confidence);
  if (d.stock && !state.editingId) set('stock', String(d.stock.value), d.stock.confidence);
  if (d.minStock) set('minStock', String(d.minStock.value), d.minStock.confidence);
  if (d.expiry && !state.editingId) set('expiry', d.expiry.value, d.expiry.confidence);
  if (!state.editingId && (d.unit.value === 'kg' || marks.unit !== 'editado')) {
    form.unit = d.unit.value;
    marks.unit = d.unit.confidence;
  }
  return {
    ...state,
    step: 'revisar',
    form,
    marks,
    leftover: d.leftover,
    warnings: d.warnings,
    error: undefined,
  };
}

/** Corrección a mano de un campo de la plantilla. */
export function editField<K extends RegisterField>(state: RegisterState, field: K, value: RegisterForm[K]): RegisterState {
  return { ...state, form: { ...state.form, [field]: value }, marks: { ...state.marks, [field]: 'editado' }, error: undefined };
}

// ---------------------------------------------------------------------------------------------------------------
// Posibles duplicados

export interface DuplicateHint {
  product: Product;
  reason: 'codigo' | 'nombre';
  text: string;
}

const tokens = (s: string) => new Set(foldText(s).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 0));

/** Parecido entre dos nombres, de 0 a 1 (Dice sobre palabras; 1 si uno contiene todas las palabras del otro y son ≥ 2). */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const small = Math.min(ta.size, tb.size);
  if (inter === small && small >= 2) return 1;
  return (2 * inter) / (ta.size + tb.size);
}

export const SIMILAR_NAME_MIN = 0.75;

/** Avisos de posible duplicado: otro producto con el mismo código o con un nombre parecido (hasta 3). */
export function duplicateHints(state: Pick<RegisterState, 'barcode' | 'editingId' | 'form'>, products: readonly Product[]): DuplicateHint[] {
  const others = products.filter((p) => p.id !== state.editingId);
  const hints: DuplicateHint[] = [];
  const sameCode = productByCode(others, state.barcode);
  if (sameCode) hints.push({ product: sameCode, reason: 'codigo', text: `El código ${state.barcode} ya es de «${sameCode.name}»` });
  const name = state.form.name.trim();
  if (name) {
    const similar = others
      .filter((p) => p.id !== sameCode?.id)
      .map((p) => ({ p, score: foldText(p.name) === foldText(name) ? 2 : nameSimilarity(name, p.name) }))
      .filter((x) => x.score >= SIMILAR_NAME_MIN)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3 - hints.length);
    for (const { p, score } of similar) {
      const what = score === 2 ? 'Ya existe' : 'Se parece a';
      hints.push({ product: p, reason: 'nombre', text: `${what} «${productLabel(p)}» (${p.barcode}${p.active ? '' : ', desactivado'})` });
    }
  }
  return hints;
}

// ---------------------------------------------------------------------------------------------------------------
// Guardar

export interface SaveContext {
  products: readonly Product[];
  suppliers: readonly { id: string; name: string }[];
  /** Existe la recepción con vencimiento en este backend (en la nube llega con el bloque 176). */
  canReceive: boolean;
  /** Puede cambiar el precio de un producto existente («Cambiar precios»). */
  canChangePrice: boolean;
}

export type SavePlan =
  | {
    kind: 'create';
    /** Para `saveProduct`. Si hay `receipt`, el stock va en la recepción y aquí queda en 0. */
    input: ProductSaveInput;
    /** Stock inicial con su vencimiento, como recepción (solo si `canReceive`). */
    receipt?: { quantity: number; expiresOn: string };
    /** Proveedor dicho que no existe: la pantalla lo crea y vuelve a llamar a `planSave`. */
    newSupplier?: string;
    notices: string[];
  }
  | { kind: 'update'; input: ProductSaveInput; newSupplier?: string; notices: string[] }
  | { error: string };

const supplierByName = (suppliers: readonly { id: string; name: string }[], name: string) =>
  suppliers.find((s) => foldText(s.name) === foldText(name));

function parseQty(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return 0;
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  return Number(t);
}

/**
 * El contenido escrito a mano como `DraftContent`: «500 ml», «1.5 L», «250 g», «1 kg», «6 und» quedan medidos; otro
 * texto («x 6», «pack familiar») se guarda tal cual (cantidad 0).
 */
export function contentFromText(text: string): DraftContent {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = /^(\d+(?:[.,]\d+)?)\s*(ml|l|lt|lts|litros?|g|gr|grs|gramos?|kg|kgs|kilos?|und|un|unid|unidades)$/i.exec(t);
  if (!m) return { amount: 0, unit: 'und', label: t };
  const n = Number(m[1].replace(',', '.'));
  const u = m[2].toLowerCase();
  if (/^(ml)$/.test(u)) return { amount: n, unit: 'ml', label: contentLabel({ amount: n, unit: 'ml' }) };
  if (/^(l|lt|lts|litros?)$/.test(u)) return { amount: n * 1000, unit: 'ml', label: contentLabel({ amount: n * 1000, unit: 'ml' }) };
  if (/^(g|gr|grs|gramos?)$/.test(u)) return { amount: n, unit: 'g', label: contentLabel({ amount: n, unit: 'g' }) };
  if (/^(kg|kgs|kilos?)$/.test(u)) return { amount: n * 1000, unit: 'g', label: contentLabel({ amount: n * 1000, unit: 'g' }) };
  return { amount: n, unit: 'und', label: contentLabel({ amount: n, unit: 'und' }) };
}

/** La plantilla como borrador del dictado (para `productFromDraft`), o el error del campo que no se entiende. */
export function draftFromForm(form: RegisterForm, suppliers: readonly { id: string; name: string }[]): ProductDraft | { error: string } {
  const alta = 'alta' as const;
  const price = parsePEN(form.price);
  if (!form.price.trim()) return { error: 'Falta el precio de venta' };
  if (price == null) return { error: 'El precio no se entiende (ejemplo: 3.50)' };
  let cost: number | null | undefined;
  if (form.cost.trim()) {
    cost = parsePEN(form.cost);
    if (cost == null) return { error: 'El costo no se entiende (ejemplo: 2.80)' };
  }
  const stock = parseQty(form.stock);
  if (stock == null) return { error: 'El stock inicial no se entiende' };
  const minStock = parseQty(form.minStock);
  if (minStock == null || !Number.isInteger(minStock)) return { error: 'El stock mínimo va en números enteros' };
  const expiry = form.expiry.trim();
  if (expiry && !isValidDay(expiry)) return { error: 'La fecha de vencimiento no es válida' };
  const supplierName = form.supplier.trim();
  const known = supplierName ? supplierByName(suppliers, supplierName) : undefined;
  return {
    text: '',
    name: { value: form.name.trim(), confidence: alta },
    ...(form.brand.trim() ? { brand: { value: form.brand.trim(), confidence: alta } } : {}),
    ...(form.content.trim() ? { content: { value: contentFromText(form.content), confidence: alta } } : {}),
    ...(form.note.trim() ? { note: { value: form.note.trim(), confidence: alta } } : {}),
    unit: { value: form.unit, confidence: alta },
    priceCents: { value: price, confidence: alta },
    ...(cost != null ? { costCents: { value: cost, confidence: alta } } : {}),
    ...(form.category.trim() ? { category: { value: { name: form.category.trim(), isNew: false }, confidence: alta } } : {}),
    ...(stock ? { stock: { value: stock, confidence: alta } } : {}),
    ...(minStock ? { minStock: { value: minStock, confidence: alta } } : {}),
    ...(supplierName
      ? { supplier: { value: known ? { id: known.id, name: known.name, isNew: false } : { name: supplierName, isNew: true }, confidence: alta } }
      : {}),
    ...(expiry ? { expiry: { value: expiry, confidence: alta } } : {}),
    leftover: [],
    warnings: [],
  };
}

/**
 * Asocia un código real a un producto ya existente (bloque 157), sobre el `input` de su edición: `replace` cambia su
 * código interno 200… por el real (solo si el principal es interno; si no, queda como adicional) y `extra` lo agrega
 * como código adicional. Si era de la plantilla, inactivo y ya tiene precio, queda activo. Devuelve los avisos.
 */
export function applyCodeChange(prev: Product, input: ProductSaveInput, code: string, mode: 'replace' | 'extra'): string[] {
  const notices: string[] = [];
  const others = (prev.altBarcodes ?? []).filter((c) => c !== code);
  if (mode === 'replace' && isInternalCode(prev.barcode)) {
    input.barcode = code;
    input.altBarcodes = others;
    notices.push(`El código interno ${prev.barcode} se cambió por ${code}`);
  } else {
    input.barcode = prev.barcode;
    input.altBarcodes = [...others, code];
    notices.push(`El código ${code} quedó como código adicional de «${productLabel(prev)}»`);
  }
  if (!prev.active && input.priceCents > 0 && prev.note?.startsWith(TEMPLATE_NOTE_PREFIX)) {
    input.active = true;
    // La nota «De la plantilla: falta …» ya no es cierta: se quita (una nota escrita por la persona se conserva).
    if (input.note?.startsWith(TEMPLATE_NOTE_PREFIX)) input.note = undefined;
    notices.push('Ya tiene código y precio: quedó activo para vender');
  }
  return notices;
}

/** Lo que hay que guardar con la plantilla actual: un alta, la edición del producto abierto o el error a mostrar. */
export function planSave(state: RegisterState, ctx: SaveContext): SavePlan {
  if (!state.barcode) return { error: 'Primero escanea el código o toca «Sin código»' };
  if (!state.form.name.trim()) return { error: 'Falta el nombre del producto' };
  const draft = draftFromForm(state.form, ctx.suppliers);
  if ('error' in draft) return draft;
  const newSupplier = draft.supplier?.value.isNew ? draft.supplier.value.name : undefined;
  const notices: string[] = [];

  if (state.editingId) {
    const prev = ctx.products.find((p) => p.id === state.editingId);
    if (!prev) return { error: 'El producto ya no existe: vuelve a escanearlo' };
    const priceCents = draft.priceCents!.value;
    if (priceCents !== prev.priceCents && !ctx.canChangePrice) return { error: 'Cambiar el precio pide el permiso «Cambiar precios»' };
    const rest: ProductSaveInput = { ...prev };
    delete rest.stock;
    delete rest.costCents;
    delete rest.category;
    delete rest.supplierId;
    const supplierId = draft.supplier && !draft.supplier.value.isNew ? draft.supplier.value.id : undefined;
    const input: ProductSaveInput = {
      ...rest,
      name: draftProductName(draft),
      // Con la clave presente aunque vacía: borrar un dato de la ficha lo quita del producto.
      brand: draft.brand?.value,
      content: draft.content?.value.label,
      note: draft.note?.value,
      priceCents,
      minStock: draft.minStock?.value ?? 0,
      ...(draft.costCents ? { costCents: draft.costCents.value } : {}),
      ...(draft.category ? { category: draft.category.value.name } : {}),
      ...(supplierId ? { supplierId } : {}),
    };
    if (state.codeChange) notices.push(...applyCodeChange(prev, input, state.barcode, state.codeChange.mode));
    const r = resolveProductSave({ products: ctx.products, suppliers: ctx.suppliers }, input);
    if ('error' in r) return r;
    return { kind: 'update', input, ...(newSupplier ? { newSupplier } : {}), notices };
  }

  const r = productFromDraft(draft, { barcode: state.barcode, products: ctx.products, suppliers: ctx.suppliers });
  if ('error' in r) return r;
  let input = r.input;
  let receipt: { quantity: number; expiresOn: string } | undefined;
  if (r.expiry && r.initialStock > 0) {
    if (ctx.canReceive) {
      receipt = { quantity: r.initialStock, expiresOn: r.expiry };
      input = { ...input, stock: 0 };
    } else {
      notices.push('El vencimiento todavía no se guarda en la nube (llega con el bloque 176): el stock entra sin fecha.');
    }
  }
  return { kind: 'create', input, ...(receipt ? { receipt } : {}), ...(newSupplier ? { newSupplier } : {}), notices };
}

/** Paso 4: guardado; vuelve al escáner y suma al contador. */
export function afterSave(state: RegisterState, product: Pick<Product, 'id' | 'name'>): RegisterState {
  const item = { id: product.id, name: product.name, isNew: !state.editingId };
  return { ...initialRegisterState(), saved: [...state.saved.filter((s) => s.id !== product.id), item] };
}

/** «3 productos registrados (2 nuevos, 1 completado)». */
export function sessionCountText(saved: readonly RegisteredItem[]): string {
  if (!saved.length) return 'Todavía no registraste productos en esta sesión';
  const nuevos = saved.filter((s) => s.isNew).length;
  const done = saved.length - nuevos;
  const total = `${saved.length} producto${saved.length === 1 ? '' : 's'} registrado${saved.length === 1 ? '' : 's'}`;
  const parts = [nuevos ? `${nuevos} nuevo${nuevos === 1 ? '' : 's'}` : '', done ? `${done} completado${done === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.length > 1 ? `${total} (${parts.join(', ')})` : total;
}

// ---------------------------------------------------------------------------------------------------------------
// Reconocimiento de voz (las partes puras; la conexión con el navegador está en src/speech/recognition.ts)

/** Lo que devuelve el reconocimiento: cada resultado con su mejor texto y si ya es final. */
export interface SpeechChunk {
  transcript: string;
  isFinal: boolean;
}

/** Junta los resultados en lo ya firme (final) y lo que todavía se está oyendo (parcial). */
export function speechText(chunks: readonly SpeechChunk[]): { final: string; interim: string } {
  const join = (xs: SpeechChunk[]) => xs.map((c) => c.transcript.trim()).filter(Boolean).join(' ');
  return { final: join(chunks.filter((c) => c.isFinal)), interim: join(chunks.filter((c) => !c.isFinal)) };
}

/** Agrega lo dictado al texto que ya había (se puede dictar en varias tandas). */
export function appendDictation(before: string, added: string): string {
  const a = before.trim();
  const b = added.trim();
  return a && b ? `${a} ${b}` : a || b;
}

/** Mensaje en español para cada error del reconocimiento de voz. */
export function speechErrorText(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'El navegador no dio permiso al micrófono. Actívalo en los permisos del sitio, o usa el micrófono del teclado en el cuadro de texto.';
    case 'no-speech':
      return 'No se oyó nada. Toca «Dictar» y habla cerca del celular.';
    case 'audio-capture':
      return 'No se encontró el micrófono.';
    case 'network':
      return 'El dictado de este navegador necesita internet. Sin conexión, usa el micrófono del teclado en el cuadro de texto.';
    case 'language-not-supported':
      return 'Este navegador no reconoce el español. Usa el micrófono del teclado en el cuadro de texto.';
    case 'aborted':
      return '';
    default:
      return `El dictado se detuvo (${code}). Puedes volver a tocar «Dictar» o escribir.`;
  }
}
