/**
 * `PosRepository` con Supabase, partes I y II (bloques 174 y 175): caja (ventas con register_sale, anular, devolver, turnos,
 * efectivo y fiado) y, de la parte I, negocio y apariencia (logo en Storage), productos (códigos extra,
 * fotos, combos, precios por mayor y programados, historial de precios), proveedores, clientes y promociones.
 * Las categorías son el texto `category` de cada producto (no hay tabla aparte, igual que en la app).
 *
 * Lo demás (inventario, compras, equipo y bitácora: bloque 176) lanza «Todavía no disponible en la
 * nube». Las pruebas de contrato (`catalogContract.test.ts`) corren el mismo juego contra `LocalRepository` y contra
 * esta clase con un cliente falso (`testing/fakeCloudDb.ts`).
 *
 * Reglas: la app valida antes con las mismas funciones que el backend local (`resolveProductSave`, `cleanSupplier`,
 * `promotionProblem`, `settingsProblem`…) y la base vuelve a revisar con sus triggers y RLS (migraciones 0001–0023).
 * El parámetro `user` de cada método no viaja: la base sabe quién es por la sesión (auth.uid()) y lo anota ella.
 */
import { cashMoveFromRow, creditAccountFromRow, creditPaymentFromRow, saleFromRows, saleRpcArgs, shiftFromRow, statementEntryFromRow } from './cloudCashRows';
import { appearanceVersionFromRow, customerFromRow, logoFileName, nameLookup, priceChangeFromRow, productFromRow, productPhotoPath, productSaveRow, promotionFromRow, promotionRow, scheduledPriceFromRow, settingsFromRow, settingsSaveArgs, supplierFromRow, supplierRow } from './cloudRows';
import { must, notInCloudYet, type CloudDb, type CloudRow, type CloudSelect } from './cloudDb';
import { PosError, type PosRepository, type ProductInput } from './repository';
import type { AppearanceSaveOptions, AppearanceVersion } from '../domain/appearanceVersions';
import { localDayKey } from '../domain/closing';
import { withComboStock } from '../domain/combos';
import { nameProblem } from '../domain/customers';
import { normalizePhoto } from '../domain/productPhoto';
import { resolveProductSave } from '../domain/productSave';
import { promotionProblem, type Promotion, type PromotionInput } from '../domain/promotions';
import { scheduledPriceProblem, type ScheduledPrice } from '../domain/scheduledPrices';
import { normalizeSettings, settingsProblem, trimSettings, type Settings } from '../domain/settings';
import { cleanSupplier, type Supplier, type SupplierInput } from '../domain/suppliers';
import { cleanCount, countTotal, type CashCount } from '../domain/cashCount';
import type { CashMove } from '../domain/cashMoves';
import type { CreditAccount, CreditPayment, StatementEntry } from '../domain/credit';
import type { CashShift } from '../domain/shifts';
import type { Cents, Customer, DocType, NewSaleInput, PaymentMethod, PriceChange, Product, Sale } from '../domain/types';

export interface SupabaseRepositoryOptions {
  now?: () => Date;
  /** Texto al azar para los nombres de archivo del logo. */
  rand?: () => string;
}

export const LOGO_BUCKET = 'branding';
export const PRODUCT_PHOTO_BUCKET = 'products';
const MAX_VERSIONS = 15;

export class SupabaseRepository implements PosRepository {
  private getDb: () => Promise<CloudDb>;
  private now: () => Date;
  private rand: () => string;
  private duePricesChecked = false;
  /** Archivos ya bajados de Storage (bucket/ruta → data URL): el logo y las fotos no se bajan dos veces. */
  private files = new Map<string, string | null>();

  constructor(db: CloudDb | (() => Promise<CloudDb>), opts: SupabaseRepositoryOptions = {}) {
    this.getDb = typeof db === 'function' ? db : async () => db;
    this.now = opts.now ?? (() => new Date());
    this.rand = opts.rand ?? (() => Math.random().toString(36).slice(2, 10));
  }

  // ───────────── Ayudas ─────────────

  private async select(table: string, q?: CloudSelect): Promise<CloudRow[]> {
    return must(await (await this.getDb()).select(table, q)) ?? [];
  }

  private async rpc(fn: string, args?: Record<string, unknown>): Promise<unknown> {
    return must(await (await this.getDb()).rpc(fn, args));
  }

  private async names() {
    return nameLookup((await this.rpc('team_names')) as CloudRow[] | null);
  }

  private async file(bucket: string, path: string): Promise<string | null> {
    const key = `${bucket}/${path}`;
    if (this.files.has(key)) return this.files.get(key) ?? null;
    const data = must(await (await this.getDb()).storage.download(bucket, path));
    this.files.set(key, data);
    return data;
  }

  private async upload(bucket: string, path: string, dataUrl: string): Promise<void> {
    must(await (await this.getDb()).storage.upload(bucket, path, dataUrl));
    this.files.set(`${bucket}/${path}`, dataUrl);
  }

  /** Productos tal como están guardados (un combo con stock 0: el suyo es el de sus partes). */
  private async rawProducts(q?: CloudSelect): Promise<Product[]> {
    return (await this.select('catalog_products', q)).map(productFromRow);
  }

  /** Con un combo, sus partes para calcular cuántos alcanzan. */
  private async withParts(p: Product | null): Promise<Product | null> {
    if (!p?.combo?.length) return p;
    const parts = await this.rawProducts({ in: { id: p.combo.map((c) => c.productId) } });
    return withComboStock([p, ...parts])[0];
  }

  private async productById(id: string): Promise<Product> {
    const [p] = await this.rawProducts({ eq: { id } });
    if (!p) throw new PosError('Producto no encontrado');
    return p;
  }

  /** Los precios programados que ya rigen se aplican en la base (`apply_due_prices`), una vez por sesión. */
  private async applyDuePrices(): Promise<void> {
    if (this.duePricesChecked) return;
    this.duePricesChecked = true;
    try {
      await this.rpc('apply_due_prices');
    } catch {
      // No es grave: se vuelve a intentar en la próxima sesión (o lo hace pg_cron en el servidor).
    }
  }

  // ───────────── Productos ─────────────

  async findProductByBarcode(barcode: string): Promise<Product | null> {
    const code = barcode.trim();
    if (!code) return null;
    let [p] = await this.rawProducts({ eq: { barcode: code, active: true }, limit: 1 });
    if (!p) [p] = await this.rawProducts({ eq: { active: true }, contains: { alt_barcodes: [code] }, limit: 1 });
    return this.withParts(p ?? null);
  }

  async findProductByPlu(plu: string): Promise<Product | null> {
    const [p] = await this.rawProducts({ eq: { plu, active: true, unit: 'kg' }, limit: 1 });
    return p ?? null;
  }

  async listProducts(): Promise<Product[]> {
    await this.applyDuePrices();
    return withComboStock(await this.rawProducts()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async saveProduct(input: ProductInput, _user: string): Promise<Product> {
    const ctx = { products: await this.rawProducts(), suppliers: await this.listSuppliers() };
    const r = resolveProductSave(ctx, input);
    if ('error' in r) throw new PosError(r.error);
    const row = r.kind === 'update' ? productSaveRow(r.product) : productSaveRow(r.product, { initialStock: r.initialStock });
    const [id] = (await this.rpc('save_products', { p_products: [row] })) as string[];
    return this.productById(id);
  }

  async importProducts(inputs: ProductInput[], _user: string): Promise<Product[]> {
    if (!inputs.length) return [];
    const products = await this.rawProducts();
    const ctx = { products, suppliers: await this.listSuppliers() };
    const rows: CloudRow[] = [];
    inputs.forEach((input, i) => {
      const fail = (m: string) => new PosError(`Producto ${i + 1} (${input.barcode}): ${m}`);
      if (input.id) throw new PosError('La importación solo crea productos nuevos');
      const r = resolveProductSave(ctx, input);
      if ('error' in r) throw fail(r.error);
      if (r.kind !== 'create') throw fail('La importación solo crea productos nuevos');
      // Los que vienen después se revisan contra los anteriores de la misma lista (códigos y PLU repetidos).
      products.push({ ...r.product, id: `nuevo-${i}` });
      rows.push(productSaveRow(r.product, { initialStock: r.initialStock, stockNote: 'Stock inicial (importación)' }));
    });
    const ids = (await this.rpc('save_products', { p_products: rows })) as string[];
    const saved = new Map((await this.rawProducts({ in: { id: ids } })).map((p) => [p.id, p]));
    return ids.map((id) => saved.get(id)).filter((p): p is Product => !!p);
  }

  async applyImport(): Promise<never> {
    throw notInCloudYet('importar que crea y actualiza (bloque 177)');
  }

  async getProductPhoto(productId: string): Promise<string | null> {
    const [row] = await this.select('catalog_products', { eq: { id: productId }, limit: 1 });
    const path = typeof row?.photo_path === 'string' ? row.photo_path : null;
    return path ? this.file(PRODUCT_PHOTO_BUCKET, path) : null;
  }

  async setProductPhoto(productId: string, photo: string | null, _user: string): Promise<void> {
    const [row] = await this.select('catalog_products', { eq: { id: productId }, limit: 1 });
    if (!row) throw new PosError('Producto no encontrado');
    const prev = typeof row.photo_path === 'string' ? row.photo_path : null;
    const db = await this.getDb();
    if (photo === null) {
      if (!prev) return;
      must(await db.update('products', { id: productId }, { photo_path: null }));
      // Si no se pudo borrar el archivo, solo queda sin usar en el bucket.
      await db.storage.remove(PRODUCT_PHOTO_BUCKET, [prev]);
      this.files.delete(`${PRODUCT_PHOTO_BUCKET}/${prev}`);
      return;
    }
    const clean = normalizePhoto(photo);
    if (!clean) throw new PosError('La foto no es válida o pesa demasiado');
    const path = productPhotoPath(productId, clean, this.now());
    await this.upload(PRODUCT_PHOTO_BUCKET, path, clean);
    must(await db.update('products', { id: productId }, { photo_path: path }));
    if (prev && prev !== path) {
      await db.storage.remove(PRODUCT_PHOTO_BUCKET, [prev]);
      this.files.delete(`${PRODUCT_PHOTO_BUCKET}/${prev}`);
    }
  }

  async listPriceChanges(productId: string): Promise<PriceChange[]> {
    const rows = await this.select('price_changes', { eq: { product_id: productId }, order: [{ column: 'created_at', ascending: false }] });
    const nameOf = await this.names();
    return rows.map((r) => priceChangeFromRow(r, nameOf));
  }

  async listAllPriceChanges(): Promise<PriceChange[]> {
    const rows = await this.select('price_changes', { order: [{ column: 'created_at', ascending: false }] });
    const nameOf = await this.names();
    return rows.map((r) => priceChangeFromRow(r, nameOf));
  }

  async schedulePrice(input: { productId: string; priceCents: number; startsOn: string; user: string }): Promise<ScheduledPrice> {
    const today = localDayKey(this.now().toISOString());
    const problem = scheduledPriceProblem(input, await this.rawProducts({ eq: { id: input.productId } }), today, await this.listScheduledPrices());
    if (problem) throw new PosError(problem);
    const row = (await this.rpc('schedule_price', { p_product_id: input.productId, p_price_cents: input.priceCents, p_starts_on: input.startsOn })) as CloudRow;
    return scheduledPriceFromRow(row, await this.names());
  }

  async cancelScheduledPrice(id: string, _user: string): Promise<ScheduledPrice> {
    const row = (await this.rpc('cancel_scheduled_price', { p_id: id })) as CloudRow;
    return scheduledPriceFromRow(row, await this.names());
  }

  async listScheduledPrices(): Promise<ScheduledPrice[]> {
    const rows = await this.select('scheduled_prices', { order: [{ column: 'created_at', ascending: false }] });
    const nameOf = await this.names();
    return rows.map((r) => scheduledPriceFromRow(r, nameOf));
  }

  async applyBulkPrices(): Promise<never> {
    throw notInCloudYet('cambio de precios en lote (bloque 176)');
  }

  // ───────────── Clientes ─────────────

  async findCustomer(docType: DocType, docNumber: string): Promise<Customer | null> {
    if (docType === 'NONE') return null;
    const [r] = await this.select('customers', { eq: { doc_type: docType, doc_number: docNumber }, limit: 1 });
    return r ? customerFromRow(r) : null;
  }

  async listCustomers(): Promise<Customer[]> {
    return (await this.select('customers', { order: [{ column: 'created_at' }] })).map(customerFromRow);
  }

  async renameCustomer(input: { docType: DocType; docNumber: string; name: string }): Promise<Customer> {
    const err = nameProblem(input.name);
    if (err) throw new PosError(err);
    const rows = must(await (await this.getDb()).update('customers', { doc_type: input.docType, doc_number: input.docNumber }, { name: input.name.trim() }));
    if (!rows?.length) throw new PosError('Cliente no encontrado');
    return customerFromRow(rows[0]);
  }

  // ───────────── Promociones ─────────────

  async listPromotions(): Promise<Promotion[]> {
    const rows = await this.select('promotions', { order: [{ column: 'created_at' }] });
    const nameOf = await this.names();
    return rows.map((r) => promotionFromRow(r, nameOf));
  }

  async savePromotion(input: PromotionInput & { id?: string }, _user: string): Promise<Promotion> {
    const [product] = await this.rawProducts({ eq: { id: input.productId }, limit: 1 });
    const problem = promotionProblem(input, product);
    if (problem) throw new PosError(problem);
    const clean: PromotionInput = {
      productId: input.productId, kind: input.kind, n: input.n, active: input.active,
      ...(input.kind === 'nxm' ? { m: input.m } : { priceCents: input.priceCents }),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
    };
    const db = await this.getDb();
    let row: CloudRow | null | undefined;
    if (input.id) {
      const rows = must(await db.update('promotions', { id: input.id }, promotionRow(clean)));
      if (!rows?.length) throw new PosError('Promoción no encontrada');
      row = rows[0];
    } else {
      row = must(await db.insert('promotions', promotionRow(clean)));
    }
    if (!row) throw new PosError('La nube no devolvió la promoción guardada');
    return promotionFromRow(row, await this.names());
  }

  // ───────────── Proveedores ─────────────

  async listSuppliers(): Promise<Supplier[]> {
    return (await this.select('suppliers')).map(supplierFromRow).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async saveSupplier(input: SupplierInput, _user: string): Promise<Supplier> {
    const r = cleanSupplier(input, await this.listSuppliers());
    if ('error' in r) throw new PosError(r.error);
    const db = await this.getDb();
    if (input.id) {
      const rows = must(await db.update('suppliers', { id: input.id }, supplierRow(r.supplier)));
      if (!rows?.length) throw new PosError('Proveedor no encontrado');
      return supplierFromRow(rows[0]);
    }
    const row = must(await db.insert('suppliers', supplierRow(r.supplier)));
    if (!row) throw new PosError('La nube no devolvió el proveedor guardado');
    return supplierFromRow(row);
  }

  /** En la base, los productos que lo tenían quedan sin proveedor (on delete set null). */
  async deleteSupplier(id: string, _user: string): Promise<void> {
    const [row] = await this.select('suppliers', { eq: { id }, limit: 1 });
    if (!row) throw new PosError('Proveedor no encontrado');
    must(await (await this.getDb()).remove('suppliers', { id }));
  }

  // ───────────── Configuración y apariencia ─────────────

  private async settingsRow(): Promise<CloudRow | undefined> {
    const [row] = await this.select('settings', { limit: 1 });
    return row;
  }

  async getSettings(): Promise<Settings> {
    const row = await this.settingsRow();
    const keys = await this.select('quick_keys', { order: [{ column: 'position' }] });
    const path = typeof row?.logo_url === 'string' ? row.logo_url : null;
    return settingsFromRow(row, keys, path ? await this.file(LOGO_BUCKET, path) : null);
  }

  /**
   * Valida como el backend local y guarda todo con `save_settings` (una transacción). Un logo nuevo se sube antes al
   * bucket «branding» con otro nombre (las versiones viejas siguen viendo el suyo); si es uno que ya está subido, se
   * usa esa ruta.
   */
  async saveSettings(settings: Settings, _user?: string, opts?: AppearanceSaveOptions): Promise<Settings> {
    const clean = trimSettings(normalizeSettings(settings));
    const problem = settingsProblem(clean);
    if (problem) throw new PosError(problem);
    const row = await this.settingsRow();
    const current = typeof row?.logo_url === 'string' ? row.logo_url : null;
    let logoPath: string | null | undefined;
    if (clean.logo === null) {
      logoPath = current ? null : undefined;
    } else if (current && (await this.file(LOGO_BUCKET, current)) === clean.logo) {
      logoPath = undefined;
    } else {
      const known = [...this.files.entries()].find(([k, v]) => k.startsWith(`${LOGO_BUCKET}/`) && v === clean.logo);
      if (known) {
        logoPath = known[0].slice(LOGO_BUCKET.length + 1);
      } else {
        logoPath = logoFileName(clean.logo, this.now(), this.rand());
        await this.upload(LOGO_BUCKET, logoPath, clean.logo);
      }
    }
    await this.rpc('save_settings', {
      p_settings: settingsSaveArgs(clean, logoPath),
      p_reason: opts?.reason ?? 'guardado',
      p_from: opts?.reason === 'restaurada' ? opts.from ?? null : null,
    });
    return this.getSettings();
  }

  async listAppearanceVersions(): Promise<AppearanceVersion[]> {
    const rows = await this.select('appearance_versions', { order: [{ column: 'seq', ascending: false }], limit: MAX_VERSIONS });
    const logos = new Map<string, string | null>();
    for (const r of rows) {
      const p = (r.appearance as CloudRow | null)?.logoPath;
      if (typeof p === 'string' && p && !logos.has(p)) logos.set(p, await this.file(LOGO_BUCKET, p));
    }
    return rows.map((r) => appearanceVersionFromRow(r, (p) => (p ? logos.get(p) ?? null : null)));
  }

  // ───────────── Caja: ventas, turnos, efectivo y fiado (bloque 175) ─────────────
  // La base valida y calcula todo (register_sale, void_sale, return_items…, migraciones 0002–0010) con la sesión de
  // quien llama: el cajero, el «user» de cada método y los permisos (descuentos, anular, devolver) los pone ella.

  /** Ventas completas (líneas, pagos, cliente y devoluciones) a partir de sus filas, en el mismo orden. */
  private async salesFrom(sales: CloudRow[]): Promise<Sale[]> {
    if (!sales.length) return [];
    const ids = sales.map((s) => String(s.id));
    const byIds = async (table: string, column: string, values: string[]) => {
      const out: CloudRow[] = [];
      for (let i = 0; i < values.length; i += 100) out.push(...(await this.select(table, { in: { [column]: values.slice(i, i + 100) } })));
      return out;
    };
    const [items, payments, returns] = await Promise.all([byIds('sale_items', 'sale_id', ids), byIds('payments', 'sale_id', ids), byIds('sale_returns', 'sale_id', ids)]);
    const returnItems = await byIds('sale_return_items', 'return_id', returns.map((r) => String(r.id)));
    const customerIds = [...new Set(sales.map((s) => s.customer_id).filter((c): c is string => typeof c === 'string'))];
    const customers = new Map((await byIds('customers', 'id', customerIds)).map((c) => [String(c.id), c]));
    const nameOf = await this.names();
    return sales.map((s) => {
      const id = String(s.id);
      const rs = returns.filter((r) => r.sale_id === id);
      return saleFromRows({
        sale: s,
        items: items.filter((i) => i.sale_id === id),
        payments: payments.filter((p) => p.sale_id === id),
        returns: rs,
        returnItems: returnItems.filter((ri) => rs.some((r) => r.id === ri.return_id)),
        customer: typeof s.customer_id === 'string' ? customers.get(s.customer_id) ?? null : null,
      }, nameOf);
    });
  }

  private async saleById(id: string): Promise<Sale> {
    const [sale] = await this.salesFrom(await this.select('sales', { eq: { id }, limit: 1 }));
    if (!sale) throw new PosError('Venta no encontrada');
    return sale;
  }

  async registerSale(input: NewSaleInput): Promise<Sale> {
    if (input.lines.length === 0) throw new PosError('El carrito está vacío');
    const row = (await this.rpc('register_sale', saleRpcArgs(input))) as CloudRow;
    return this.saleById(String(row.id));
  }

  async voidSale(saleId: string, reason: string, _user: string): Promise<Sale> {
    const why = reason.trim();
    if (why.length < 3) throw new PosError('Escribe el motivo de la anulación');
    if (why.length > 200) throw new PosError('El motivo es muy largo (máx. 200 caracteres)');
    await this.rpc('void_sale', { p_sale_id: saleId, p_reason: why });
    return this.saleById(saleId);
  }

  async returnItems(input: { saleId: string; lines: { productId: string; quantity: number }[]; reason: string; refundMethod: PaymentMethod; user: string }): Promise<Sale> {
    const why = input.reason.trim();
    if (why.length < 3) throw new PosError('Escribe el motivo de la devolución');
    if (why.length > 200) throw new PosError('El motivo es muy largo (máx. 200 caracteres)');
    await this.rpc('return_items', {
      p_sale_id: input.saleId,
      p_lines: input.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })),
      p_reason: why,
      p_refund_method: input.refundMethod,
    });
    return this.saleById(input.saleId);
  }

  /** Las últimas ventas, la más nueva primero (con las anuladas). */
  async listSales(limit = 50): Promise<Sale[]> {
    const rows = await this.select('sales', { order: [{ column: 'created_at', ascending: false }, { column: 'number', ascending: false }], limit });
    return this.salesFrom(rows);
  }

  // Turnos y efectivo

  async getOpenShift(): Promise<CashShift | null> {
    const [row] = await this.select('cash_shifts', { eq: { closed_at: null }, limit: 1 });
    return row ? shiftFromRow(row) : null;
  }

  async listShifts(limit = 30): Promise<CashShift[]> {
    return (await this.select('cash_shifts', { order: [{ column: 'opened_at', ascending: false }], limit })).map(shiftFromRow);
  }

  async openShift(input: { openingFloatCents: Cents; user: string }): Promise<CashShift> {
    if (!Number.isInteger(input.openingFloatCents) || input.openingFloatCents < 0) throw new PosError('Fondo inicial inválido');
    return shiftFromRow((await this.rpc('open_shift', { p_opening_float_cents: input.openingFloatCents })) as CloudRow);
  }

  async closeShift(input: { countedCents: Cents; note?: string; user: string; count?: CashCount }): Promise<CashShift> {
    if (!Number.isInteger(input.countedCents) || input.countedCents < 0) throw new PosError('Monto contado inválido');
    let count: CashCount | undefined;
    if (input.count) {
      const c = cleanCount(input.count);
      if ('error' in c) throw new PosError(c.error);
      if (countTotal(c.count) !== input.countedCents) throw new PosError('El conteo por billetes y monedas no suma lo contado');
      if (Object.keys(c.count).length > 0) count = c.count;
    }
    const note = input.note?.trim() ?? '';
    if (note.length > 200) throw new PosError('La nota es muy larga (máx. 200 caracteres)');
    return shiftFromRow((await this.rpc('close_shift', { p_counted_cents: input.countedCents, p_note: note || null, p_count: count ?? null })) as CloudRow);
  }

  async registerCashMove(input: { direction: 'in' | 'out'; amountCents: number; reason: string; user: string }): Promise<CashMove> {
    const row = (await this.rpc('register_cash_move', { p_direction: input.direction, p_amount_cents: input.amountCents, p_reason: input.reason.trim() })) as CloudRow;
    return cashMoveFromRow(row, await this.names());
  }

  async listCashMoves(): Promise<CashMove[]> {
    const rows = await this.select('cash_moves', { order: [{ column: 'created_at' }] });
    const nameOf = await this.names();
    return rows.map((r) => cashMoveFromRow(r, nameOf));
  }

  // Fiado

  async listCreditAccounts(): Promise<CreditAccount[]> {
    const rows = await this.select('credit_accounts');
    return rows.map(creditAccountFromRow).sort((x, y) => y.balanceCents - x.balanceCents || x.name.localeCompare(y.name, 'es'));
  }

  async creditStatement(docType: DocType, docNumber: string): Promise<StatementEntry[]> {
    if (docType === 'NONE') return [];
    const rows = await this.select('credit_statement', { eq: { doc_type: docType, doc_number: docNumber }, order: [{ column: 'at' }] });
    return rows.map(statementEntryFromRow);
  }

  async listCreditPayments(): Promise<CreditPayment[]> {
    const rows = await this.select('credit_payments', { order: [{ column: 'created_at' }] });
    const ids = [...new Set(rows.map((r) => String(r.customer_id)))];
    const customers = new Map<string, CloudRow>();
    for (let i = 0; i < ids.length; i += 100) {
      for (const c of await this.select('customers', { in: { id: ids.slice(i, i + 100) } })) customers.set(String(c.id), c);
    }
    return rows.map((r) => creditPaymentFromRow(r, customers.get(String(r.customer_id))));
  }

  async registerCreditPayment(input: { docType: DocType; docNumber: string; amountCents: number; method: PaymentMethod; reference?: string; note?: string; user: string }): Promise<CreditPayment> {
    if (input.docType === 'NONE') throw new PosError('Cliente sin documento');
    const reference = input.reference?.trim() ?? '';
    const note = input.note?.trim() ?? '';
    if (reference.length > 60) throw new PosError('La referencia es muy larga (máx. 60 caracteres)');
    if (note.length > 200) throw new PosError('La nota es muy larga (máx. 200 caracteres)');
    const row = (await this.rpc('register_credit_payment', {
      p_doc_type: input.docType, p_doc_number: input.docNumber, p_amount_cents: input.amountCents, p_method: input.method,
      p_reference: reference || null, p_note: note || null,
    })) as CloudRow;
    const [customer] = await this.select('customers', { eq: { id: String(row.customer_id) }, limit: 1 });
    return creditPaymentFromRow(row, customer);
  }

  async setCreditLimit(input: { docType: DocType; docNumber: string; limitCents: number | null; user: string }): Promise<Customer> {
    if (input.limitCents != null && (!Number.isInteger(input.limitCents) || input.limitCents < 0)) throw new PosError('Tope de fiado inválido');
    return customerFromRow((await this.rpc('set_credit_limit', { p_doc_type: input.docType, p_doc_number: input.docNumber, p_limit_cents: input.limitCents })) as CloudRow);
  }

  // ───────────── Todavía no en la nube (bloque 176) ─────────────

  async listPurchaseDocs(): Promise<never> { throw notInCloudYet('comprobantes de compra (bloque 176)'); }
  async getPurchaseDoc(): Promise<never> { throw notInCloudYet('comprobantes de compra (bloque 176)'); }
  async savePurchaseDraft(): Promise<never> { throw notInCloudYet('comprobantes de compra (bloque 176)'); }
  async deletePurchaseDraft(): Promise<never> { throw notInCloudYet('comprobantes de compra (bloque 176)'); }
  async getPurchaseDocPhoto(): Promise<never> { throw notInCloudYet('fotos de comprobantes (bloque 176)'); }
  async setPurchaseDocPhoto(): Promise<never> { throw notInCloudYet('fotos de comprobantes (bloque 176)'); }
  async applyPurchaseDoc(): Promise<never> { throw notInCloudYet('aplicar comprobantes (bloque 176)'); }
  async voidPurchaseDoc(): Promise<never> { throw notInCloudYet('anular comprobantes (bloque 176)'); }
  async listSupplierPayments(): Promise<never> { throw notInCloudYet('pagos a proveedores (bloque 176)'); }
  async registerSupplierPayment(): Promise<never> { throw notInCloudYet('pagos a proveedores (bloque 176)'); }
  async addStockMovement(): Promise<never> { throw notInCloudYet('ingresos y ajustes de stock (bloque 176)'); }
  async registerReceipt(): Promise<never> { throw notInCloudYet('recepción de mercadería (bloque 176)'); }
  async registerWaste(): Promise<never> { throw notInCloudYet('mermas (bloque 176)'); }
  async returnToSupplier(): Promise<never> { throw notInCloudYet('devoluciones a proveedor (bloque 176)'); }
  async applyCategoryCount(): Promise<never> { throw notInCloudYet('conteo por categoría (bloque 176)'); }
  async listMovements(): Promise<never> { throw notInCloudYet('kardex (bloque 176)'); }
  async getAdminPinHash(): Promise<never> { throw notInCloudYet('PIN de Admin (bloque 176)'); }
  async setAdminPinHash(): Promise<never> { throw notInCloudYet('PIN de Admin (bloque 176)'); }
  async listUsers(): Promise<never> { throw notInCloudYet('usuarios del equipo (bloque 176)'); }
  async saveUser(): Promise<never> { throw notInCloudYet('usuarios del equipo (bloque 176)'); }
  async setUserPin(): Promise<never> { throw notInCloudYet('PIN de los usuarios (bloque 176)'); }
  async deactivateUser(): Promise<never> { throw notInCloudYet('usuarios del equipo (bloque 176)'); }
  async listActivity(): Promise<never> { throw notInCloudYet('bitácora (bloque 176)'); }
}
