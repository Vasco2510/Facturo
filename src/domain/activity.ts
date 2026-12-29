import { isAutoDiscount } from './discount';
import { tiersSummary, tiersText } from './wholesale';
/**
 * Bitácora de actividad (bloque 47): quién hizo qué y cuándo. Casi todo sale de lo que ya se guarda
 * (historial de precios, kardex, ventas anuladas, devoluciones, descuentos, promociones y turnos).
 * Lo que no dejaba rastro (configuración, PIN, restauraciones, ediciones de productos y promociones)
 * se anota en `State.activity` con `ActivityRecord`.
 */
import { localDayKey } from './closing';
import { BOM, csvRow } from './csv';
import { discountLabel } from './discount';
import { formatPEN } from './money';
import { paymentLabel } from './payment';
import { promotionLabel, type Promotion } from './promotions';
import type { CashShift } from './shifts';
import { cashMoveText, type CashMove } from './cashMoves';
import type { Settings } from './settings';
import type { PriceChange, Product, Sale, StockMovement } from './types';
import { productLabel, profileChangeParts } from './productProfile';

export type ActivityKind = 'precio' | 'stock' | 'anulacion' | 'devolucion' | 'descuento' | 'promocion' | 'turno' | 'producto' | 'configuracion' | 'seguridad' | 'respaldo' | 'fiado' | 'equipo' | 'finanzas';

export const ACTIVITY_KIND_LABEL: Record<ActivityKind, string> = {
  precio: 'Precio',
  stock: 'Stock',
  anulacion: 'Anulación',
  devolucion: 'Devolución',
  descuento: 'Descuento',
  promocion: 'Promoción',
  turno: 'Turno de caja',
  producto: 'Producto',
  configuracion: 'Configuración',
  seguridad: 'PIN de Admin',
  respaldo: 'Restauración',
  fiado: 'Fiado',
  equipo: 'Equipo',
  finanzas: 'Finanzas',
};

/** Lo que se anota cuando no hay otro registro de donde sacarlo. */
export interface ActivityRecord {
  id: string;
  at: string; // ISO
  user: string;
  kind: 'producto' | 'promocion' | 'configuracion' | 'seguridad' | 'respaldo' | 'fiado' | 'equipo' | 'finanzas';
  detail: string;
}

/** Tope de anotaciones propias guardadas (las más viejas se descartan). */
export const MAX_ACTIVITY_RECORDS = 3000;

export interface ActivityEntry {
  at: string;
  user: string;
  kind: ActivityKind;
  detail: string;
}

export interface ActivitySources {
  products: Product[];
  sales: Sale[];
  movements: StockMovement[];
  priceChanges: PriceChange[];
  promotions: Promotion[];
  shifts: CashShift[];
  cashMoves?: CashMove[];
  activity?: ActivityRecord[];
}

// El descuento lo firma quien lo autorizó; si no fue el cajero, se nombra también la caja.
const cashierNote = (s: Sale, user: string) => (s.cashier && s.cashier !== user ? ` · en ${s.cashier}` : '');

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString('es-PE', { maximumFractionDigits: 3 }));

/** Junta todo en una lista, lo más reciente primero. */
export function buildActivity(src: ActivitySources): ActivityEntry[] {
  const name = new Map(src.products.map((p) => [p.id, productLabel(p)]));
  const pname = (id: string) => name.get(id) ?? 'producto borrado';
  const out: ActivityEntry[] = [];

  for (const c of src.priceChanges) {
    out.push({ at: c.createdAt, user: c.user, kind: 'precio', detail: `${pname(c.productId)}: ${formatPEN(c.oldPriceCents)} → ${formatPEN(c.newPriceCents)}` });
  }
  for (const m of src.movements) {
    if (m.type !== 'purchase' && m.type !== 'adjustment') continue; // ventas, devoluciones y anulaciones salen de la venta
    const sign = m.quantity > 0 ? '+' : '';
    const what = m.type === 'purchase' ? 'Ingreso' : 'Ajuste';
    out.push({ at: m.createdAt, user: m.user, kind: 'stock', detail: `${what} ${sign}${qty(m.quantity)} de ${pname(m.productId)} (queda ${qty(m.stockAfter)})${m.note ? ` · ${m.note}` : ''}` });
  }
  for (const s of src.sales) {
    if (s.voided) out.push({ at: s.voided.at, user: s.voided.user, kind: 'anulacion', detail: `Venta #${s.number} por ${formatPEN(s.totalCents)} · ${s.voided.reason}` });
    for (const r of s.returns ?? []) {
      out.push({
        at: r.at,
        user: r.user,
        kind: 'devolucion',
        detail: `Venta #${s.number}: ${r.lines.map((l) => `${qty(l.quantity)} × ${l.name}`).join(', ')} · reembolso ${formatPEN(r.refundCents)} (${paymentLabel(r.refundMethod)}) · ${r.reason}`,
      });
    }
    // Descuentos puestos por una persona (los de promociones se ven en Promociones).
    for (const l of s.lines) {
      const d = l.discount;
      if (d && !isAutoDiscount(d)) out.push({ at: s.createdAt, user: d.user, kind: 'descuento', detail: `Venta #${s.number}, ${l.name}: −${formatPEN(d.cents)} (${discountLabel(d)}) · ${d.reason}${cashierNote(s, d.user)}` });
    }
    if (s.discount && !isAutoDiscount(s.discount)) {
      const d = s.discount;
      out.push({ at: s.createdAt, user: d.user, kind: 'descuento', detail: `Venta #${s.number}, a toda la venta: −${formatPEN(d.cents)} (${discountLabel(d)}) · ${d.reason}${cashierNote(s, d.user)}` });
    }
  }
  for (const p of src.promotions) {
    out.push({ at: p.createdAt, user: p.createdBy, kind: 'promocion', detail: `Creó "${promotionLabel(p)}" para ${pname(p.productId)}` });
  }
  for (const sh of src.shifts) {
    out.push({ at: sh.openedAt, user: sh.openedBy, kind: 'turno', detail: `Abrió turno con fondo ${formatPEN(sh.openingFloatCents)}` });
    if (sh.closed) {
      const c = sh.closed;
      const diff = c.differenceCents === 0 ? 'cuadra' : `${c.differenceCents > 0 ? 'sobra' : 'falta'} ${formatPEN(Math.abs(c.differenceCents))}`;
      out.push({ at: c.at, user: c.by, kind: 'turno', detail: `Cerró turno: contó ${formatPEN(c.countedCents)}, esperado ${formatPEN(c.expectedCents)} (${diff})${c.note ? ` · ${c.note}` : ''}` });
    }
  }
  for (const m of src.cashMoves ?? []) out.push({ at: m.at, user: m.user, kind: 'turno', detail: cashMoveText(m) });
  for (const a of src.activity ?? []) out.push({ at: a.at, user: a.user, kind: a.kind, detail: a.detail });

  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export interface ActivityFilter {
  from?: string; // día local AAAA-MM-DD, incluido
  to?: string;
  user?: string; // contiene (sin mayúsculas)
  kind?: ActivityKind | '';
}

export function filterActivity(list: ActivityEntry[], f: ActivityFilter, dayOf = localDayKey): ActivityEntry[] {
  const u = f.user?.trim().toLowerCase();
  return list.filter((e) => {
    const d = dayOf(e.at);
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    if (f.kind && e.kind !== f.kind) return false;
    if (u && !e.user.toLowerCase().includes(u)) return false;
    return true;
  });
}

export function activityUsers(list: ActivityEntry[]): string[] {
  return [...new Set(list.map((e) => e.user))].sort((a, b) => a.localeCompare(b, 'es'));
}

export function activityToCsv(list: ActivityEntry[], dayOf = localDayKey): string {
  const rows = [csvRow(['fecha', 'hora', 'usuario', 'tipo', 'detalle'])];
  for (const e of list) {
    const d = new Date(e.at);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    rows.push(csvRow([dayOf(e.at), hm, e.user, ACTIVITY_KIND_LABEL[e.kind], e.detail]));
  }
  return BOM + rows.join('\r\n') + '\r\n';
}

// ---- Qué cambió (para las anotaciones propias) ----

const SETTINGS_PARTS: [keyof Settings, string][] = [
  ['businessName', 'nombre del negocio'],
  ['ruc', 'RUC'],
  ['address', 'dirección'],
  ['phone', 'teléfono'],
  ['ticketFooter', 'agradecimiento del ticket'],
  ['texts', 'textos'],
  ['theme', 'colores'],
  ['themeDark', 'colores oscuros'],
  ['colorMode', 'modo claro u oscuro'],
  ['typography', 'tipografía'],
  ['style', 'estilo'],
  ['logo', 'logo'],
  ['scale', 'balanza'],
  ['dailyGoalCents', 'meta del día'],
  ['quickKeys', 'teclas rápidas'],
  ['minMarginPct', 'margen mínimo'],
  ['pricing', 'márgenes y terminaciones de precios'],
  ['lookup', 'base pública de productos'],
];

/** "Cambió: colores, logo" o null si no cambió nada. */
export function settingsChangeText(prev: Settings, next: Settings): string | null {
  const parts = SETTINGS_PARTS.filter(([k]) => JSON.stringify(prev[k]) !== JSON.stringify(next[k])).map(([, l]) => l);
  return parts.length ? `Cambió: ${parts.join(', ')}` : null;
}

/** Cambios de un producto que no son el precio (ese ya tiene su historial). */
export function productChangeText(prev: Product, next: Product, supplierName: (id: string) => string = (id) => id): string | null {
  const parts: string[] = [];
  if (prev.name !== next.name) parts.push(`nombre "${prev.name}" → "${next.name}"`);
  if (prev.barcode !== next.barcode) parts.push(`código ${prev.barcode} → ${next.barcode}`);
  if ((prev.altBarcodes ?? []).join(',') !== (next.altBarcodes ?? []).join(',')) parts.push(`otros códigos: ${(next.altBarcodes ?? []).join(', ') || 'ninguno'}`);
  if ((prev.category ?? '') !== (next.category ?? '')) parts.push(`categoría: ${next.category || 'ninguna'}`);
  if ((prev.costCents ?? null) !== (next.costCents ?? null)) parts.push(`costo: ${next.costCents != null ? formatPEN(next.costCents) : 'sin costo'}`);
  if (prev.unit !== next.unit) parts.push(`unidad: ${next.unit}`);
  if ((prev.plu ?? '') !== (next.plu ?? '')) parts.push(`PLU: ${next.plu || 'ninguno'}`);
  if (prev.minStock !== next.minStock) parts.push(`stock mínimo: ${next.minStock}`);
  if (tiersText(prev.wholesale) !== tiersText(next.wholesale)) parts.push(`por mayor: ${tiersSummary(next.wholesale, next.unit) || 'ninguno'}`);
  if ((prev.supplierId ?? '') !== (next.supplierId ?? '')) parts.push(`proveedor habitual: ${next.supplierId ? supplierName(next.supplierId) : 'ninguno'}`);
  parts.push(...profileChangeParts(prev, next));
  if (prev.active !== next.active) parts.push(next.active ? 'reactivado' : 'desactivado');
  return parts.length ? `${next.name}: ${parts.join(' · ')}` : null;
}

export function promotionChangeText(prev: Promotion, next: Promotion, productName: string): string | null {
  const parts: string[] = [];
  if (promotionLabel(prev) !== promotionLabel(next)) parts.push(`"${promotionLabel(prev)}" → "${promotionLabel(next)}"`);
  if ((prev.from ?? '') !== (next.from ?? '') || (prev.to ?? '') !== (next.to ?? '')) parts.push(`vigencia ${next.from ?? '…'} a ${next.to ?? '…'}`);
  if (prev.active !== next.active) parts.push(next.active ? 'activada' : 'desactivada');
  return parts.length ? `Promoción de ${productName}: ${parts.join(' · ')}` : null;
}
