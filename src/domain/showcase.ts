/**
 * Vitrina en tarjetas (bloque 113): filtros de la grilla, avisos de cada tarjeta y la edición rápida
 * (nombre, precio y stock) con las mismas reglas que la ficha completa.
 *
 * - El precio cambia con `saveProduct`, que guarda el historial de precios.
 * - El stock nunca se escribe directo: se calcula la diferencia con lo contado y se registra un movimiento de
 *   ajuste con su motivo (queda en el kardex).
 * - Cada parte respeta los permisos: editar productos (nombre), cambiar precios y ajustar stock.
 */
import { countAdjustment } from './inventory';
import { parsePEN } from './money';
import { productCodes } from './productCodes';
import { needsRestock } from './restock';
import { parseQty } from './scale';
import type { Cents, Product } from './types';

/** Estado elegido en el filtro de la Vitrina. */
export type ShowcaseStatus = 'activos' | 'reponer' | 'sin_stock' | 'margen_bajo' | 'inactivos' | 'todos';

export const SHOWCASE_STATUS_LABEL: Record<ShowcaseStatus, string> = {
  activos: 'Activos',
  reponer: 'Por reponer',
  sin_stock: 'Sin stock',
  margen_bajo: 'Margen bajo',
  inactivos: 'Inactivos',
  todos: 'Todos',
};

export interface ShowcaseFilter {
  /** Texto: parte del nombre o un código (principal o extra). */
  query: string;
  /** Categoría exacta; vacío = todas. */
  category: string;
  status: ShowcaseStatus;
}

/** Sin stock: activo, no combo y con 0 o menos. */
const outOfStock = (p: Product) => p.active && !p.combo?.length && p.stock <= 0;

function matchesStatus(p: Product, status: ShowcaseStatus, lowMargin: ReadonlySet<string>): boolean {
  switch (status) {
    case 'activos': return p.active;
    case 'reponer': return needsRestock(p);
    case 'sin_stock': return outOfStock(p);
    case 'margen_bajo': return p.active && lowMargin.has(p.id);
    case 'inactivos': return !p.active;
    case 'todos': return true;
  }
}

/** Tarjetas que se ven con el filtro, en el orden recibido. `lowMargin` = ids con margen bajo (margin.ts). */
export function filterShowcase(products: Product[], filter: ShowcaseFilter, lowMargin: ReadonlySet<string> = new Set()): Product[] {
  const q = filter.query.trim().toLowerCase();
  const category = filter.category.trim();
  return products.filter(
    (p) =>
      matchesStatus(p, filter.status, lowMargin) &&
      (!category || p.category === category) &&
      (!q || p.name.toLowerCase().includes(q) || productCodes(p).some((c) => c.toLowerCase().includes(q))),
  );
}

export type CardAlertKind = 'inactivo' | 'negativo' | 'agotado' | 'reponer' | 'margen';

export interface CardAlert {
  kind: CardAlertKind;
  text: string;
}

/** Avisos de una tarjeta, el más grave primero. `marginText` = texto del aviso de margen, si lo tiene. */
export function cardAlerts(p: Product, marginText?: string): CardAlert[] {
  const out: CardAlert[] = [];
  if (!p.active) out.push({ kind: 'inactivo', text: 'Inactivo' });
  if (!p.combo?.length) {
    if (p.stock < 0) out.push({ kind: 'negativo', text: 'Stock negativo' });
    else if (p.active && p.stock === 0) out.push({ kind: 'agotado', text: 'Agotado' });
    else if (needsRestock(p)) out.push({ kind: 'reponer', text: 'Reponer' });
  }
  if (marginText && p.active) out.push({ kind: 'margen', text: marginText[0].toUpperCase() + marginText.slice(1) });
  return out;
}

/** Lo que el usuario puede tocar en la edición rápida (de `productsAccess`). */
export interface QuickEditAccess {
  edit: boolean;
  prices: boolean;
  stock: boolean;
}

/** Campos de la edición rápida, como texto (lo que hay en los inputs). */
export interface QuickEditDraft {
  name: string;
  price: string;
  /** Stock que hay de verdad (conteo). */
  stock: string;
  /** Motivo del ajuste de stock (obligatorio si cambia). */
  reason: string;
}

export function quickEditDraft(p: Product): QuickEditDraft {
  return { name: p.name, price: (p.priceCents / 100).toFixed(2), stock: String(p.stock), reason: '' };
}

/** Qué partes de la tarjeta se pueden editar. Un combo no tiene stock propio. */
export function quickEditFields(p: Product, access: QuickEditAccess): { name: boolean; price: boolean; stock: boolean } {
  return { name: access.edit, price: access.edit && access.prices, stock: access.stock && !p.combo?.length };
}

/** Puede abrir la edición rápida si al menos una parte se puede tocar. */
export function canQuickEdit(p: Product, access: QuickEditAccess): boolean {
  const f = quickEditFields(p, access);
  return f.name || f.price || f.stock;
}

export interface QuickEditPlan {
  /** Nombre nuevo (solo si cambia). */
  name?: string;
  /** Precio nuevo (solo si cambia): va con historial. */
  priceCents?: Cents;
  /** Ajuste de stock (solo si cambia): diferencia y motivo, como movimiento de ajuste. */
  adjustment?: { quantity: number; note: string };
}

/**
 * Revisa la edición rápida y dice qué cambia. Lo que no se puede tocar sin permiso y cambió es un error
 * (no se ignora en silencio). Sin cambios también es un error, para avisar.
 */
export function planQuickEdit(p: Product, draft: QuickEditDraft, access: QuickEditAccess): QuickEditPlan | { error: string } {
  const fields = quickEditFields(p, access);
  const plan: QuickEditPlan = {};

  const name = draft.name.trim().replace(/\s+/g, ' ');
  if (name !== p.name) {
    if (!fields.name) return { error: 'No tienes permiso para editar productos' };
    if (!name) return { error: 'El nombre no puede quedar vacío' };
    plan.name = name;
  }

  const priceText = draft.price.trim();
  const priceCents = parsePEN(priceText);
  if (priceCents !== p.priceCents) {
    if (!fields.price) return { error: 'No tienes permiso para cambiar precios' };
    if (priceCents == null) return { error: 'Precio inválido' };
    plan.priceCents = priceCents;
  }

  const stockText = draft.stock.trim();
  const counted = parseQty(stockText);
  if (stockText !== '' && counted !== p.stock) {
    if (p.combo?.length) return { error: 'Un combo no tiene stock propio: ajusta sus partes' };
    if (!fields.stock) return { error: 'No tienes permiso para ajustar stock' };
    if (Number.isNaN(counted)) return { error: 'Stock inválido' };
    const r = countAdjustment(p.stock, counted, draft.reason, p.unit);
    if ('error' in r) return r;
    plan.adjustment = { quantity: r.diff, note: draft.reason.trim() };
  }

  if (plan.name == null && plan.priceCents == null && !plan.adjustment) return { error: 'No hay cambios que guardar' };
  return plan;
}

/** Lo justo del repositorio para aplicar la edición rápida (PosRepository lo cumple). */
export interface QuickEditRepo {
  saveProduct(input: Product, user: string): Promise<Product>;
  addStockMovement(input: { productId: string; type: 'adjustment'; quantity: number; note?: string; user: string }): Promise<unknown>;
}

/**
 * Aplica el plan: primero nombre y precio (con `saveProduct`, que guarda el historial de precios y deja el stock
 * como está) y luego el ajuste de stock como movimiento. Devuelve un resumen para mostrar.
 */
export async function applyQuickEdit(repo: QuickEditRepo, p: Product, plan: QuickEditPlan, user: string): Promise<string> {
  const parts: string[] = [];
  if (plan.name != null || plan.priceCents != null) {
    await repo.saveProduct({ ...p, name: plan.name ?? p.name, priceCents: plan.priceCents ?? p.priceCents }, user);
    if (plan.name != null) parts.push('nombre');
    if (plan.priceCents != null) parts.push('precio');
  }
  if (plan.adjustment) {
    await repo.addStockMovement({ productId: p.id, type: 'adjustment', quantity: plan.adjustment.quantity, note: plan.adjustment.note, user });
    parts.push(`stock (${plan.adjustment.quantity > 0 ? '+' : ''}${plan.adjustment.quantity})`);
  }
  return `${plan.name ?? p.name}: se guardó ${parts.join(', ')}`;
}
