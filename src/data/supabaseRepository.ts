/**
 * `PosRepository` completo con Supabase (bloques 174 a 176):
 * - I (174): negocio y apariencia (logo en Storage), productos (códigos extra, fotos, combos, precios por mayor y
 *   programados, historial de precios), proveedores, clientes y promociones. Las categorías son el texto `category`
 *   de cada producto (no hay tabla aparte, igual que en la app).
 * - II (175): caja (ventas con register_sale, anular, devolver, turnos, efectivo y fiado).
 * - III (176): inventario (ingresos, recepción con vencimiento, ajustes, mermas, conteos, devoluciones a proveedor,
 *   kardex), cambio de precios en lote, importar que crea y actualiza, comprobantes de compra (fotos en el bucket
 *   `purchase-docs`), aplicar/anular, pagos a proveedores, usuarios e invitaciones, PIN (revisado en la base),
 *   autorización con el PIN de otro (permiso de un solo uso) y bitácora.
 * Las pruebas de contrato (`catalogContract`, `cashContract` y `stockContract.test.ts`) corren el mismo juego contra
 * `LocalRepository` y contra esta clase con un cliente falso (`testing/fakeCloudDb.ts`).
 *
 * Reglas: la app valida antes con las mismas funciones que el backend local (`resolveProductSave`, `cleanSupplier`,
 * `promotionProblem`, `settingsProblem`…) y la base vuelve a revisar con sus triggers y RLS (migraciones 0001–0023).
 * El parámetro `user` de cada método no viaja: la base sabe quién es por la sesión (auth.uid()) y lo anota ella.
 */
import type { ProductVia } from '../domain/productAudit';
import { cashMoveFromRow, creditAccountFromRow, creditPaymentFromRow, saleFromRows, saleRpcArgs, shiftFromRow, statementEntryFromRow } from './cloudCashRows';
import { appearanceVersionFromRow, customerFromRow, logoFileName, nameLookup, priceChangeFromRow, productFromRow, productPhotoPath, productSaveRow, promotionFromRow, promotionRow, scheduledPriceFromRow, settingsFromRow, settingsSaveArgs, supplierFromRow, supplierRow } from './cloudRows';
import { activityFromRow, INVITE_PREFIX, inviteIdOf, movementFromRow, purchaseDocFromRows, purchaseDraftArg, supplierPaymentFromRow, userFromTeamRow } from './cloudStockRows';
import { marketPriceFromRow, type MarketPrice } from '../domain/marketPrices';
import { MISSING_MIGRATION_TEXT, must, type CloudDb, type CloudRow, type CloudSelect } from './cloudDb';
import { PosError, type AuthorizeStepResult, type PosRepository, type ProductInput, type SaveProductOptions } from './repository';
import type { ActivityEntry } from '../domain/activity';
import { catalogItemFromRow, catalogItemToRow, cleanCatalogItem, type CatalogBaseItem, type CatalogItemInput } from '../domain/catalogBase';
import { barcodeVariants, isCatalogCode } from '../domain/catalogLookup';
import { suggestedPlan, suggestedPriceText, suggestedProblem, type SuggestedPlan, type SuggestedPriceInput } from '../domain/suggestedPrice';
import { bulkPricePlan, bulkPriceProblem, type BulkPriceInput, type BulkPricePlan } from '../domain/bulkPrice';
import { categoryCountPlan, categoryCountProblem, type CategoryCountEntry, type CategoryCountPlan } from '../domain/categoryCount';
import type { ImportRow } from '../domain/csvImport';
import { importMovementNote, importPlanProblem, importSummaryText, planImport, type ImportAccess, type ImportPlan, type ImportStockMode } from '../domain/importPlan';
import { receiptProblem } from '../domain/inventory';
import type { LoginResult } from '../domain/login';
import type { SupplierPayment } from '../domain/payables';
import type { FinanceEntry } from '../domain/finance';

/** Hasta el bloque 137 los registros financieros solo se guardan en el equipo (backend local). */
export const FINANCE_CLOUD_PENDING = 'Los registros financieros todavía no se guardan en la nube: llegan con la próxima actualización';
import type { PermissionId } from '../domain/permissions';
import { pinProblem } from '../domain/pin';
import { cleanPurchaseDoc, normalizePurchasePhoto, purchaseDocProblem, voidPurchaseProblem, type PurchaseDoc, type PurchaseDocInput } from '../domain/purchaseDocs';
import { supplierReturnProblem, type SupplierReturnInput } from '../domain/supplierReturns';
import { userNameProblem, type User, type UserInput } from '../domain/users';
import { wasteProblem, type WasteReason } from '../domain/waste';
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
import type { Cents, Customer, DocType, NewSaleInput, PaymentMethod, PriceChange, Product, Sale, StockMovement } from '../domain/types';

export interface SupabaseRepositoryOptions {
  now?: () => Date;
  /** Texto al azar para los nombres de archivo del logo. */
  rand?: () => string;
}

export const LOGO_BUCKET = 'branding';
export const PRODUCT_PHOTO_BUCKET = 'products';
export const PURCHASE_PHOTO_BUCKET = 'purchase-docs';
const MAX_VERSIONS = 15;
/** La bitácora trae a lo más estas filas (lo más nuevo). */
const MAX_ACTIVITY_ROWS = 2000;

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

  /** Acceso abierto (bloque 245, migración 0038): ¿las cuentas nuevas entran solas como vendedor? Solo nube. */
  async getOpenAccess(): Promise<boolean> {
    const [row] = await this.select('settings', { limit: 1 });
    return row?.open_access === true;
  }

  /** Lo prende o apaga (solo el dueño: `set_open_access`). Devuelve cómo quedó. */
  async setOpenAccess(on: boolean): Promise<boolean> {
    return (await this.rpc('set_open_access', { p_on: on })) === true;
  }

  /**
   * Altas con su vía (bloque 193/195): `save_products_via` (0036) la deja en la transacción para el trigger. Si la base
   * todavía no tiene la 0036, se guarda igual con `save_products` (sin vía) en vez de fallar.
   */
  private async saveRows(rows: CloudRow[], via?: ProductVia): Promise<string[]> {
    if (via) {
      try {
        return (await this.rpc('save_products_via', { p_products: rows, p_via: via })) as string[];
      } catch (e) {
        if (!(e instanceof PosError) || e.message !== MISSING_MIGRATION_TEXT) throw e;
      }
    }
    return (await this.rpc('save_products', { p_products: rows })) as string[];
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

  async saveProduct(input: ProductInput, _user: string, opts?: SaveProductOptions): Promise<Product> {
    const ctx = { products: await this.rawProducts(), suppliers: await this.listSuppliers() };
    const r = resolveProductSave(ctx, input);
    if ('error' in r) throw new PosError(r.error);
    if (opts?.authorized && r.kind === 'create') {
      // Registrar desde la caja: con «Ver y editar productos» o con el permiso de un solo uso que dejó authorizeStep.
      const p_product = { barcode: r.product.barcode, name: r.product.name, price_cents: r.product.priceCents, stock: r.initialStock, category: r.product.category ?? null };
      let id: string;
      try {
        id = (await this.rpc('quick_register_product_via', { p_product })) as string;
      } catch (e) {
        if (!(e instanceof PosError) || e.message !== MISSING_MIGRATION_TEXT) throw e;
        id = (await this.rpc('quick_register_product', { p_product })) as string;
      }
      return this.productById(id);
    }
    const [id] = r.kind === 'update'
      ? await this.saveRows([productSaveRow(r.product)])
      : await this.saveRows([productSaveRow(r.product, { initialStock: r.initialStock })], opts?.via ?? 'formulario');
    return this.productById(id);
  }

  async importProducts(inputs: ProductInput[], _user: string, opts: { via?: ProductVia } = {}): Promise<Product[]> {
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
    const ids = await this.saveRows(rows, opts.via ?? 'importacion');
    const saved = new Map((await this.rawProducts({ in: { id: ids } })).map((p) => [p.id, p]));
    return ids.map((id) => saved.get(id)).filter((p): p is Product => !!p);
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

  // ───────────── Inventario (bloque 176) ─────────────
  // Las funciones de la base (0002–0011) mueven el stock con la sesión de quien llama y revisan los permisos; la app
  // valida antes con las mismas reglas que el backend local para dar los mismos mensajes.

  private async movementsFrom(rows: CloudRow[]): Promise<StockMovement[]> {
    const nameOf = await this.names();
    return rows.map((r) => movementFromRow(r, nameOf));
  }

  /** El producto, que no sea un combo (su stock es el de sus partes). */
  private async stockProduct(id: string): Promise<Product> {
    const p = await this.productById(id);
    if (p.combo?.length) throw new PosError(`"${p.name}" es un combo: su stock es el de sus partes`);
    return p;
  }

  async addStockMovement(input: { productId: string; type: 'purchase' | 'adjustment'; quantity: number; note?: string; user: string }): Promise<StockMovement> {
    if (!Number.isFinite(input.quantity) || input.quantity === 0) throw new PosError('Cantidad inválida');
    if (input.type === 'purchase' && input.quantity < 0) throw new PosError('Un ingreso debe ser positivo');
    await this.stockProduct(input.productId);
    const row = (await this.rpc('add_stock_movement', {
      p_product_id: input.productId, p_type: input.type, p_quantity: input.quantity, p_note: input.note?.trim() || null,
    })) as CloudRow;
    return (await this.movementsFrom([row]))[0];
  }

  async registerReceipt(input: { lines: { productId: string; quantity: number; expiresOn?: string }[]; supplier?: string; document?: string; user: string }): Promise<StockMovement[]> {
    const problem = receiptProblem(input.lines);
    if (problem) throw new PosError(problem);
    for (const l of input.lines) await this.stockProduct(l.productId);
    const rows = (await this.rpc('register_receipt', {
      p_lines: input.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity, ...(l.expiresOn ? { expires_on: l.expiresOn } : {}) })),
      p_supplier: input.supplier?.trim() || null,
      p_document: input.document?.trim() || null,
    })) as CloudRow[] | null;
    return inInputOrder(await this.movementsFrom(rows ?? []), input.lines);
  }

  async registerWaste(input: { productId: string; quantity: number; reason: WasteReason; note?: string; user: string }): Promise<StockMovement> {
    const p = await this.stockProduct(input.productId);
    const problem = wasteProblem(input, p.unit);
    if (problem) throw new PosError(problem);
    const row = (await this.rpc('register_waste', {
      p_product_id: input.productId, p_quantity: input.quantity, p_reason: input.reason, p_note: input.note?.trim() || null,
    })) as CloudRow;
    return (await this.movementsFrom([row]))[0];
  }

  async returnToSupplier(input: SupplierReturnInput & { user: string }): Promise<StockMovement[]> {
    const products = await this.rawProducts({ in: { id: input.lines.map((l) => l.productId) } });
    const problem = supplierReturnProblem(input, products);
    if (problem) throw new PosError(problem);
    for (const l of input.lines) await this.stockProduct(l.productId);
    const id = (await this.rpc('return_to_supplier', {
      p_supplier: input.supplier.trim(),
      p_lines: input.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })),
      p_reason: input.reason,
      p_document: input.document?.trim() || null,
      p_note: input.note?.trim() || null,
    })) as string;
    const rows = await this.select('stock_movements', { eq: { supplier_return_id: id } });
    return inInputOrder(await this.movementsFrom(rows), input.lines);
  }

  async applyCategoryCount(input: { category: string; entries: CategoryCountEntry[]; reason: string; user: string }): Promise<CategoryCountPlan> {
    const plan = categoryCountPlan(await this.rawProducts(), input.category, input.entries);
    const problem = categoryCountProblem(input.category, input.reason, plan);
    if (problem) throw new PosError(problem);
    await this.rpc('apply_category_count', {
      p_category: input.category.trim(),
      p_counts: input.entries.map((e) => ({ product_id: e.productId, counted: e.counted, ...(e.systemSeen != null ? { system_seen: e.systemSeen } : {}) })),
      p_reason: input.reason.trim(),
    });
    return plan;
  }

  /** Kardex: lo más nuevo primero (de un producto o de todos). */
  async listMovements(productId?: string, limit = 200): Promise<StockMovement[]> {
    const rows = await this.select('stock_movements', {
      ...(productId ? { eq: { product_id: productId } } : {}),
      order: [{ column: 'created_at', ascending: false }, { column: 'id', ascending: false }],
      limit,
    });
    return this.movementsFrom(rows);
  }

  /** Cambio de precios en lote: la vista previa es la misma de la app; la base vuelve a calcular y aplica todo junto. */
  async applyBulkPrices(input: BulkPriceInput, _user: string): Promise<BulkPricePlan> {
    const problem = bulkPriceProblem(input);
    if (problem) throw new PosError(problem);
    const plan = bulkPricePlan(await this.rawProducts(), input);
    if (!plan.apply.length) throw new PosError(plan.blocked.length ? 'Ningún producto se puede cambiar: revisa los avisos' : 'Ningún precio cambia con ese ajuste');
    await this.rpc('bulk_change_prices', {
      p_scope: input.scope.kind,
      p_mode: input.mode,
      p_value: input.value,
      p_category: input.scope.kind === 'category' ? input.scope.category.trim() : null,
      p_supplier: input.scope.kind === 'supplier' ? input.scope.supplierId : null,
      p_apply: true,
    });
    return plan;
  }

  /** Cambios del catálogo base (tabla `catalog_base`, 0035; la lee el personal activo). */
  async listCatalogBase(since?: string): Promise<CatalogBaseItem[]> {
    const rows = await this.select('catalog_base', {
      ...(since ? { gt: { updated_at: since } } : {}),
      order: [{ column: 'updated_at' }, { column: 'id' }],
    });
    return rows.map(catalogItemFromRow);
  }

  /** Vista `market_prices_latest` (0037). Si la base todavía no la tiene, no hay precios (no es un error de la caja). */
  async listMarketPrices(): Promise<MarketPrice[]> {
    const res = await (await this.getDb()).select('market_prices_latest', { order: [{ column: 'barcode' }, { column: 'store' }] });
    if (res.error && ['PGRST205', '42P01'].includes(res.error.code ?? '')) return [];
    return (must(res) ?? []).map(marketPriceFromRow).filter((p): p is MarketPrice => p !== null);
  }

  async importMarketPrices(_prices: MarketPrice[]): Promise<number> {
    throw new PosError('En la nube los precios del mercado se cargan desde la PC: bash scripts/db-apply.sh --precios');
  }

  async findCatalogBase(code: string): Promise<CatalogBaseItem | null> {
    if (!isCatalogCode(code)) return null;
    const rows = await this.select('catalog_base', { in: { barcode: barcodeVariants(code) }, eq: { hidden: false }, limit: 1 });
    return rows[0] ? catalogItemFromRow(rows[0]) : null;
  }

  /** `save_catalog_base_item` (0035): la base revisa que sea el dueño, las reglas y que el código no esté en otro ítem. */
  async saveCatalogBaseItem(input: CatalogItemInput, _user: string): Promise<string> {
    const clean = cleanCatalogItem(input);
    if ('error' in clean) throw new PosError(clean.error);
    return String(await this.rpc('save_catalog_base_item', { p_item: catalogItemToRow(clean.item) }));
  }

  /** Precio sugerido desde el costo: la vista previa es la de la app; la base revisa y aplica todo junto (`apply_suggested_prices`, 0033). */
  async applySuggestedPrices(input: SuggestedPriceInput, _user: string): Promise<SuggestedPlan> {
    const problem = suggestedProblem(input);
    if (problem) throw new PosError(problem);
    const plan = suggestedPlan(await this.rawProducts(), input);
    if (!plan.apply.length) throw new PosError(plan.blocked.length ? 'Ningún producto se puede cambiar: revisa los avisos' : 'Ningún producto necesita precio sugerido');
    const sc = input.scope;
    const scopeName = sc.kind === 'all' ? 'todos los productos' : sc.kind === 'category' ? `categoría ${sc.category.trim()}` : `proveedor ${(await this.listSuppliers()).find((x) => x.id === sc.supplierId)?.name ?? 'borrado'}`;
    await this.rpc('apply_suggested_prices', {
      p_changes: plan.apply.map((r) => ({ product_id: r.productId, price_cents: r.newCents })),
      p_note: suggestedPriceText(input, plan.apply.length, scopeName),
    });
    return plan;
  }

  /**
   * Importar que crea y actualiza: el plan se vuelve a calcular con los productos de ahora y, sin errores, la base
   * crea, cambia y mueve el stock en una sola transacción (`apply_import`, 0026).
   */
  async applyImport(input: { rows: ImportRow[]; mode: ImportStockMode; access: ImportAccess; user: string }): Promise<ImportPlan> {
    const products = await this.rawProducts();
    const plan = planImport(input.rows, products, input.mode, input.access);
    const problem = importPlanProblem(plan);
    if (problem) throw new PosError(problem);
    const ctx = { products: [...products], suppliers: await this.listSuppliers() };
    const rows: CloudRow[] = [];
    const moves: CloudRow[] = [];
    const note = importMovementNote(input.mode);
    plan.lines.forEach((l, i) => {
      const fail = (m: string) => new PosError(`Fila ${l.line} (${l.barcode}): ${m}`);
      if (l.create) {
        const r = resolveProductSave(ctx, { ...l.create, unit: 'und', active: true });
        if ('error' in r) throw fail(r.error);
        if (r.kind !== 'create') throw fail('El código ya existe');
        ctx.products.push({ ...r.product, id: `nuevo-${i}` });
        rows.push(productSaveRow(r.product, { initialStock: r.initialStock, stockNote: 'Stock inicial (importación)' }));
      } else if (l.update) {
        const { productId, movement, ...fields } = l.update;
        const prev = ctx.products.find((p) => p.id === productId);
        if (!prev) throw fail('Producto no encontrado');
        if (Object.keys(fields).length) {
          const r = resolveProductSave(ctx, { ...prev, ...fields });
          if ('error' in r) throw fail(r.error);
          rows.push(productSaveRow(r.product));
        }
        if (movement) {
          if (prev.combo?.length) throw fail(`"${prev.name}" es un combo: su stock es el de sus partes`);
          moves.push({ product_id: productId, type: movement.type, quantity: movement.quantity, note, line: l.line, barcode: l.barcode });
        }
      }
    });
    await this.rpc('apply_import', { p_products: rows, p_moves: moves, p_summary: importSummaryText(plan, input.mode) });
    return plan;
  }

  // ───────────── Comprobantes de compra y pagos a proveedores (bloque 176) ─────────────
  // Las funciones de la 0021 guardan, revisan, aplican y anulan; la foto va al bucket privado «purchase-docs».

  private async docsFrom(docs: CloudRow[]): Promise<PurchaseDoc[]> {
    if (!docs.length) return [];
    const ids = docs.map((d) => String(d.id));
    const lines: CloudRow[] = [];
    const moves: CloudRow[] = [];
    const applied = docs.filter((d) => d.applied_at).map((d) => String(d.id));
    for (let i = 0; i < ids.length; i += 100) lines.push(...(await this.select('purchase_doc_lines', { in: { doc_id: ids.slice(i, i + 100) } })));
    for (let i = 0; i < applied.length; i += 100) {
      moves.push(...(await this.select('stock_movements', { eq: { type: 'purchase' }, in: { purchase_doc_id: applied.slice(i, i + 100) }, order: [{ column: 'created_at' }, { column: 'id' }] })));
    }
    return docs.map((d) => purchaseDocFromRows(d, lines.filter((l) => l.doc_id === d.id), moves.filter((m) => m.purchase_doc_id === d.id).map((m) => String(m.id))));
  }

  private async docRow(id: string): Promise<CloudRow> {
    const [row] = await this.select('purchase_docs', { eq: { id }, limit: 1 });
    if (!row) throw new PosError('Comprobante no encontrado');
    return row;
  }

  async listPurchaseDocs(): Promise<PurchaseDoc[]> {
    const docs = await this.docsFrom(await this.select('purchase_docs'));
    return docs.sort((a, b) => (b.issuedOn || '9999').localeCompare(a.issuedOn || '9999') || b.createdAt.localeCompare(a.createdAt));
  }

  async getPurchaseDoc(id: string): Promise<PurchaseDoc | null> {
    const [doc] = await this.docsFrom(await this.select('purchase_docs', { eq: { id }, limit: 1 }));
    return doc ?? null;
  }

  private async mustDoc(id: string): Promise<PurchaseDoc> {
    const doc = await this.getPurchaseDoc(id);
    if (!doc) throw new PosError('Comprobante no encontrado');
    return doc;
  }

  async savePurchaseDraft(input: PurchaseDocInput, _user: string): Promise<PurchaseDoc> {
    const r = cleanPurchaseDoc(input);
    if ('error' in r) throw new PosError(r.error);
    if (input.id) {
      const prev = await this.mustDoc(input.id);
      if (prev.status !== 'borrador') throw new PosError(`El comprobante ya está ${prev.status}: no se puede editar`);
    }
    const row = (await this.rpc('save_purchase_draft', { p_doc: purchaseDraftArg(input.id, r.doc) })) as CloudRow;
    // Bloque 262: la lectura de la factura va aparte (0040); si no viene, la columna queda como estaba.
    if (r.doc.intake) await this.rpc('set_purchase_intake', { p_id: String(row.id), p_intake: r.doc.intake });
    return this.mustDoc(String(row.id));
  }

  async deletePurchaseDraft(id: string, _user: string): Promise<void> {
    const row = await this.docRow(id);
    if (row.status !== 'borrador') throw new PosError('Solo se descarta un borrador; un comprobante aplicado se anula');
    await this.rpc('delete_purchase_draft', { p_id: id });
    const path = typeof row.photo_path === 'string' ? row.photo_path : null;
    if (path) {
      // Si no se pudo borrar el archivo, solo queda sin usar en el bucket.
      await (await this.getDb()).storage.remove(PURCHASE_PHOTO_BUCKET, [path]);
      this.files.delete(`${PURCHASE_PHOTO_BUCKET}/${path}`);
    }
  }

  async getPurchaseDocPhoto(id: string): Promise<string | null> {
    const [row] = await this.select('purchase_docs', { eq: { id }, limit: 1 });
    const path = typeof row?.photo_path === 'string' ? row.photo_path : null;
    return path ? this.file(PURCHASE_PHOTO_BUCKET, path) : null;
  }

  /** Cada foto nueva con otro nombre (la de un aplicado no se cambia ni se borra en el bucket: es su respaldo). */
  async setPurchaseDocPhoto(id: string, photo: string | null, _user: string): Promise<void> {
    const row = await this.docRow(id);
    const prev = typeof row.photo_path === 'string' ? row.photo_path : null;
    const db = await this.getDb();
    if (photo === null) {
      if (!prev) return;
      if (row.status !== 'borrador') throw new PosError('La foto de un comprobante aplicado es su respaldo: no se quita');
      await this.rpc('set_purchase_doc_photo', { p_id: id, p_path: null });
      await db.storage.remove(PURCHASE_PHOTO_BUCKET, [prev]);
      this.files.delete(`${PURCHASE_PHOTO_BUCKET}/${prev}`);
      return;
    }
    const clean = normalizePurchasePhoto(photo);
    if (!clean) throw new PosError('La foto no es válida o pesa demasiado');
    const path = purchasePhotoPath(id, clean, this.now(), this.rand());
    await this.upload(PURCHASE_PHOTO_BUCKET, path, clean);
    await this.rpc('set_purchase_doc_photo', { p_id: id, p_path: path });
    if (prev && prev !== path && row.status === 'borrador') {
      await db.storage.remove(PURCHASE_PHOTO_BUCKET, [prev]);
      this.files.delete(`${PURCHASE_PHOTO_BUCKET}/${prev}`);
    }
  }

  async applyPurchaseDoc(input: { id: string; updateCosts?: string[]; user: string }): Promise<PurchaseDoc> {
    const doc = await this.mustDoc(input.id);
    if (doc.status === 'aplicado') throw new PosError('Este comprobante ya está aplicado: no se aplica dos veces');
    if (doc.status === 'anulado') throw new PosError('Este comprobante está anulado: regístralo de nuevo si corresponde');
    const today = localDayKey(this.now().toISOString());
    const docs = await this.listPurchaseDocs();
    const problem = purchaseDocProblem(doc, { products: await this.rawProducts(), docs, today });
    if (problem) throw new PosError(`No se puede aplicar: ${problem}`);
    await this.rpc('apply_purchase_doc', { p_id: input.id, p_update_costs: input.updateCosts ?? [] });
    return this.mustDoc(input.id);
  }

  async voidPurchaseDoc(input: { id: string; reason: string; user: string }): Promise<PurchaseDoc> {
    const doc = await this.mustDoc(input.id);
    const problem = voidPurchaseProblem(doc, input.reason);
    if (problem) throw new PosError(problem);
    await this.rpc('void_purchase_doc', { p_id: input.id, p_reason: input.reason.trim() });
    return this.mustDoc(input.id);
  }

  // Registros financieros (bloque 130): la tabla de la nube llega con la migración del bloque 137 (SQL Etapa E).
  async listFinanceEntries(): Promise<FinanceEntry[]> {
    return [];
  }

  async saveFinanceEntry(): Promise<FinanceEntry> {
    throw new PosError(FINANCE_CLOUD_PENDING);
  }

  async voidFinanceEntry(): Promise<FinanceEntry> {
    throw new PosError(FINANCE_CLOUD_PENDING);
  }

  async listSupplierPayments(): Promise<SupplierPayment[]> {
    return (await this.select('supplier_payments', { order: [{ column: 'created_at' }] })).map(supplierPaymentFromRow);
  }

  /** La base revisa saldo, medio, turno y efectivo (y deja la salida de caja) en una transacción. */
  async registerSupplierPayment(input: { docId: string; amountCents: number; method: string; reference?: string; note?: string; user: string }): Promise<SupplierPayment> {
    await this.docRow(input.docId);
    const reference = input.reference?.trim() ?? '';
    const note = input.note?.trim() ?? '';
    const row = (await this.rpc('register_supplier_payment', {
      p_doc_id: input.docId, p_amount_cents: input.amountCents, p_method: input.method, p_reference: reference || null, p_note: note || null,
    })) as CloudRow;
    return supplierPaymentFromRow(row);
  }

  // ───────────── Equipo, PIN y bitácora (bloque 176) ─────────────
  // Quien hace cada cambio es la sesión de Supabase (el `actorId` de la app no viaja); las reglas de 0018 y 0026
  // deciden. El PIN se manda a la base por HTTPS y se guarda como bcrypt: nunca vuelve a la app.

  /** En la nube no hay un «PIN de Admin» que leer: cada usuario tiene el suyo y su hash no sale de la base. */
  async getAdminPinHash(): Promise<string | null> {
    return null;
  }

  async setAdminPinHash(_hash: string): Promise<void> {
    throw new PosError('En la nube no hay PIN de Admin: cada usuario pone su PIN en «Mi PIN» y autoriza con él.');
  }

  async listUsers(): Promise<User[]> {
    const rows = ((await this.rpc('team_members')) as CloudRow[] | null) ?? [];
    return rows.map(userFromTeamRow);
  }

  private async userById(id: string): Promise<User> {
    const u = (await this.listUsers()).find((x) => x.id === id);
    if (!u) throw new PosError('No existe ese usuario');
    return u;
  }

  /**
   * Sin id: invita (correo, nombre, rol y permisos; la persona crea su cuenta con ese correo y el equipo la activa).
   * Con el id de una invitación: la cambia. Con el de un usuario: `save_team_member`.
   */
  async saveUser(input: UserInput, _actorId: string): Promise<User> {
    const users = await this.listUsers();
    const nameProblem = userNameProblem(input.name, users, input.id);
    if (nameProblem) throw new PosError(nameProblem);
    const inviteId = input.id ? inviteIdOf(input.id) : null;
    if (!input.id || inviteId) {
      const before = input.id ? users.find((u) => u.id === input.id) : undefined;
      if (input.id && !before) throw new PosError('Esa invitación ya no está pendiente');
      const email = (input.email ?? before?.email ?? '').trim().toLowerCase();
      if (!email) throw new PosError('En la nube, para crear un usuario escribe su correo: con él creará su cuenta');
      const row = (await this.rpc('save_team_invite', {
        p_id: inviteId, p_email: email, p_name: input.name, p_role: input.role, p_permissions: input.permissions ? [...input.permissions] : null,
      })) as CloudRow;
      return this.userById(`${INVITE_PREFIX}${String(row.id)}`);
    }
    await this.rpc('save_team_member', {
      p_id: input.id, p_name: input.name, p_role: input.role, p_permissions: input.permissions ? [...input.permissions] : null, p_active: input.active ?? null,
    });
    return this.userById(input.id);
  }

  async setUserPin(userId: string, pin: string, _actorId: string): Promise<void> {
    if (inviteIdOf(userId)) throw new PosError('Una invitación no tiene PIN: la persona lo pone al entrar la primera vez');
    const pinBad = pinProblem(pin);
    if (pinBad) throw new PosError(pinBad);
    await this.rpc('set_user_pin', { p_user_id: userId, p_pin: pin });
  }

  async deactivateUser(userId: string, _actorId: string): Promise<User> {
    const inviteId = inviteIdOf(userId);
    if (inviteId) {
      const before = await this.userById(userId);
      await this.rpc('cancel_team_invite', { p_id: inviteId });
      return { ...before, active: false };
    }
    await this.rpc('deactivate_team_member', { p_id: userId });
    return this.userById(userId);
  }

  /**
   * El PIN del ingreso se revisa en la base (`check_my_pin`, 0026) con el bloqueo de 5 errados. Solo el de quien
   * tiene la sesión: la pantalla de ingreso de la nube solo ofrece ese usuario.
   */
  async checkPin(userId: string, pin: string): Promise<LoginResult> {
    const me = (await this.rpc('claim_business_owner')) as CloudRow | null;
    if (!me || String(me.id) !== userId) throw new PosError('En la nube solo entra la persona de la cuenta: para cambiar de usuario, sal de la nube');
    const [r] = ((await this.rpc('check_my_pin', { p_pin: pin })) as CloudRow[] | null) ?? [];
    switch (r?.result) {
      case 'ok': return { kind: 'ok' };
      case 'sin_pin': return { kind: 'needs-pin' };
      case 'errado': return { kind: 'wrong', left: Number(r.attempts_left) };
      case 'bloqueado': return { kind: 'locked', ms: Number(r.wait_seconds) * 1000 };
      default: throw new PosError('La nube respondió algo inesperado al revisar el PIN');
    }
  }

  /** `authorize_action` (0026): con el PIN de otro deja un permiso de un solo uso para la operación siguiente. */
  async authorizeStep(input: { currentId: string | null; authorizerId: string; permission: PermissionId; pin: string }): Promise<AuthorizeStepResult> {
    if (!input.authorizerId) return { ok: false, error: 'Elige quién autoriza' };
    if (inviteIdOf(input.authorizerId)) return { ok: false, error: 'Ese usuario no existe o está desactivado' };
    const [r] = ((await this.rpc('authorize_action', { p_authorizer: input.authorizerId, p_permission: input.permission, p_pin: input.pin || null })) as CloudRow[] | null) ?? [];
    if (!r) throw new PosError('La nube respondió algo inesperado al autorizar');
    if (r.ok !== true) return { ok: false, error: String(r.error ?? 'No se pudo autorizar') };
    return { ok: true, user: await this.userById(input.authorizerId), by: String(r.authorized_by) };
  }

  /** La vista `activity` (0005/0006): ventas, stock, precios, turnos y las anotaciones; lo más nuevo primero. */
  async listActivity(): Promise<ActivityEntry[]> {
    const rows = await this.select('activity', { order: [{ column: 'at', ascending: false }], limit: MAX_ACTIVITY_ROWS });
    return rows.map(activityFromRow);
  }
}

/** Las filas que devuelve la base, en el orden de las líneas que mandó la app. */
function inInputOrder(moves: StockMovement[], lines: { productId: string }[]): StockMovement[] {
  const left = [...moves];
  const out: StockMovement[] = [];
  for (const l of lines) {
    const i = left.findIndex((m) => m.productId === l.productId);
    if (i >= 0) out.push(...left.splice(i, 1));
  }
  return [...out, ...left];
}

/** Ruta de la foto de un comprobante en el bucket «purchase-docs»: `<id>/foto-<fecha>-<azar>.<ext>` (como pide la 0021). */
export function purchasePhotoPath(docId: string, dataUrl: string, now: Date, rand: string): string {
  const ext = /^data:image\/jpe?g/i.test(dataUrl) ? 'jpg' : /^data:image\/webp/i.test(dataUrl) ? 'webp' : 'png';
  return `${docId}/foto-${now.getTime()}-${rand.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'x'}.${ext}`;
}
