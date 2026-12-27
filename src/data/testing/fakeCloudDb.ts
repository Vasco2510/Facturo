/**
 * Base de Supabase falsa en memoria (bloque 174), para las pruebas de contrato de `SupabaseRepository` sin red.
 * Imita lo que usa el repositorio: las tablas del catálogo, la vista `catalog_products`, las funciones de la
 * migración 0023 (`save_products`, `save_settings`, `team_names`, `delete_test_product`), los precios programados
 * de 0011 y Storage. No revisa reglas de negocio (eso lo hace la app antes de llamar, y la base real con sus
 * triggers): solo guarda, como lo haría la base con datos ya válidos. Sí imita lo que la base agrega sola: el
 * historial de precios, el stock inicial, la versión de la apariencia y el «on delete set null» del proveedor.
 */
import type { CloudError } from '../cloudAuth';
import { CASH_FUNCTIONS, FakeCash } from './fakeCloudCash';
import { FakeImport, IMPORT_FUNCTIONS } from './fakeCloudImport';
import { FakeStock, STOCK_FUNCTIONS } from './fakeCloudStock';
import type { CloudDb, CloudResult, CloudRow, CloudSelect, CloudValue } from '../cloudDb';
import { PROFILE_COLUMNS } from '../cloudRows';

const NETWORK: CloudError = { message: 'TypeError: Failed to fetch', status: 0 };
const clone = <T>(v: T): T => structuredClone(v);
const ok = <T>(data: T): Promise<CloudResult<T>> => Promise.resolve({ data, error: null });
const fail = <T>(message: string, code = 'P0001'): Promise<CloudResult<T>> => Promise.resolve({ data: null as T, error: { message, code } });

const APPEARANCE_KEYS: [string, string][] = [
  ['logoPath', 'logo_url'], ['theme', 'theme'], ['themeDark', 'theme_dark'], ['colorMode', 'color_mode'],
  ['typography', 'typography'], ['style', 'style'], ['ticketFooter', 'ticket_footer'], ['texts', 'texts'],
];

export class FakeCloudDb implements CloudDb {
  tables: Record<string, CloudRow[]> = {
    products: [], product_codes: [], wholesale_tiers: [], combo_items: [], suppliers: [], promotions: [],
    customers: [], price_changes: [], scheduled_prices: [], appearance_versions: [], quick_keys: [], stock_movements: [],
    sales: [], sale_items: [], payments: [], sale_returns: [], sale_return_items: [], cash_shifts: [], cash_moves: [], credit_payments: [],
    settings: [{
      id: true, business_name: 'Mi Tienda', ruc: '', address: '', phone: '', ticket_footer: '¡Gracias por su compra!',
      currency: 'PEN', theme: {}, theme_dark: {}, color_mode: 'claro', typography: {}, style: {}, texts: {}, scale: {},
      logo_url: null, daily_goal_cents: null, min_margin_pct: null, pricing: {}, lookup: {}, yape: {},
    }],
  };
  /** bucket/ruta → data URL */
  files = new Map<string, string>();
  /** Quién llama (auth.uid()) y los nombres del equipo (team_names()). */
  userId = 'u-duena';
  team: { id: string; display_name: string }[] = [{ id: 'u-duena', display_name: 'Dueña' }];
  /** Sin internet: todo responde como cuando falla el fetch. */
  offline = false;
  /** Funciones que «no existen» (migración sin aplicar). */
  missing = new Set<string>();
  calls: string[] = [];
  private seq = 0;
  /** La caja de la base falsa (ventas, turnos, efectivo y fiado). */
  cash = new FakeCash(this);
  /** Inventario, compras, equipo y bitácora de la base falsa (bloque 176). */
  stock = new FakeStock(this);
  /** La carga de datos del equipo (bloque 177). */
  imports = new FakeImport(this);
  private clock = Date.parse('2026-12-17T15:00:00Z');

  nextId(): string {
    return this.id();
  }

  private id(): string {
    return `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
  }

  nowIso(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  private rows(table: string): CloudRow[] {
    if (table === 'catalog_products') return this.catalogRows();
    if (table === 'activity') return this.stock.activity();
    if (table === 'credit_accounts' || table === 'credit_statement') return this.cash.view(table);
    return (this.tables[table] ??= []);
  }

  /** La vista catalog_products de la 0023. */
  catalogRows(): CloudRow[] {
    const nameOf = (id: unknown) => (id ? this.team.find((t) => t.id === id)?.display_name ?? null : null);
    return this.tables.products.map((p) => ({
      ...p,
      created_by_name: nameOf(p.created_by),
      edited_by_name: nameOf(p.edited_by),
      alt_barcodes: this.tables.product_codes.filter((c) => c.product_id === p.id).map((c) => c.code),
      wholesale: this.tables.wholesale_tiers.filter((t) => t.product_id === p.id)
        .sort((a, b) => Number(a.min_qty) - Number(b.min_qty)).map((t) => ({ min_qty: t.min_qty, price_cents: t.price_cents })),
      combo: this.tables.combo_items.filter((c) => c.combo_id === p.id)
        .sort((a, b) => String(a.part_id).localeCompare(String(b.part_id))).map((c) => ({ product_id: c.part_id, quantity: c.quantity })),
    }));
  }

  private matches(r: CloudRow, q: CloudSelect | undefined): boolean {
    for (const [k, v] of Object.entries(q?.eq ?? {})) if ((r[k] ?? null) !== v) return false;
    for (const [k, list] of Object.entries(q?.in ?? {})) if (!list.includes(r[k] as string | number)) return false;
    for (const [k, list] of Object.entries(q?.contains ?? {})) {
      const have = Array.isArray(r[k]) ? (r[k] as unknown[]) : [];
      if (!list.every((x) => have.includes(x))) return false;
    }
    for (const [k, v] of Object.entries(q?.gt ?? {})) if (!((r[k] as string | number) > v)) return false;
    return true;
  }

  async select(table: string, q?: CloudSelect): Promise<CloudResult<CloudRow[] | null>> {
    this.calls.push(`select:${table}`);
    if (this.offline) return { data: null, error: NETWORK };
    if (this.missing.has(table)) return fail(`Could not find the table 'public.${table}' in the schema cache`, 'PGRST205');
    let out = this.rows(table).filter((r) => this.matches(r, q));
    for (const o of [...(q?.order ?? [])].reverse()) {
      out = [...out].sort((a, b) => {
        const x = a[o.column] as string | number;
        const y = b[o.column] as string | number;
        const c = x < y ? -1 : x > y ? 1 : 0;
        return o.ascending === false ? -c : c;
      });
    }
    if (q?.limit != null) out = out.slice(0, q.limit);
    return ok(clone(out));
  }

  async insert(table: string, row: CloudRow): Promise<CloudResult<CloudRow | null>> {
    this.calls.push(`insert:${table}`);
    if (this.offline) return { data: null, error: NETWORK };
    const r: CloudRow = { id: this.id(), created_at: this.nowIso(), ...clone(row) };
    if (table === 'promotions') r.created_by = this.userId;
    if (table === 'suppliers' && this.tables.suppliers.some((s) => String(s.name).toLowerCase() === String(r.name).toLowerCase())) {
      return fail('duplicate key value violates unique constraint "suppliers_name_key"', '23505');
    }
    this.rows(table).push(r);
    return ok(clone(r));
  }

  async update(table: string, match: Record<string, CloudValue>, patch: CloudRow): Promise<CloudResult<CloudRow[] | null>> {
    this.calls.push(`update:${table}`);
    if (this.offline) return { data: null, error: NETWORK };
    const hit = this.rows(table).filter((r) => this.matches(r, { eq: match }));
    for (const r of hit) Object.assign(r, clone(patch));
    return ok(clone(hit));
  }

  async remove(table: string, match: Record<string, CloudValue>): Promise<CloudResult<null>> {
    this.calls.push(`remove:${table}`);
    if (this.offline) return { data: null, error: NETWORK };
    const gone = this.rows(table).filter((r) => this.matches(r, { eq: match }));
    this.tables[table] = this.rows(table).filter((r) => !gone.includes(r));
    if (table === 'suppliers') {
      for (const p of this.tables.products) if (gone.some((s) => s.id === p.supplier_id)) p.supplier_id = null;
    }
    return ok(null);
  }

  storage: CloudDb['storage'] = {
    upload: async (bucket, path, dataUrl) => {
      this.calls.push(`upload:${bucket}/${path}`);
      if (this.offline) return { data: null, error: NETWORK };
      this.files.set(`${bucket}/${path}`, dataUrl);
      return ok(null);
    },
    download: async (bucket, path) => {
      this.calls.push(`download:${bucket}/${path}`);
      if (this.offline) return { data: null, error: NETWORK };
      return ok(this.files.get(`${bucket}/${path}`) ?? null);
    },
    remove: async (bucket, paths) => {
      this.calls.push(`removeFiles:${bucket}`);
      if (this.offline) return { data: null, error: NETWORK };
      for (const p of paths) this.files.delete(`${bucket}/${p}`);
      return ok(null);
    },
  };

  async rpc(fn: string, args: Record<string, unknown> = {}): Promise<CloudResult<unknown>> {
    this.calls.push(`rpc:${fn}`);
    if (this.offline) return { data: null, error: NETWORK };
    if (this.missing.has(fn)) return fail(`Could not find the function public.${fn} in the schema cache`, 'PGRST202');
    if (CASH_FUNCTIONS.includes(fn)) return this.cash.call(fn, args);
    if (STOCK_FUNCTIONS.includes(fn)) return this.stock.call(fn, args);
    if (IMPORT_FUNCTIONS.includes(fn)) return this.imports.call(args);
    switch (fn) {
      case 'team_names':
        return ok(clone(this.team));
      case 'apply_due_prices':
        return ok(0);
      case 'save_products':
        return ok((args.p_products as CloudRow[]).map((x) => this.saveProduct(x)));
      case 'save_products_via': // 0036: la vía queda en la transacción para el trigger
        // Como en la base, llama a save_products: si esa no existe, tampoco funciona esta.
        if (this.missing.has('save_products')) return fail('Could not find the function public.save_products in the schema cache', 'PGRST202');
        if (!['formulario', 'voz', 'plantilla', 'importacion', 'caja'].includes(String(args.p_via))) return fail('Vía de registro inválida');
        return ok((args.p_products as CloudRow[]).map((x) => this.saveProduct(x, String(args.p_via))));
      case 'schedule_price': {
        const r: CloudRow = {
          id: this.id(), product_id: args.p_product_id, price_cents: args.p_price_cents, starts_on: args.p_starts_on,
          created_at: this.nowIso(), user_id: this.userId, status: 'pendiente', previous_price_cents: null, done_at: null, done_by: null, reason: null,
        };
        this.tables.scheduled_prices.push(r);
        return ok(clone(r));
      }
      case 'cancel_scheduled_price': {
        const r = this.tables.scheduled_prices.find((x) => x.id === args.p_id);
        if (!r) return fail('Precio programado no encontrado');
        if (r.status !== 'pendiente') return fail('Ese precio ya no está pendiente');
        Object.assign(r, { status: 'cancelado', done_at: this.nowIso(), done_by: this.userId });
        return ok(clone(r));
      }
      case 'save_settings':
        this.saveSettings(args.p_settings as CloudRow, String(args.p_reason ?? 'guardado'), (args.p_from as string | null) ?? null);
        return ok(null);
      case 'save_catalog_base_item':
        return this.saveCatalogItem(args.p_item as CloudRow);
      case 'delete_test_product': {
        const id = args.p_id;
        for (const t of ['products', 'product_codes', 'wholesale_tiers', 'price_changes', 'promotions', 'scheduled_prices']) {
          this.tables[t] = this.tables[t].filter((r) => (t === 'products' ? r.id : r.product_id) !== id);
        }
        return ok(null);
      }
      default:
        return fail(`Could not find the function public.${fn} in the schema cache`, 'PGRST202');
    }
  }

  /** save_catalog_base_item de la 0035: solo el dueño; el código no puede estar en otro ítem; queda `edited`. */
  private saveCatalogItem(x: CloudRow): Promise<CloudResult<unknown>> {
    const me = this.stock.members.get(this.userId);
    if (!me || !me.active || me.role !== 'owner') return fail('Solo el dueño corrige el catálogo base');
    const rows = (this.tables.catalog_base ??= []);
    const id = x.id ? String(x.id) : null;
    const code = x.barcode ? String(x.barcode) : null;
    if (code && rows.some((r) => r.barcode === code && r.id !== id)) return fail(`El código ${code} ya está en otro producto del catálogo base`);
    const fields: CloudRow = {
      barcode: code, name: x.name, brand: x.brand ?? null, content: x.content ?? null, category: x.category ?? null,
      unit: x.unit ?? 'und', igv_kind: x.igv_kind ?? 'gravado', perishable: x.perishable ?? false, shelf_life_days: x.shelf_life_days ?? null,
      edited: true, updated_at: this.nowIso(),
    };
    if (!id) {
      const r: CloudRow = { id: this.id(), source: 'manual', source_id: this.id(), hidden: x.hidden ?? false, ...fields };
      rows.push(r);
      return ok(r.id);
    }
    const r = rows.find((y) => y.id === id);
    if (!r) return fail('Producto del catálogo base no encontrado');
    Object.assign(r, fields, x.hidden != null ? { hidden: x.hidden } : {});
    return ok(id);
  }

  /** save_products con un producto ya validado: guarda la fila y sus partes, historial de precio y stock inicial. */
  saveProduct(x: CloudRow, via: string | null = null): string {
    const fields = {
      barcode: x.barcode, name: x.name, price_cents: x.price_cents, cost_cents: x.cost_cents ?? null, unit: x.unit,
      active: x.active, category: x.category ?? null, plu: x.plu ?? null, min_stock: x.min_stock ?? 0, supplier_id: x.supplier_id ?? null,
      bulk: x.bulk ?? null,
      ...Object.fromEntries(PROFILE_COLUMNS.map((c) => [c, x[c] ?? null])),
    };
    let id = x.id as string | null;
    if (!id) {
      id = this.id();
      const stock = Number(x.stock ?? 0);
      // Como el trigger de la 0036: quién lo crea sale de la sesión; la vía, de save_products_via (sin ella, sin dato).
      this.tables.products.push({ id, ...fields, stock, photo_path: null, created_at: this.nowIso(), created_by: this.userId, created_via: via, edited_at: null, edited_by: null });
      if (stock > 0) {
        this.tables.stock_movements.push({ id: this.id(), product_id: id, type: 'purchase', quantity: stock, stock_after: stock, note: x.stock_note, user_id: this.userId, created_at: this.nowIso() });
      }
    } else {
      const p = this.tables.products.find((r) => r.id === id)!;
      if (p.price_cents !== fields.price_cents) {
        this.tables.price_changes.push({ id: this.id(), product_id: id, old_price_cents: p.price_cents, new_price_cents: fields.price_cents, user_id: this.userId, created_at: this.nowIso() });
      }
      const changed = Object.entries(fields).some(([k, v]) => JSON.stringify(p[k] ?? null) !== JSON.stringify(v ?? null));
      Object.assign(p, fields);
      if (changed) Object.assign(p, { edited_at: this.nowIso(), edited_by: this.userId });
    }
    const pid = id;
    this.tables.product_codes = this.tables.product_codes.filter((c) => c.product_id !== pid);
    for (const code of (x.alt_barcodes as string[]) ?? []) this.tables.product_codes.push({ code, product_id: pid, created_at: this.nowIso() });
    this.tables.wholesale_tiers = this.tables.wholesale_tiers.filter((t) => t.product_id !== pid);
    for (const t of (x.wholesale as CloudRow[]) ?? []) this.tables.wholesale_tiers.push({ product_id: pid, min_qty: t.min_qty, price_cents: t.price_cents });
    this.tables.combo_items = this.tables.combo_items.filter((c) => c.combo_id !== pid);
    for (const c of (x.combo as CloudRow[]) ?? []) this.tables.combo_items.push({ combo_id: pid, part_id: c.product_id, quantity: c.quantity });
    return pid;
  }

  private appearanceOf(s: CloudRow): CloudRow {
    return Object.fromEntries(APPEARANCE_KEYS.map(([k, col]) => [k, s[col] ?? null]));
  }

  /** save_settings: negocio, apariencia (con su versión, como el trigger de 0020) y teclas rápidas. */
  private saveSettings(p: CloudRow, reason: string, from: string | null) {
    const s = this.tables.settings[0];
    const b = p.business as CloudRow | undefined;
    if (b) Object.assign(s, clone(b));
    const a = p.appearance as CloudRow | undefined;
    if (a) {
      const before = this.appearanceOf(s);
      for (const [k, col] of APPEARANCE_KEYS) if (k in a) s[col] = clone(a[k]);
      const after = this.appearanceOf(s);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        const name = this.team.find((t) => t.id === this.userId)?.display_name ?? 'Sistema';
        const add = (why: string, appearance: CloudRow, restored: string | null) =>
          this.tables.appearance_versions.push({ id: this.id(), seq: ++this.seq, created_at: this.nowIso(), created_by: this.userId, created_by_name: name, reason: why, restored_from: restored, appearance });
        if (!this.tables.appearance_versions.length) add('inicial', before, null);
        add(reason, after, reason === 'restaurada' ? from : null);
        this.tables.appearance_versions = this.tables.appearance_versions.sort((x, y) => Number(y.seq) - Number(x.seq)).slice(0, 15);
      }
    }
    const keys = p.quick_keys as CloudRow[] | undefined;
    if (keys) this.tables.quick_keys = keys.map((k, i) => ({ position: i + 1, product_id: k.product_id, label: k.label ?? null }));
  }

  /** Para las pruebas: un cliente como lo deja una venta. */
  addCustomer(c: { doc_type: string; doc_number: string; name?: string | null; credit_limit_cents?: number | null }): void {
    this.tables.customers.push({ id: this.id(), created_at: this.nowIso(), name: null, credit_limit_cents: null, ...c });
  }
}
