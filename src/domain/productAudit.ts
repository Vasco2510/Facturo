import { BOM, csvRow } from './csv';
import { localDayKey } from './closing';
import type { ActivityRecord } from './activity';
import type { PriceChange, Product } from './types';
import { formatPEN } from './money';

/**
 * Quién registró cada producto y cuándo (bloque 193): trazabilidad para el admin. Lo pone el repositorio al guardar,
 * nunca la pantalla: en local con la persona de la sesión, en la nube la base con el usuario de Supabase (0036).
 * Los productos de antes del bloque no tienen estos datos; la migración los recupera de las notas de actividad
 * («Creó …») cuando puede, y si no quedan vacíos («sin dato»).
 */
export type ProductVia = 'formulario' | 'voz' | 'plantilla' | 'importacion' | 'caja';

export const VIA_LABEL: Record<ProductVia, string> = {
  formulario: 'formulario',
  voz: 'por voz',
  plantilla: 'plantilla de bodega',
  importacion: 'importación',
  caja: 'en la caja',
};

export const PRODUCT_VIAS = Object.keys(VIA_LABEL) as ProductVia[];

export interface ProductAudit {
  createdAt?: string; // ISO
  createdBy?: string;
  createdVia?: ProductVia;
  /** Último cambio de la ficha (precio, nombre, datos…); los movimientos de stock no cuentan. */
  updatedAt?: string;
  updatedBy?: string;
}

const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isName = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 80;

/** Lee lo guardado (datos viejos, respaldos, filas de la nube) sin confiar: lo raro se descarta. */
export function cleanAudit(raw: unknown): ProductAudit | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const a: ProductAudit = {};
  if (isIso(o.createdAt)) a.createdAt = o.createdAt;
  if (isName(o.createdBy)) a.createdBy = o.createdBy.trim();
  if (typeof o.createdVia === 'string' && (PRODUCT_VIAS as string[]).includes(o.createdVia)) a.createdVia = o.createdVia as ProductVia;
  if (isIso(o.updatedAt)) a.updatedAt = o.updatedAt;
  if (isName(o.updatedBy)) a.updatedBy = o.updatedBy.trim();
  return Object.keys(a).length ? a : undefined;
}

export function auditOnCreate(user: string, at: string, via: ProductVia = 'formulario'): ProductAudit {
  return { createdAt: at, createdBy: user, createdVia: via };
}

/** Al cambiar la ficha: se conserva quién la creó y se anota el último cambio. */
export function auditOnUpdate(prev: ProductAudit | undefined, user: string, at: string): ProductAudit {
  return { ...(prev ?? {}), updatedAt: at, updatedBy: user };
}

/**
 * Migración (SCHEMA_VERSION 21): para productos sin datos, busca la nota «Creó <nombre> (código <código>, …)» que el
 * repositorio local escribe al crear, y toma su fecha y persona. Si no está (se descartó por el tope o es muy viejo),
 * el producto queda sin dato: no se inventa.
 */
export function backfillAudit(products: Product[], activity: readonly ActivityRecord[]): Product[] {
  const created = new Map<string, ActivityRecord>();
  for (const r of activity) {
    const m = /^Creó .* \(código ([^,)]+)[,)]/.exec(r.detail);
    if (m && r.kind === 'producto' && !created.has(m[1])) created.set(m[1], r);
  }
  return products.map((p) => {
    const clean = cleanAudit(p.audit);
    if (clean?.createdAt) return { ...p, audit: clean };
    const r = created.get(p.barcode);
    const audit = r ? { ...(clean ?? {}), createdAt: r.at, createdBy: r.user } : clean;
    const { audit: _old, ...rest } = p;
    return audit ? { ...rest, audit } : rest;
  });
}

const two = (n: number) => String(n).padStart(2, '0');
const dmy = (day: string) => day.split('-').reverse().join('/');
export const timeOfIso = (iso: string) => {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

export interface AuditTextOpts {
  dayOf?: (iso: string) => string;
  timeOf?: (iso: string) => string;
}

/** «Registrado por Ana el 21/12/2026 a las 10:30, por voz» · «Último cambio: Luis, el 22/12/2026 a las 09:05». */
export function auditLines(a: ProductAudit | undefined, o: AuditTextOpts = {}): string[] {
  const dayOf = o.dayOf ?? localDayKey;
  const timeOf = o.timeOf ?? timeOfIso;
  const when = (iso: string) => `el ${dmy(dayOf(iso))} a las ${timeOf(iso)}`;
  const lines: string[] = [];
  if (a?.createdAt || a?.createdBy) {
    lines.push(
      `Registrado${a.createdBy ? ` por ${a.createdBy}` : ''}${a.createdAt ? ` ${when(a.createdAt)}` : ''}${a.createdVia ? `, ${VIA_LABEL[a.createdVia]}` : ''}`,
    );
  } else {
    lines.push('Registrado: sin dato (producto anterior al registro de trazabilidad)');
  }
  if (a?.updatedAt) lines.push(`Último cambio: ${a.updatedBy ?? 'sin dato'}, ${when(a.updatedAt)}`);
  return lines;
}

// ---- Reporte «Registros de productos» (Vitrina) ----

export interface RegistryFilter {
  user?: string;
  /** AAAA-MM-DD, inclusive (días de Lima). */
  from?: string;
  to?: string;
  via?: ProductVia | 'sin-dato';
  /** Contar «cambió» además de «registró» (por defecto solo altas). */
  includeEdits?: boolean;
}

export interface RegistryRow {
  product: Product;
  /** Lo que se cuenta en esta fila: el alta o el último cambio. */
  action: 'registro' | 'cambio';
  at?: string;
  user?: string;
  via?: ProductVia;
}

/** Altas (y opcionalmente últimos cambios) de productos, lo más nuevo primero; sin dato al final. */
export function productRegistry(products: readonly Product[], f: RegistryFilter = {}, dayOf = localDayKey): RegistryRow[] {
  const rows: RegistryRow[] = [];
  for (const p of products) {
    const a = p.audit;
    rows.push({ product: p, action: 'registro', at: a?.createdAt, user: a?.createdBy, via: a?.createdVia });
    if (f.includeEdits && a?.updatedAt) rows.push({ product: p, action: 'cambio', at: a.updatedAt, user: a.updatedBy });
  }
  return rows
    .filter((r) => {
      if (f.user && r.user !== f.user) return false;
      if (f.via === 'sin-dato' ? r.action !== 'registro' || r.via != null : f.via && r.via !== f.via) return false;
      if ((f.from || f.to) && !r.at) return false;
      if (f.from && r.at && dayOf(r.at) < f.from) return false;
      if (f.to && r.at && dayOf(r.at) > f.to) return false;
      return true;
    })
    .sort((x, y) => (y.at ?? '').localeCompare(x.at ?? '') || x.product.name.localeCompare(y.product.name, 'es'));
}

/** Resumen por persona: cuántos productos registró cada una (para el admin). «sin dato» al final. */
export function registryByUser(products: readonly Product[]): { user: string; count: number }[] {
  const m = new Map<string, number>();
  for (const p of products) {
    const u = p.audit?.createdBy ?? '';
    m.set(u, (m.get(u) ?? 0) + 1);
  }
  return [...m]
    .map(([user, count]) => ({ user: user || 'sin dato', count }))
    .sort((a, b) => (a.user === 'sin dato' ? 1 : b.user === 'sin dato' ? -1 : b.count - a.count || a.user.localeCompare(b.user, 'es')));
}

export function registryUsers(products: readonly Product[]): string[] {
  const s = new Set<string>();
  for (const p of products) {
    if (p.audit?.createdBy) s.add(p.audit.createdBy);
    if (p.audit?.updatedBy) s.add(p.audit.updatedBy);
  }
  return [...s].sort((a, b) => a.localeCompare(b, 'es'));
}

export function registryToCsv(rows: readonly RegistryRow[], o: AuditTextOpts = {}): string {
  const dayOf = o.dayOf ?? localDayKey;
  const timeOf = o.timeOf ?? timeOfIso;
  const out = [csvRow(['fecha', 'hora', 'accion', 'persona', 'via', 'codigo', 'producto', 'precio', 'activo'])];
  for (const r of rows) {
    out.push(csvRow([
      r.at ? dayOf(r.at) : '',
      r.at ? timeOf(r.at) : '',
      r.action === 'registro' ? 'registró' : 'cambió',
      r.user ?? 'sin dato',
      r.action === 'registro' ? (r.via ? VIA_LABEL[r.via] : 'sin dato') : '',
      r.product.barcode,
      r.product.name,
      formatPEN(r.product.priceCents),
      r.product.active ? 'sí' : 'no',
    ]));
  }
  return BOM + out.join('\r\n') + '\r\n';
}

// ---- Historial de una ficha ----

export interface HistoryEntry {
  at: string;
  user: string;
  text: string;
}

/**
 * Qué pasó con un producto: alta, cambios de precio y las notas de actividad que lo nombran. Lo más nuevo primero.
 * Las notas se reconocen por el nombre del producto entre comillas o al inicio de «Creó <nombre> (código <código>».
 */
export function productHistory(p: Product, priceChanges: readonly PriceChange[], activity: readonly Pick<ActivityRecord, 'at' | 'user' | 'detail'>[]): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const createdNote = `(código ${p.barcode},`;
  for (const r of activity) {
    if (r.detail.includes(createdNote) || r.detail.includes(`"${p.name}"`) || r.detail.includes(`«${p.name}»`)) {
      out.push({ at: r.at, user: r.user, text: r.detail });
    }
  }
  for (const c of priceChanges) {
    if (c.productId === p.id) out.push({ at: c.createdAt, user: c.user, text: `Precio: ${formatPEN(c.oldPriceCents)} → ${formatPEN(c.newPriceCents)}` });
  }
  if (p.audit?.createdAt && !out.some((e) => e.text.includes(createdNote))) {
    out.push({ at: p.audit.createdAt, user: p.audit.createdBy ?? 'sin dato', text: `Registró el producto${p.audit.createdVia ? ` (${VIA_LABEL[p.audit.createdVia]})` : ''}` });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
