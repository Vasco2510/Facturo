import type { ActivityEntry } from '../domain/activity';
import type { MarketPrice } from '../domain/marketPrices';
import type { ProductVia } from '../domain/productAudit';
import type { User, UserInput } from '../domain/users';
import type { LoginResult } from '../domain/login';
import type { PermissionId } from '../domain/permissions';
import type { CashCount } from '../domain/cashCount';
import type { CashShift } from '../domain/shifts';
import type { Settings } from '../domain/settings';
import type { AppearanceSaveOptions, AppearanceVersion } from '../domain/appearanceVersions';
import type { PurchaseDoc, PurchaseDocInput } from '../domain/purchaseDocs';
import type { SupplierPayment } from '../domain/payables';
import type { FinanceEntry, FinanceInput } from '../domain/finance';
import type { Promotion, PromotionInput } from '../domain/promotions';
import type { Supplier, SupplierInput } from '../domain/suppliers';
import type { CreditAccount, CreditPayment, StatementEntry } from '../domain/credit';
import type { WasteReason } from '../domain/waste';
import type { BulkPriceInput, BulkPricePlan } from '../domain/bulkPrice';
import type { SuggestedPlan, SuggestedPriceInput } from '../domain/suggestedPrice';
import type { CatalogBaseItem, CatalogItemInput } from '../domain/catalogBase';
import type { ScheduledPrice } from '../domain/scheduledPrices';
import type { CategoryCountEntry, CategoryCountPlan } from '../domain/categoryCount';
import type { CashMove } from '../domain/cashMoves';
import type { ImportRow } from '../domain/csvImport';
import type { ImportAccess, ImportPlan, ImportStockMode } from '../domain/importPlan';
import type { SupplierReturnInput } from '../domain/supplierReturns';
import type { Cents, Customer, DocType, PaymentMethod, NewSaleInput, PriceChange, Product, Sale, StockMovement } from '../domain/types';

/**
 * Contrato de datos de la caja. Hoy existe una implementación local (localStorage)
 * para trabajar sin cuentas; la de Supabase debe cumplir exactamente lo mismo.
 */
export interface PosRepository {
  findProductByBarcode(barcode: string): Promise<Product | null>;
  /** Producto a granel por su código de balanza (PLU). */
  findProductByPlu(plu: string): Promise<Product | null>;
  listProducts(): Promise<Product[]>;
  /**
   * Crea o edita. El stock nunca cambia aquí (solo por movimientos). Si cambia el precio, guarda un
   * PriceChange. Los productos no se borran: se desactivan con active = false.
   */
  saveProduct(product: ProductInput, user: string, opts?: SaveProductOptions): Promise<Product>;
  /** Alta masiva de productos nuevos (importación CSV): todo o nada. */
  importProducts(products: ProductInput[], user: string, opts?: { via?: ProductVia }): Promise<Product[]>;
  /**
   * Importar que crea y actualiza (bloque 114): vuelve a calcular `planImport` con los productos de ahora y, si
   * ninguna fila tiene error, crea los nuevos, cambia los campos (precio con historial) y deja el stock como
   * movimiento (ajuste o ingreso según `mode`). Todo o nada, una sola escritura. Devuelve el plan aplicado.
   */
  applyImport(input: { rows: ImportRow[]; mode: ImportStockMode; access: ImportAccess; user: string }): Promise<ImportPlan>;
  /** Foto del producto (bloque 112) o null. Se guarda aparte de los datos del producto. */
  getProductPhoto(productId: string): Promise<string | null>;
  /** Pone (data URL ya reducido) o quita (null) la foto de un producto; queda en la bitácora. */
  setProductPhoto(productId: string, photo: string | null, user: string): Promise<void>;
  /** Comprobantes de compra (bloque 123), el más nuevo primero. */
  listPurchaseDocs(): Promise<PurchaseDoc[]>;
  getPurchaseDoc(id: string): Promise<PurchaseDoc | null>;
  /** Crea o edita un borrador; solo revisa la forma. Un aplicado o anulado no se edita. */
  savePurchaseDraft(input: PurchaseDocInput, user: string): Promise<PurchaseDoc>;
  /** Descarta un borrador y su foto. */
  deletePurchaseDraft(id: string, user: string): Promise<void>;
  /** Foto del comprobante (aparte del estado) o null. Se puede quitar solo de un borrador. */
  getPurchaseDocPhoto(id: string): Promise<string | null>;
  setPurchaseDocPhoto(id: string, photo: string | null, user: string): Promise<void>;
  /**
   * Aplica un borrador sin errores (bloque 125): recepción con proveedor y documento, costos elegidos en
   * `updateCosts` (ids de producto) y estado aplicado, todo o nada. No se aplica dos veces.
   */
  applyPurchaseDoc(input: { id: string; updateCosts?: string[]; user: string }): Promise<PurchaseDoc>;
  /** Anula un comprobante aplicado: revierte cada ingreso con un ajuste y guarda el motivo. */
  voidPurchaseDoc(input: { id: string; reason: string; user: string }): Promise<PurchaseDoc>;
  /** Pagos a proveedores de los comprobantes a crédito (bloque 127), del más antiguo al más nuevo. */
  listSupplierPayments(): Promise<SupplierPayment[]>;
  /**
   * Pago (parcial o total) de un comprobante aplicado a crédito. En efectivo exige un turno abierto con dinero
   * suficiente y deja la salida de caja en ese turno; todo en una sola escritura. No paga más que el saldo.
   */
  registerSupplierPayment(input: { docId: string; amountCents: number; method: string; reference?: string; note?: string; user: string }): Promise<SupplierPayment>;
  /** Registros financieros guardados (bloque 130), también los anulados; los automáticos los arma `autoFinanceEntries`. */
  listFinanceEntries(): Promise<FinanceEntry[]>;
  /** Crea un registro, o lo corrige si trae `id` (guarda el antes en `history`). */
  saveFinanceEntry(input: FinanceInput & { id?: string }, user: string): Promise<FinanceEntry>;
  /** Anula un registro con su motivo: nunca se borra. */
  voidFinanceEntry(input: { id: string; reason: string; user: string }): Promise<FinanceEntry>;
  /** Cambios de precio, el más reciente primero. */
  listPriceChanges(productId: string): Promise<PriceChange[]>;
  /** Todos los cambios de precio, el más nuevo primero (bloque 83). */
  listAllPriceChanges(): Promise<PriceChange[]>;
  /** Ingreso de mercadería (+) o ajuste (+/-). Siempre deja un movimiento de stock. */
  addStockMovement(input: { productId: string; type: 'purchase' | 'adjustment'; quantity: number; note?: string; user: string }): Promise<StockMovement>;
  /**
   * Recepción de mercadería: un movimiento `purchase` por línea, todo o nada.
   * La nota de cada movimiento lleva proveedor y documento.
   */
  /** `expiresOn` (AAAA-MM-DD) por línea es opcional: el vencimiento de lo recibido. */
  registerReceipt(input: { lines: { productId: string; quantity: number; expiresOn?: string }[]; supplier?: string; document?: string; user: string }): Promise<StockMovement[]>;
  findCustomer(docType: DocType, docNumber: string): Promise<Customer | null>;
  listCustomers(): Promise<Customer[]>;
  /** Promociones por cantidad. No se borran: se desactivan (las ventas guardan cuál se aplicó). */
  listPromotions(): Promise<Promotion[]>;
  savePromotion(input: PromotionInput & { id?: string }, user: string): Promise<Promotion>;
  /** Proveedores, por nombre. El nombre no se repite (sin importar mayúsculas). */
  listSuppliers(): Promise<Supplier[]>;
  saveSupplier(input: SupplierInput, user: string): Promise<Supplier>;
  /** Quita un proveedor de la lista; los productos que lo tenían como habitual quedan sin proveedor. Las recepciones no cambian. */
  deleteSupplier(id: string, user: string): Promise<void>;
  /** Corrige el nombre guardado del cliente. Las ventas ya hechas conservan el nombre con que se emitieron. */
  /** Fiado (bloque 58): quién debe, estado de cuenta, abonos y tope por cliente. */
  /** Merma con motivo (bloque 62): sale del stock y queda en el kardex con su costo de ese momento. */
  registerWaste(input: { productId: string; quantity: number; reason: WasteReason; note?: string; user: string }): Promise<StockMovement>;
  /** Devolución a proveedor (bloque 66). */
  returnToSupplier(input: SupplierReturnInput & { user: string }): Promise<StockMovement[]>;
  /** Entradas y salidas de efectivo del turno (bloque 65). */
  registerCashMove(input: { direction: 'in' | 'out'; amountCents: number; reason: string; user: string }): Promise<CashMove>;
  listCashMoves(): Promise<CashMove[]>;
  /** Cambio de precios en lote (bloque 63). */
  applyBulkPrices(input: BulkPriceInput, user: string): Promise<BulkPricePlan>;
  /** Precio sugerido desde el costo (bloque 156): también a los inactivos (los de la plantilla); no activa ninguno. */
  applySuggestedPrices(input: SuggestedPriceInput, user: string): Promise<SuggestedPlan>;
  /**
   * Catálogo base (bloque 188): los cambios con `updated_at` posterior a `since` (todo si no se da), incluidos los ocultos
   * para sacarlos de la copia del celular, del más viejo al más nuevo. Local: vacío (el catálogo vive en la nube).
   */
  listCatalogBase(since?: string): Promise<CatalogBaseItem[]>;
  /** Un ítem visible del catálogo base por código (con sus variantes UPC/EAN), o null. Local: null. */
  findCatalogBase(code: string): Promise<CatalogBaseItem | null>;
  /**
   * Precios del mercado (bloque 228): la última lectura de cada tienda y código. Local: lo importado en este equipo
   * (archivo del recolector `npm run precios:mercado`); nube: la vista `market_prices_latest` (0037; vacío si falta).
   */
  listMarketPrices(): Promise<MarketPrice[]>;
  /** Local: junta un archivo del recolector con lo anterior y devuelve cuántas lecturas quedan. Nube: se cargan con `db-apply.sh --precios`. */
  importMarketPrices(prices: MarketPrice[]): Promise<number>;
  /** Corrige (con `id`), oculta o agrega a mano un ítem del catálogo base (bloque 189). Solo el dueño; local: no hay. Devuelve el id. */
  saveCatalogBaseItem(input: CatalogItemInput, user: string): Promise<string>;
  schedulePrice(input: { productId: string; priceCents: number; startsOn: string; user: string }): Promise<ScheduledPrice>;
  cancelScheduledPrice(id: string, user: string): Promise<ScheduledPrice>;
  listScheduledPrices(): Promise<ScheduledPrice[]>;
  applyCategoryCount(input: { category: string; entries: CategoryCountEntry[]; reason: string; user: string }): Promise<CategoryCountPlan>;
  listCreditAccounts(): Promise<CreditAccount[]>;
  creditStatement(docType: DocType, docNumber: string): Promise<StatementEntry[]>;
  listCreditPayments(): Promise<CreditPayment[]>;
  registerCreditPayment(input: { docType: DocType; docNumber: string; amountCents: number; method: PaymentMethod; reference?: string; note?: string; user: string }): Promise<CreditPayment>;
  setCreditLimit(input: { docType: DocType; docNumber: string; limitCents: number | null; user: string }): Promise<Customer>;
  renameCustomer(input: { docType: DocType; docNumber: string; name: string }): Promise<Customer>;
  /**
   * Registra la venta de forma atómica: venta + líneas + pagos + un movimiento de
   * stock por línea. Recalcula precios y totales desde los productos (no confía en la caja).
   */
  registerSale(input: NewSaleInput): Promise<Sale>;
  /** Anula una venta completa: devuelve al stock lo que no se haya devuelto antes. No se puede anular dos veces. */
  voidSale(saleId: string, reason: string, user: string): Promise<Sale>;
  /** Devolución parcial: reingresa unidades al stock y registra el reembolso. */
  returnItems(input: { saleId: string; lines: { productId: string; quantity: number }[]; reason: string; refundMethod: PaymentMethod; user: string }): Promise<Sale>;
  listSales(limit?: number): Promise<Sale[]>;
  listMovements(productId?: string, limit?: number): Promise<StockMovement[]>;
  /** Hash del PIN de Admin; null = aún tiene el PIN inicial. */
  getAdminPinHash(): Promise<string | null>;
  setAdminPinHash(hash: string): Promise<void>;
  /**
   * Usuarios del equipo con PIN (bloque 106). `actorId` es quien hace el cambio; se aplican las reglas de
   * `domain/permissions` (gestionar equipo, solo el dueño toca admins, nadie da lo que no tiene, siempre un
   * dueño activo) y cada cambio queda en la bitácora. Los usuarios no se borran: se desactivan.
   */
  listUsers(): Promise<User[]>;
  /** Crea o edita (nombre, rol, permisos, activo). El PIN no cambia aquí. */
  saveUser(input: UserInput, actorId: string): Promise<User>;
  /**
   * Pone o cambia el PIN (bloque 176: llega el PIN, 6 dígitos desde el bloque 246; el backend local guarda su hash SHA-256 y la
   * nube un bcrypt dentro de la base). Cada uno puede poner el suyo.
   */
  setUserPin(userId: string, pin: string, actorId: string): Promise<void>;
  deactivateUser(userId: string, actorId: string): Promise<User>;
  /**
   * Revisa el PIN de quien entra (bloque 176), con el bloqueo de 5 errados → 1 minuto. En la nube solo el propio (el
   * de la sesión) y se revisa en la base; en local, contra el hash guardado en este equipo.
   */
  checkPin(userId: string, pin: string): Promise<LoginResult>;
  /**
   * Autoriza un paso sensible (useAuthorizer): quien está en la caja se autoriza solo si tiene el permiso; otro, con
   * su PIN. En la nube el PIN se revisa en la base y deja un permiso de un solo uso para quien lo pidió (0026), que
   * la operación siguiente (anular, devolver, descuento, registrar en caja) gasta.
   */
  authorizeStep(input: { currentId: string | null; authorizerId: string; permission: PermissionId; pin: string }): Promise<AuthorizeStepResult>;
  /** Configuración del negocio y de la marca (siempre completa, con valores por defecto). */
  getSettings(): Promise<Settings>;
  /**
   * Valida y guarda; devuelve lo guardado. Si cambia la apariencia, deja una versión (bloque 146); `opts` dice si es
   * volver a una versión anterior o una importación (queda así en la bitácora).
   */
  saveSettings(settings: Settings, user?: string, opts?: AppearanceSaveOptions): Promise<Settings>;
  /** Versiones de la apariencia, la más nueva primero (las últimas 15). */
  listAppearanceVersions(): Promise<AppearanceVersion[]>;
  /** Bitácora: quién hizo qué y cuándo (precios, stock, anulaciones, devoluciones, descuentos, promociones, turnos, configuración, PIN, restauraciones). */
  listActivity(): Promise<ActivityEntry[]>;
  /** Turno de caja abierto, si hay uno (solo uno a la vez). */
  getOpenShift(): Promise<CashShift | null>;
  /** Turnos, del más reciente al más antiguo. */
  listShifts(limit?: number): Promise<CashShift[]>;
  openShift(input: { openingFloatCents: Cents; user: string }): Promise<CashShift>;
  /** Cierra el turno abierto con el efectivo contado. Si no cuadra, pide una nota. */
  /** `count`: conteo por billetes y monedas (opcional); si viene, su total debe ser `countedCents`. */
  closeShift(input: { countedCents: Cents; note?: string; user: string; count?: CashCount }): Promise<CashShift>;
}

export type ProductInput = Omit<Product, 'id' | 'stock' | 'minStock'> & { id?: string; stock?: number; minStock?: number };

export interface SaveProductOptions {
  /**
   * El alta viene de un paso autorizado con `authorizeStep` (registrar un código nuevo desde la caja). En la nube usa
   * `quick_register_product`, que acepta el permiso de un solo uso; en local no cambia nada.
   */
  authorized?: boolean;
  /** Por dónde se registró (bloque 193): solo cuenta al crear. Sin esto: «caja» si `authorized`, si no «formulario». */
  via?: ProductVia;
}

export type AuthorizeStepResult = { ok: true; user: User; by: string } | { ok: false; error: string };

export class PosError extends Error {}
