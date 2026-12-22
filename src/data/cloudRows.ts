/**
 * De las filas de la base (snake_case, como en supabase/migrations) a los tipos de la app y al revés (bloque 174).
 * Funciones puras: las prueba `cloudRows.test.ts` y las usa `SupabaseRepository`.
 */
import { cleanBulk, type BulkSelling } from '../domain/bulk';
import { cleanProfile, type IgvKind, type ProductProfile } from '../domain/productProfile';
import type { AppearanceData, AppearanceVersion, AppearanceVersionReason } from '../domain/appearanceVersions';
import type { Promotion, PromotionInput } from '../domain/promotions';
import { normalizeSettings, type Settings } from '../domain/settings';
import type { ScheduledPrice, ScheduledPriceStatus } from '../domain/scheduledPrices';
import type { Supplier } from '../domain/suppliers';
import type { Customer, DocType, PriceChange, Product } from '../domain/types';
import type { CloudRow } from './cloudDb';
import { cleanAudit, type ProductVia } from '../domain/productAudit';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
const numOrUndef = (v: unknown): number | undefined => (v == null || v === '' ? undefined : num(v));
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Fecha de Postgres a ISO (`2026-12-17T10:00:00+00:00` → `2026-12-17T10:00:00.000Z`). */
export const isoOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
};

/** Nombre de un usuario por su id (de `team_names()`), o un texto si ya no está. */
export type NameOf = (userId: unknown) => string;

export function nameLookup(rows: CloudRow[] | null | undefined): NameOf {
  const m = new Map<string, string>();
  for (const r of rows ?? []) if (typeof r.id === 'string' && typeof r.display_name === 'string') m.set(r.id, r.display_name);
  return (id) => (typeof id === 'string' && m.get(id)) || (id == null ? 'Sistema' : 'Usuario de la nube');
}

// ───────────── Productos ─────────────

/** `products.bulk` (jsonb de la 0029) a las formas de venta a granel; null si no hay o viene dañado. */
export function bulkFromRow(v: unknown): BulkSelling | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as CloudRow;
  const portions = arr(r.portions).map((x) => x as CloudRow).map((x) => ({
    id: String(x.id ?? ''), name: String(x.name ?? ''), priceCents: num(x.price_cents), grams: num(x.grams),
    ...(x.pieces != null ? { pieces: num(x.pieces) } : {}),
  }));
  const raw: BulkSelling = {
    byWeight: r.by_weight === true, byAmount: r.by_amount === true, portions,
    stockControl: r.stock_control === 'approx' || r.stock_control === 'none' ? r.stock_control : 'exact',
    ...(r.min_amount_cents != null ? { minAmountCents: num(r.min_amount_cents) } : {}),
  };
  const c = cleanBulk(raw, 'kg');
  return 'bulk' in c ? c.bulk : undefined;
}

export function bulkToRow(b: BulkSelling): CloudRow {
  return {
    by_weight: b.byWeight, by_amount: b.byAmount, stock_control: b.stockControl, min_amount_cents: b.minAmountCents ?? null,
    portions: b.portions.map((p) => ({ id: p.id, name: p.name, price_cents: p.priceCents, grams: p.grams, pieces: p.pieces ?? null })),
  };
}

/** Columnas de la ficha en `products` (migración 0031). */
export const PROFILE_COLUMNS = ['brand', 'content', 'note', 'case_units', 'igv_kind', 'perishable', 'shelf_life_days', 'location', 'max_stock', 'aliases', 'sunat_unit'] as const;

/** La ficha de una fila de la base; lo que viene dañado o con el valor de siempre se ignora. */
export function profileFromRow(r: CloudRow, unit: 'und' | 'kg'): ProductProfile {
  const igv = r.igv_kind === 'exonerado' || r.igv_kind === 'inafecto' ? (r.igv_kind as IgvKind) : undefined;
  const c = cleanProfile(
    {
      brand: str(r.brand), content: str(r.content), note: str(r.note), caseUnits: numOrUndef(r.case_units), igv,
      perishable: r.perishable === true ? true : undefined, shelfLifeDays: numOrUndef(r.shelf_life_days),
      location: str(r.location), maxStock: numOrUndef(r.max_stock),
      aliases: arr(r.aliases).filter((a): a is string => typeof a === 'string'), sunatUnit: str(r.sunat_unit),
    },
    { unit },
  );
  return 'profile' in c ? c.profile : {};
}

/** La ficha como columnas de `products` (siempre todas: la base deja exactamente esto). */
export function profileToRow(p: ProductProfile): CloudRow {
  return {
    brand: p.brand ?? null, content: p.content ?? null, note: p.note ?? null, case_units: p.caseUnits ?? null,
    igv_kind: p.igv ?? 'gravado', perishable: p.perishable ?? false, shelf_life_days: p.shelfLifeDays ?? null,
    location: p.location ?? null, max_stock: p.maxStock ?? null, aliases: p.aliases ?? [], sunat_unit: p.sunatUnit ?? null,
  };
}

/** Una fila de la vista `catalog_products` (migración 0023). */
export function productFromRow(r: CloudRow): Product {
  const p: Product = {
    id: String(r.id),
    barcode: String(r.barcode ?? ''),
    name: String(r.name ?? ''),
    priceCents: num(r.price_cents),
    stock: num(r.stock ?? 0),
    unit: r.unit === 'kg' ? 'kg' : 'und',
    active: r.active !== false,
    minStock: num(r.min_stock ?? 0),
  };
  const category = str(r.category);
  if (category) p.category = category;
  const cost = numOrUndef(r.cost_cents);
  if (cost != null) p.costCents = cost;
  const plu = str(r.plu);
  if (plu) p.plu = plu;
  const alts = arr(r.alt_barcodes).filter((c): c is string => typeof c === 'string' && c !== '');
  if (alts.length) p.altBarcodes = alts;
  const supplierId = str(r.supplier_id);
  if (supplierId) p.supplierId = supplierId;
  const tiers = arr(r.wholesale).map((t) => t as CloudRow).map((t) => ({ minQty: num(t.min_qty), priceCents: num(t.price_cents) }));
  if (tiers.length) p.wholesale = tiers.sort((a, b) => a.minQty - b.minQty);
  const combo = arr(r.combo).map((c) => c as CloudRow).map((c) => ({ productId: String(c.product_id), quantity: num(c.quantity) }));
  if (combo.length) p.combo = combo;
  const bulk = bulkFromRow(r.bulk);
  if (bulk && p.unit === 'kg') p.bulk = bulk;
  // Bloque 193 / migración 0036: quién lo registró (la base pone el usuario de la sesión) y el último cambio de la ficha.
  const audit = cleanAudit({
    createdAt: r.created_at != null ? isoOf(r.created_at) : undefined,
    createdBy: r.created_by_name,
    createdVia: r.created_via,
    updatedAt: r.edited_at != null ? isoOf(r.edited_at) : undefined,
    updatedBy: r.edited_by_name,
  });
  if (audit) p.audit = audit;
  return { ...p, ...profileFromRow(r, p.unit) };
}

/**
 * Un producto ya validado (`resolveProductSave`) como lo recibe `save_products`: siempre con todas sus partes (códigos
 * extra, precios por mayor y combo), así la base deja exactamente eso. `stock` solo al crear (stock inicial).
 */
export function productSaveRow(p: Omit<Product, 'id' | 'stock'> & { id?: string }, opts: { initialStock?: number; stockNote?: string; via?: ProductVia } = {}): CloudRow {
  return {
    id: p.id ?? null,
    barcode: p.barcode,
    name: p.name,
    price_cents: p.priceCents,
    cost_cents: p.costCents ?? null,
    unit: p.unit,
    active: p.active,
    category: p.category ?? null,
    plu: p.plu ?? null,
    min_stock: p.minStock,
    supplier_id: p.supplierId ?? null,
    alt_barcodes: p.altBarcodes ?? [],
    wholesale: (p.wholesale ?? []).map((t) => ({ min_qty: t.minQty, price_cents: t.priceCents })),
    combo: (p.combo ?? []).map((c) => ({ product_id: c.productId, quantity: c.quantity })),
    bulk: p.bulk ? bulkToRow(p.bulk) : null,
    ...profileToRow(p),
    // Por dónde se registró (solo al crear). Quién y cuándo los pone la base, no la app.
    ...(p.id ? {} : { stock: opts.initialStock ?? 0, stock_note: opts.stockNote ?? 'Stock inicial', created_via: opts.via ?? 'formulario' }),
  };
}

export function priceChangeFromRow(r: CloudRow, nameOf: NameOf): PriceChange {
  return {
    id: String(r.id),
    productId: String(r.product_id),
    oldPriceCents: num(r.old_price_cents),
    newPriceCents: num(r.new_price_cents),
    user: nameOf(r.user_id),
    createdAt: isoOf(r.created_at),
  };
}

const SCHEDULED_STATUSES: ScheduledPriceStatus[] = ['pendiente', 'aplicado', 'cancelado', 'omitido'];

export function scheduledPriceFromRow(r: CloudRow, nameOf: NameOf): ScheduledPrice {
  const sp: ScheduledPrice = {
    id: String(r.id),
    productId: String(r.product_id),
    priceCents: num(r.price_cents),
    startsOn: String(r.starts_on ?? '').slice(0, 10),
    createdAt: isoOf(r.created_at),
    user: nameOf(r.user_id),
    status: SCHEDULED_STATUSES.includes(r.status as ScheduledPriceStatus) ? (r.status as ScheduledPriceStatus) : 'pendiente',
  };
  const prev = numOrUndef(r.previous_price_cents);
  if (prev != null) sp.previousPriceCents = prev;
  if (str(r.done_at)) sp.doneAt = isoOf(r.done_at);
  if (r.done_by != null) sp.doneBy = nameOf(r.done_by);
  const reason = str(r.reason);
  if (reason) sp.reason = reason;
  return sp;
}

// ───────────── Proveedores, clientes y promociones ─────────────

export function supplierFromRow(r: CloudRow): Supplier {
  const s: Supplier = { id: String(r.id), name: String(r.name ?? '') };
  const phone = str(r.phone);
  if (phone) s.phone = phone;
  const note = str(r.note);
  if (note) s.note = note;
  const lead = numOrUndef(r.lead_days);
  if (lead != null) s.leadDays = lead;
  return s;
}

export function supplierRow(s: Omit<Supplier, 'id'>): CloudRow {
  return { name: s.name, phone: s.phone ?? null, note: s.note ?? null, lead_days: s.leadDays ?? null };
}

export function customerFromRow(r: CloudRow): Customer {
  const c: Customer = { docType: String(r.doc_type) as DocType, docNumber: String(r.doc_number ?? '') };
  const name = str(r.name);
  if (name) c.name = name;
  const limit = numOrUndef(r.credit_limit_cents);
  if (limit != null) c.creditLimitCents = limit;
  return c;
}

export function promotionFromRow(r: CloudRow, nameOf: NameOf): Promotion {
  const p: Promotion = {
    id: String(r.id),
    productId: String(r.product_id),
    kind: r.kind === 'nforx' ? 'nforx' : 'nxm',
    n: num(r.n),
    active: r.active !== false,
    createdBy: nameOf(r.created_by),
    createdAt: isoOf(r.created_at),
  };
  if (p.kind === 'nxm') p.m = num(r.m);
  else p.priceCents = num(r.price_cents);
  const from = str(r.from_day);
  if (from) p.from = from.slice(0, 10);
  const to = str(r.to_day);
  if (to) p.to = to.slice(0, 10);
  return p;
}

export function promotionRow(p: PromotionInput): CloudRow {
  return {
    product_id: p.productId,
    kind: p.kind,
    n: p.n,
    m: p.kind === 'nxm' ? p.m ?? null : null,
    price_cents: p.kind === 'nforx' ? p.priceCents ?? null : null,
    from_day: p.from || null,
    to_day: p.to || null,
    active: p.active,
  };
}

// ───────────── Configuración y apariencia ─────────────

/**
 * La fila de `settings` (más las teclas rápidas y el logo ya bajado como data URL) como `Settings` completo. Lo que
 * falte o venga vacío (`{}` de las columnas jsonb) toma los valores por defecto, como `normalizeSettings`.
 */
export function settingsFromRow(r: CloudRow | null | undefined, quickKeys: CloudRow[], logo: string | null): Settings {
  const s = r ?? {};
  return normalizeSettings({
    businessName: s.business_name,
    ruc: s.ruc,
    address: s.address,
    phone: s.phone,
    ticketFooter: s.ticket_footer,
    theme: s.theme,
    themeDark: s.theme_dark,
    colorMode: s.color_mode,
    scale: s.scale,
    typography: s.typography,
    style: s.style,
    texts: s.texts,
    pricing: s.pricing,
    lookup: s.lookup,
    logo,
    dailyGoalCents: s.daily_goal_cents ?? null,
    minMarginPct: s.min_margin_pct == null ? null : num(s.min_margin_pct),
    quickKeys: [...quickKeys]
      .sort((a, b) => num(a.position) - num(b.position))
      .map((k) => (str(k.label) ? { productId: String(k.product_id), label: String(k.label) } : { productId: String(k.product_id) })),
  });
}

/**
 * Lo que recibe `save_settings` (migración 0023): datos del negocio, apariencia con la ruta del logo en el bucket
 * «branding» (`logoPath`; sin la clave = el logo no cambia) y teclas rápidas.
 */
export function settingsSaveArgs(s: Settings, logoPath: string | null | undefined): CloudRow {
  return {
    business: {
      business_name: s.businessName,
      ruc: s.ruc,
      address: s.address,
      phone: s.phone,
      scale: s.scale,
      daily_goal_cents: s.dailyGoalCents,
      min_margin_pct: s.minMarginPct,
      pricing: s.pricing,
      lookup: s.lookup,
    },
    appearance: {
      ...(logoPath !== undefined ? { logoPath } : {}),
      theme: s.theme,
      themeDark: s.themeDark,
      colorMode: s.colorMode,
      typography: s.typography,
      style: s.style,
      ticketFooter: s.ticketFooter,
      texts: s.texts,
    },
    quick_keys: s.quickKeys.map((k) => ({ product_id: k.productId, label: k.label ?? null })),
  };
}

const REASONS: AppearanceVersionReason[] = ['guardado', 'restaurada', 'importada', 'inicial'];

/** Una fila de `appearance_versions`; `logoOf` da el data URL del logo de esa versión (ya bajado). */
export function appearanceVersionFromRow(r: CloudRow, logoOf: (path: string | null) => string | null): AppearanceVersion {
  const a = (r.appearance && typeof r.appearance === 'object' ? r.appearance : {}) as CloudRow;
  const full = normalizeSettings({
    theme: a.theme,
    themeDark: a.themeDark,
    colorMode: a.colorMode,
    typography: a.typography,
    style: a.style,
    ticketFooter: a.ticketFooter,
    texts: a.texts,
    logo: logoOf(str(a.logoPath) ?? null),
  });
  const appearance: AppearanceData = {
    logo: full.logo,
    theme: full.theme,
    themeDark: full.themeDark,
    colorMode: full.colorMode,
    typography: full.typography,
    style: full.style,
    ticketFooter: full.ticketFooter,
    texts: full.texts,
  };
  const v: AppearanceVersion = {
    id: String(r.id),
    at: isoOf(r.created_at),
    user: String(r.created_by_name ?? 'Sistema'),
    reason: REASONS.includes(r.reason as AppearanceVersionReason) ? (r.reason as AppearanceVersionReason) : 'guardado',
    appearance,
  };
  if (str(r.restored_from)) v.from = isoOf(r.restored_from);
  return v;
}

/** Nombre nuevo para un logo en el bucket «branding» (cada logo con otro nombre: las versiones viejas no cambian). */
export function logoFileName(dataUrl: string, now: Date, rand: string): string {
  const ext = /^data:image\/jpe?g/i.test(dataUrl) ? 'jpg' : /^data:image\/webp/i.test(dataUrl) ? 'webp' : 'png';
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `logo-${stamp}-${rand.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'x'}.${ext}`;
}

/** Ruta de la foto de un producto en el bucket «products»: `<id>/foto-<fecha>.<ext>` (como pide la 0019). */
export function productPhotoPath(productId: string, dataUrl: string, now: Date): string {
  const ext = /^data:image\/jpe?g/i.test(dataUrl) ? 'jpg' : /^data:image\/webp/i.test(dataUrl) ? 'webp' : 'png';
  return `${productId}/foto-${now.getTime()}.${ext}`;
}

// ───────────── Archivos (Storage) ─────────────

/** Los bytes y el tipo de un data URL en base64 (para subirlo a Storage como Blob). */
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; type: string } {
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/]*=*)$/.exec(dataUrl);
  if (!m) throw new Error('El archivo no es un data URL en base64');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: m[1] };
}

/** De los bytes bajados de Storage al data URL que guarda la app. */
export function cloudFileToDataUrl(bytes: Uint8Array, type: string): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${type || 'application/octet-stream'};base64,${btoa(bin)}`;
}
