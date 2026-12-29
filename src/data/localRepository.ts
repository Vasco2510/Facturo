import { cleanMarketPrice, mergeLatest, type MarketPrice } from '../domain/marketPrices';
import { DEFAULT_BULK, isStockFree, sellFromRef } from '../domain/bulk';
import type { CatalogBaseItem, CatalogItemInput } from '../domain/catalogBase';
import { cleanProfile, productLabel, profileOf, withProfile } from '../domain/productProfile';
import { lineTotal } from '../domain/cart';
import { checkoutTotals, discountProblem, isAutoDiscount, type AppliedDiscount, type DiscountInput } from '../domain/discount';
import { cleanCount, countTotal, type CashCount } from '../domain/cashCount';
import { validateCustomer } from '../domain/customer';
import { nameProblem } from '../domain/customers';
import { receiptNote, receiptProblem } from '../domain/inventory';
import { paymentsCover } from '../domain/payment';
import { planReturn, returnableQty } from '../domain/returns';
import { roundQty } from '../domain/scale';
import { shiftCash, shiftOpeningAt, type CashShift } from '../domain/shifts';
import { localDayKey } from '../domain/closing';
import { promotionProblem, withPromotions, type Promotion, type PromotionInput } from '../domain/promotions';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem, trimSettings, type Settings } from '../domain/settings';
import type { Customer, DocType, NewSaleInput, PaymentMethod, PriceChange, Product, Sale, SaleLine, SaleReturn, StockMovement } from '../domain/types';
import type { ImportRow } from '../domain/csvImport';
import { importMovementNote, importPlanProblem, importSummaryText, planImport, type ImportAccess, type ImportPlan, type ImportStockMode } from '../domain/importPlan';
import { PosError, type AuthorizeStepResult, type PosRepository, type ProductInput, type SaveProductOptions } from './repository';
import { SEED_PRODUCTS } from './seed';
import { isQuotaError } from './storageUsage';
import { normalizePhoto, photoKey } from '../domain/productPhoto';
import { findByCode } from '../domain/productCodes';
import { resolveProductSave } from '../domain/productSave';
import { formatPEN } from '../domain/money';
import { mergeStates, type MergeReport } from './merge';
import { cleanSupplier, type Supplier, type SupplierInput } from '../domain/suppliers';
import { creditAccounts, creditBalance, creditPaymentProblem, creditSaleProblem, creditStatement, custKey, saleCreditCents, saleCreditRefundCents, type CreditAccount, type CreditPayment, type StatementEntry } from '../domain/credit';
import { comboUnitCost, expandQty, withComboStock } from '../domain/combos';
import { supplierReturnNote, supplierReturnProblem, type SupplierReturnInput, type SupplierReturnReason } from '../domain/supplierReturns';
import { cashMoveProblem, type CashMove } from '../domain/cashMoves';
import { duePrices, scheduledPriceProblem, scheduledPriceText, wholesaleConflict, type ScheduledPrice } from '../domain/scheduledPrices';
import { suggestedPlan, suggestedPriceText, suggestedProblem, type SuggestedPlan, type SuggestedPriceInput } from '../domain/suggestedPrice';
import { bulkPricePlan, bulkPriceProblem, bulkPriceText, type BulkPriceInput, type BulkPricePlan } from '../domain/bulkPrice';
import { wasteNote, wasteProblem, type WasteReason } from '../domain/waste';
import { categoryCountNote, categoryCountPlan, categoryCountProblem, type CategoryCountEntry, type CategoryCountPlan } from '../domain/categoryCount';
import { deactivateProblem, isPermissionId, userChangeProblem, withAlmacenPermissions, type PermissionId } from '../domain/permissions';
import { authorize, authorizedByText } from '../domain/authorize';
import { tryLogin, type LoginResult } from '../domain/login';
import { hashPin, pinProblem } from '../domain/pin';
import { MIGRATED_OWNER_ID, buildUser, normalizeUser, userChangeText, userNameProblem, usersFromLegacy, type User, type UserInput } from '../domain/users';
import { addAppearanceVersion, appearanceDataOf, appearanceSaveNote, formatVersionDate, normalizeAppearanceVersions, type AppearanceSaveOptions, type AppearanceVersion } from '../domain/appearanceVersions';
import {
  cleanPurchaseDoc,
  costChangeText,
  costUpdateOffers,
  purchaseDocProblem,
  purchaseDocReference,
  purchaseVoidNote,
  normalizePurchaseDocs,
  normalizePurchasePhoto,
  purchaseDocText,
  purchasePhotoKey,
  voidPurchaseProblem,
  type PurchaseDoc,
  type PurchaseDocInput,
} from '../domain/purchaseDocs';
import { correctFinanceEntry, financeEntryText, newFinanceEntry, normalizeFinanceEntries, voidFinanceEntry, type FinanceEntry, type FinanceInput } from '../domain/finance';
import { docBalance, normalizeSupplierPayments, supplierCashMoveReason, supplierPaymentProblem, supplierPaymentText, type SupplierPayment } from '../domain/payables';
import { auditOnCreate, auditOnUpdate, backfillAudit, cleanAudit, type ProductVia } from '../domain/productAudit';
import { MAX_ACTIVITY_RECORDS, buildActivity, productChangeText, promotionChangeText, settingsChangeText, type ActivityRecord } from '../domain/activity';

/** Bloque 228: precios del mercado importados en este equipo (fuera del estado de la app). */
const MARKET_PRICES_KEY = 'pos-app/market-prices';

export const SCHEMA_VERSION = 24;

export interface State {
  version: number;
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  movements: StockMovement[];
  nextSaleNumber: number;
  adminPinHash: string | null;
  priceChanges: PriceChange[];
  settings: Settings;
  shifts: CashShift[];
  promotions: Promotion[];
  activity: ActivityRecord[];
  suppliers: Supplier[];
  creditPayments: CreditPayment[];
  cashMoves: CashMove[];
  scheduledPrices: ScheduledPrice[];
  /** Usuarios del equipo con PIN (bloque 106). */
  users: User[];
  /** Versiones de la apariencia, la más nueva primero (bloque 146). */
  appearanceVersions: AppearanceVersion[];
  /** Comprobantes de compra (bloque 123); la foto de cada uno vive aparte (`purchasePhotoKey`). */
  purchaseDocs: PurchaseDoc[];
  /** Pagos a proveedores de los comprobantes a crédito (bloque 127). */
  supplierPayments: SupplierPayment[];
  /** Registros financieros a mano (bloque 130): corregir guarda el antes, anular nunca borra. */
  financeEntries: FinanceEntry[];
}

/**
 * Lleva datos guardados con versiones anteriores a la forma actual.
 * Cada bloque que agregue campos debe sumar un paso aquí y una prueba.
 */
export function migrateState(raw: Record<string, unknown>, now = new Date().toISOString()): State {
  const s = { ...raw } as Record<string, unknown>;
  let v = typeof s.version === 'number' ? s.version : 1;
  if (v < 2) {
    s.adminPinHash = s.adminPinHash ?? null;
    v = 2;
  }
  if (v < 3) {
    s.priceChanges = s.priceChanges ?? [];
    v = 3;
  }
  if (v < 4) {
    v = 4;
  }
  if (v < 5) {
    // Stock mínimo: los productos guardados antes no lo tenían (0 = sin aviso).
    s.products = ((s.products as Record<string, unknown>[] | undefined) ?? []).map((p) => ({ ...p, minStock: typeof p.minStock === 'number' ? p.minStock : 0 }));
    v = 5;
  }
  if (v < 6) {
    // Turnos de caja (bloque 34).
    v = 6;
  }
  if (v < 7) {
    // Promociones por cantidad (bloque 39).
    v = 7;
  }
  if (v < 8) {
    // Bitácora de actividad (bloque 47): anotaciones de lo que no dejaba otro rastro.
    v = 8;
  }
  if (v < 9) {
    // Proveedores (bloque 51).
    v = 9;
  }
  if (v < 10) {
    // Fiado (bloque 58): abonos de clientes.
    v = 10;
  }
  if (v < 11) {
    // Entradas y salidas de efectivo del turno (bloque 65).
    v = 11;
  }
  if (v < 12) {
    // Precios programados (bloque 72).
    v = 12;
  }
  if (v < 13) {
    // Usuarios con PIN (bloque 106): el PIN de Admin pasa a un owner «Dueño» y los cajeros de las ventas a vendedores sin PIN.
    if (!Array.isArray(s.users)) s.users = usersFromLegacy((s.adminPinHash as string | null) ?? null, Array.isArray(s.sales) ? (s.sales as { cashier?: unknown; createdAt?: unknown }[]) : [], now);
    v = 13;
  }
  if (v < 14) {
    // Versiones de la apariencia (bloque 146): empieza vacío; el primer guardado deja también cómo estaba.
    v = 14;
  }
  if (v < 15) {
    // Comprobantes de compra (bloque 123): empieza sin ninguno.
    v = 15;
  }
  if (v < 16) {
    // Cuentas por pagar (bloque 127): empieza sin pagos a proveedores; los comprobantes a crédito ya aplicados
    // quedan con todo su total por pagar.
    v = 16;
  }
  if (v < 17) {
    // Formas de vender a granel (bloque 150): lo que ya estaba en kg queda «por peso» con stock exacto, como hasta hoy.
    s.products = ((s.products as Record<string, unknown>[] | undefined) ?? []).map((p) => (p.unit === 'kg' && !p.bulk ? { ...p, bulk: { ...DEFAULT_BULK, portions: [] } } : p));
    v = 17;
  }
  if (v < 18) {
    // Ficha de producto más completa (bloque 154): todos los campos nuevos son opcionales, así que los productos de antes
    // quedan igual (IGV gravado, no perecible, sin marca ni ubicación). Aquí solo se descarta lo que no sirva, por si un
    // respaldo viene armado a mano; los proveedores sin días de entrega quedan sin ese dato.
    s.products = ((s.products as Product[] | undefined) ?? []).map((p) => {
      const c = cleanProfile(profileOf(p), { unit: p.unit === 'kg' ? 'kg' : 'und', minStock: p.minStock });
      return withProfile(p, 'profile' in c ? c.profile : {});
    });
    s.suppliers = ((s.suppliers as Supplier[] | undefined) ?? []).map((x) => {
      const { leadDays, ...rest } = x;
      return Number.isInteger(leadDays) && leadDays! >= 0 && leadDays! <= 365 ? x : rest;
    });
    v = 18;
  }
  if (v < 19) {
    // Bloque 156: márgenes por categoría y terminaciones en la configuración (normalizeSettings completa los de antes).
    v = 19;
  }
  if (v < 20) {
    // Bloque 157: interruptor de la base pública de productos (apagado); normalizeSettings lo completa en los datos de antes.
    v = 20;
  }
  if (v < 21) {
    // Bloque 193: quién registró cada producto y cuándo. Se recupera de la nota «Creó …» si existe; si no, sin dato.
    s.products = backfillAudit((s.products as Product[] | undefined) ?? [], (s.activity as ActivityRecord[] | undefined) ?? []);
    v = 21;
  }
  if (v < 22) {
    // Bloque 266: QR de Yape de la tienda (vacío); normalizeSettings lo completa en los datos de antes.
    v = 22;
  }
  if (v < 23) {
    // Bloque 167: casillas «ver el almacén» y «armar pedidos» para quien ya veía esas pantallas (una sola vez).
    if (Array.isArray(s.users)) {
      s.users = (s.users as Record<string, unknown>[]).map((u) =>
        Array.isArray(u.permissions) ? { ...u, permissions: withAlmacenPermissions((u.permissions as unknown[]).filter((p): p is PermissionId => typeof p === 'string' && isPermissionId(p))) } : u,
      );
    }
    v = 23;
  }
  if (v < 24) {
    // Bloque 130: registros financieros (empieza vacío; ventas y compras entran solas, sin guardarse).
    v = 24;
  }
  s.financeEntries = normalizeFinanceEntries(s.financeEntries);
  s.supplierPayments = normalizeSupplierPayments(s.supplierPayments);
  s.purchaseDocs = normalizePurchaseDocs(s.purchaseDocs);
  s.appearanceVersions = normalizeAppearanceVersions(s.appearanceVersions);
  if (!Array.isArray(s.users)) s.users = usersFromLegacy((s.adminPinHash as string | null) ?? null, [], now);
  s.users = (s.users as unknown[]).map((u) => normalizeUser(u, now)).filter((u): u is User => u != null);
  if (!Array.isArray(s.scheduledPrices)) s.scheduledPrices = [];
  if (!Array.isArray(s.cashMoves)) s.cashMoves = [];
  if (!Array.isArray(s.creditPayments)) s.creditPayments = [];
  if (!Array.isArray(s.suppliers)) s.suppliers = [];
  if (!Array.isArray(s.activity)) s.activity = [];
  if (!Array.isArray(s.shifts)) s.shifts = [];
  if (!Array.isArray(s.promotions)) s.promotions = [];
  // Siempre: la trazabilidad de cada producto se lee sin confiar (respaldos importados, datos tocados a mano).
  s.products = ((s.products as Product[] | undefined) ?? []).map((p) => {
    const { audit, ...rest } = p;
    const a = cleanAudit(audit);
    return a ? { ...rest, audit: a } : rest;
  });
  // Siempre: completar la configuración con los valores por defecto que falten.
  s.settings = normalizeSettings(s.settings);
  s.version = v;
  return s as unknown as State;
}

/** Subconjunto de Storage, para poder usar memoria en las pruebas. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
  /**
   * Varias claves de una vez, todo o nada (bloque 53). Solo lo tiene la base del navegador (IndexedDB):
   * con él, las ventas y movimientos se guardan por mes en claves aparte. Sin él (localStorage), todo va en una.
   */
  writeMany?: (puts: [string, string][], removes: string[]) => void;
  keys?: () => string[];
}

export class MemoryStore implements KeyValueStore {
  private m = new Map<string, string>();
  /** Con `parts: false` se comporta como localStorage (todo en una clave). */
  constructor(opts: { parts?: boolean } = {}) {
    if (opts.parts === false) {
      this.writeMany = undefined;
      this.keys = undefined;
    }
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  writeMany? = (puts: [string, string][], removes: string[]) => {
    for (const [k, v] of puts) this.setItem(k, v);
    for (const k of removes) this.removeItem(k);
  };
  keys? = () => [...this.m.keys()];
}

export interface LocalRepositoryOptions {
  /** Si es false, rechaza ventas que dejarían stock negativo. Por defecto true: avisa pero vende. */
  allowNegativeStock?: boolean;
  now?: () => Date;
  newId?: () => string;
  /**
   * Dónde se cuentan los PIN errados del ingreso y de las autorizaciones (bloque 176). Por defecto el localStorage
   * del navegador (como antes, para que recargar no salte el bloqueo); sin él, una memoria de paso.
   */
  attempts?: LoginAttemptsStore;
}

export type LoginAttemptsStore = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

function defaultAttemptsStore(): LoginAttemptsStore {
  const ls = (globalThis as { localStorage?: LoginAttemptsStore }).localStorage;
  if (ls) return ls;
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

const KEY = 'pos-app/state/v1';
const UNDO_KEY = 'pos-app/state/before-restore';
/** Claves de las partes: `pos-app/state/v1/sales/2026-12`, `pos-app/state/v1/movements/2026-12`. */
export const PART_PREFIX = KEY + '/';
type PartKind = 'sales' | 'movements';
const PART_KINDS: PartKind[] = ['sales', 'movements'];
const partKey = (kind: PartKind, month: string) => `${PART_PREFIX}${kind}/${month}`;
/** Mes de una fecha ISO (UTC, para que no dependa de la zona horaria del equipo). */
const monthOf = (iso: string) => (typeof iso === 'string' && /^\d{4}-\d{2}/.test(iso) ? iso.slice(0, 7) : '0000-00');

/** Un combo no tiene stock propio: sus movimientos van a sus partes (bloque 68). */
function noCombo(p: Product) {
  if (p.combo?.length) throw new PosError(`"${p.name}" es un combo: su stock es el de sus partes`);
}

export class LocalRepository implements PosRepository {
  private opts: Required<Omit<LocalRepositoryOptions, 'attempts'>>;
  private attempts: LoginAttemptsStore;
  /**
   * Partes ya leídas (bloque 53): si el texto guardado no cambió, se reusan sin volver a leerlo, y al guardar
   * solo se escriben los meses que cambiaron. Por eso las ventas y movimientos ya guardados no se modifican
   * en el lugar: se reemplazan por un objeto nuevo (ver anular y devolver).
   */
  private parts = new Map<string, { raw: string; items: unknown[] }>();

  constructor(private store: KeyValueStore, opts: LocalRepositoryOptions = {}) {
    this.opts = {
      allowNegativeStock: opts.allowNegativeStock ?? true,
      now: opts.now ?? (() => new Date()),
      newId: opts.newId ?? (() => crypto.randomUUID()),
    };
    this.attempts = opts.attempts ?? defaultAttemptsStore();
  }

  private readParts(kind: PartKind, months: unknown): unknown[] {
    const out: unknown[] = [];
    for (const m of Array.isArray(months) ? months : []) {
      const key = partKey(kind, String(m));
      const raw = this.store.getItem(key);
      if (raw == null) throw new Error(`Faltan datos guardados: ${kind === 'sales' ? 'ventas' : 'movimientos'} de ${m}. Restaura un respaldo en Equipo › Respaldo.`);
      let c = this.parts.get(key);
      if (!c || c.raw !== raw) {
        c = { raw, items: JSON.parse(raw) as unknown[] };
        this.parts.set(key, c);
      }
      for (const x of c.items) out.push(x);
    }
    return out;
  }

  private load(): State {
    const raw = this.store.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const split = !!parsed.parts && !Array.isArray(parsed.sales);
      let full = parsed;
      if (split) {
        const { parts, ...core } = parsed as Record<string, unknown> & { parts: Record<PartKind, unknown> };
        full = { ...core, sales: this.readParts('sales', parts?.sales), movements: this.readParts('movements', parts?.movements) };
      }
      const migrated = migrateState(full, this.opts.now().toISOString());
      // Datos de antes (todo en una clave) pasan a partes la primera vez, si el almacenamiento lo permite.
      const applied = this.applyDuePrices(migrated);
      if (applied || parsed.version !== migrated.version || (!split && this.store.writeMany)) this.save(migrated);
      return migrated;
    }
    const fresh: State = {
      version: SCHEMA_VERSION,
      products: structuredClone(SEED_PRODUCTS),
      customers: [],
      sales: [],
      movements: [],
      nextSaleNumber: 1,
      adminPinHash: null,
      priceChanges: [],
      settings: { ...DEFAULT_SETTINGS },
      shifts: [],
      promotions: [],
      activity: [],
      suppliers: [],
      creditPayments: [],
      cashMoves: [],
      scheduledPrices: [],
      users: usersFromLegacy(null, [], this.opts.now().toISOString()),
      appearanceVersions: [],
      purchaseDocs: [],
      supplierPayments: [],
      financeEntries: [],
    };
    this.save(fresh);
    return fresh;
  }

  private save(s: State) {
    try {
      if (this.store.writeMany) this.saveParts(s);
      else this.store.setItem(KEY, JSON.stringify(s));
    } catch (e) {
      this.parts.clear();
      // Nada quedó a medias: el estado se vuelve a leer del almacenamiento en cada operación.
      if (isQuotaError(e)) throw new PosError('No queda espacio en este navegador: no se guardó. Descarga un respaldo en Equipo › Respaldo y avisa al administrador.');
      throw e;
    }
  }

  /** Guarda el núcleo en una clave y las ventas y movimientos por mes; solo escribe los meses que cambiaron. */
  private saveParts(s: State) {
    const puts: [string, string][] = [];
    const fresh = new Map<string, { raw: string; items: unknown[] }>();
    const wanted = new Set<string>();
    const index = {} as Record<PartKind, string[]>;
    for (const kind of PART_KINDS) {
      const groups = new Map<string, unknown[]>();
      for (const x of s[kind] as { createdAt: string }[]) {
        const m = monthOf(x.createdAt);
        const g = groups.get(m);
        if (g) g.push(x);
        else groups.set(m, [x]);
      }
      index[kind] = [...groups.keys()].sort();
      for (const m of index[kind]) {
        const key = partKey(kind, m);
        wanted.add(key);
        const items = groups.get(m)!;
        const c = this.parts.get(key);
        const same = !!c && c.items.length === items.length && items.every((x, i) => x === c.items[i]) && this.store.getItem(key) === c.raw;
        if (same) continue;
        const raw = JSON.stringify(items);
        puts.push([key, raw]);
        fresh.set(key, { raw, items });
      }
    }
    // `null` en su lugar, para que al leer las claves queden en el mismo orden que antes.
    puts.push([KEY, JSON.stringify({ ...s, sales: null, movements: null, parts: index })]);
    const removes = (this.store.keys?.() ?? []).filter((k) => k.startsWith(PART_PREFIX) && !wanted.has(k));
    this.store.writeMany!(puts, removes);
    for (const [k, v] of fresh) this.parts.set(k, v);
    for (const k of removes) this.parts.delete(k);
  }

  /** Texto del estado completo en una sola pieza (para la copia de deshacer). */
  private fullText(): string | null {
    return this.store.getItem(KEY) ? JSON.stringify(this.load()) : null;
  }

  /** Respaldo: copia del estado completo (solo existe en el backend local). */
  exportState(): State {
    return this.load();
  }

  /**
   * Restauración: reemplaza todo. Antes guarda el estado actual en otra clave para poder deshacer.
   * Devuelve false si no hubo espacio para la copia de seguridad previa (igual restaura).
   */
  replaceState(next: State, user = 'Admin'): boolean {
    let undo = true;
    try {
      const prev = this.fullText();
      if (prev) this.store.setItem(UNDO_KEY, prev);
    } catch {
      undo = false;
    }
    // Lo restaurado puede traer objetos de este mismo estado cambiados en el lugar: se reescribe todo.
    this.parts.clear();
    const restored = { ...next, activity: [...(next.activity ?? [])] };
    this.note(restored, 'respaldo', user, `Restauró un respaldo: ${next.products.length} productos y ${next.sales.length} ventas`);
    this.save(restored);
    return undo;
  }

  /** Borra la copia para deshacer la última restauración (libera espacio). */
  discardUndo() {
    this.store.removeItem?.(UNDO_KEY);
  }

  hasUndo(): boolean {
    return !!this.store.getItem(UNDO_KEY);
  }

  /** Vuelve al estado de antes de la última restauración. */
  undoRestore(user = 'Admin'): boolean {
    const prev = this.store.getItem(UNDO_KEY);
    if (!prev) return false;
    let back: State | null = null;
    try {
      back = migrateState(JSON.parse(prev) as Record<string, unknown>);
      this.note(back, 'respaldo', user, 'Deshizo la última restauración');
    } catch {
      /* si la copia no se puede leer, se devuelve tal cual (load() la validará) */
    }
    this.parts.clear();
    if (back) this.save(back);
    else this.store.setItem(KEY, prev);
    this.store.removeItem?.(UNDO_KEY);
    return true;
  }

  /** Une ventas y movimientos guardados aparte (otro almacenamiento u otro equipo) sin duplicar. */
  mergeState(other: State, user = 'Admin'): MergeReport {
    const { state, report } = mergeStates(this.load(), migrateState(other as unknown as Record<string, unknown>), { now: this.opts.now(), newId: this.opts.newId, user });
    this.parts.clear();
    this.save(state);
    return report;
  }

  /** Foto de un producto (bloque 112): vive en su propia clave, fuera del estado. */
  async getProductPhoto(productId: string): Promise<string | null> {
    return normalizePhoto(this.store.getItem(photoKey(productId)));
  }

  async setProductPhoto(productId: string, photo: string | null, user: string): Promise<void> {
    const s = this.load();
    const p = s.products.find((x) => x.id === productId);
    if (!p) throw new PosError('Producto no encontrado');
    const had = this.store.getItem(photoKey(productId)) != null;
    if (photo === null) {
      if (!had) return;
      this.store.removeItem?.(photoKey(productId));
      this.note(s, 'producto', user, `Quitó la foto de "${p.name}"`);
      this.save(s);
      return;
    }
    const clean = normalizePhoto(photo);
    if (!clean) throw new PosError('La foto no es válida o pesa demasiado');
    try {
      this.store.setItem(photoKey(productId), clean);
    } catch (e) {
      if (isQuotaError(e)) throw new PosError('No queda espacio en este navegador para la foto. Descarga un respaldo en Equipo › Respaldo y avisa al administrador.');
      throw e;
    }
    this.note(s, 'producto', user, `${had ? 'Cambió' : 'Puso'} la foto de "${p.name}"`);
    this.save(s);
  }

  /** Todas las fotos de los productos que existen (para el respaldo). Solo en el backend local. */
  exportPhotos(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of this.load().products) {
      const photo = normalizePhoto(this.store.getItem(photoKey(p.id)));
      if (photo) out[p.id] = photo;
    }
    return out;
  }

  /**
   * Al restaurar un respaldo: guarda sus fotos (ya revisadas con `cleanBackupPhotos`). Las fotos que este
   * equipo tenía y el respaldo no trae se dejan como están (no se pierde nada si luego se deshace).
   */
  importPhotos(photos: Record<string, string>): number {
    let n = 0;
    for (const [id, raw] of Object.entries(photos)) {
      const photo = normalizePhoto(raw);
      if (!photo) continue;
      this.store.setItem(photoKey(id), photo);
      n++;
    }
    return n;
  }

  /** Fotos de los comprobantes que existen y dicen tener foto (para el respaldo, bloque 124). Solo en el backend local. */
  exportPurchasePhotos(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of this.load().purchaseDocs) {
      if (!d.hasPhoto) continue;
      const photo = normalizePurchasePhoto(this.store.getItem(purchasePhotoKey(d.id)));
      if (photo) out[d.id] = photo;
    }
    return out;
  }

  /**
   * Al restaurar un respaldo: guarda las fotos de sus comprobantes (ya revisadas con `cleanBackupPurchasePhotos`) y
   * marca esos comprobantes con foto. Como con los productos, las que el respaldo no trae se dejan como están.
   */
  importPurchasePhotos(photos: Record<string, string>): number {
    const s = this.load();
    let n = 0;
    for (const [id, raw] of Object.entries(photos)) {
      const photo = normalizePurchasePhoto(raw);
      const doc = s.purchaseDocs.find((d) => d.id === id);
      if (!photo || !doc) continue;
      this.store.setItem(purchasePhotoKey(id), photo);
      doc.hasPhoto = true;
      n++;
    }
    if (n) this.save(s);
    return n;
  }

  /** Comprobantes de compra (bloque 123), el más nuevo primero (por fecha de emisión y luego de registro). */
  async listPurchaseDocs(): Promise<PurchaseDoc[]> {
    return structuredClone(this.load().purchaseDocs).sort((a, b) => (b.issuedOn || '9999').localeCompare(a.issuedOn || '9999') || b.createdAt.localeCompare(a.createdAt));
  }

  async getPurchaseDoc(id: string): Promise<PurchaseDoc | null> {
    const d = this.load().purchaseDocs.find((x) => x.id === id);
    return d ? structuredClone(d) : null;
  }

  /**
   * Crea o edita un borrador. Solo se revisa la forma (`cleanPurchaseDoc`): los chequeos de negocio
   * (`purchaseDocChecks`) los muestra la revisión y se exigen al aplicar (bloque 125). Un comprobante aplicado o
   * anulado ya no se edita.
   */
  async savePurchaseDraft(input: PurchaseDocInput, user: string): Promise<PurchaseDoc> {
    const r = cleanPurchaseDoc(input);
    if ('error' in r) throw new PosError(r.error);
    const s = this.load();
    const at = this.opts.now().toISOString();
    if (input.id) {
      const i = s.purchaseDocs.findIndex((x) => x.id === input.id);
      if (i < 0) throw new PosError('Comprobante no encontrado');
      const prev = s.purchaseDocs[i];
      if (prev.status !== 'borrador') throw new PosError(`El comprobante ya está ${prev.status}: no se puede editar`);
      s.purchaseDocs[i] = { ...(prev.intake ? { intake: prev.intake } : {}), ...r.doc, id: prev.id, hasPhoto: prev.hasPhoto, status: 'borrador', createdAt: prev.createdAt, createdBy: prev.createdBy, updatedAt: at };
      this.save(s);
      return structuredClone(s.purchaseDocs[i]);
    }
    const doc: PurchaseDoc = { ...r.doc, id: this.opts.newId(), hasPhoto: false, status: 'borrador', createdAt: at, createdBy: user, updatedAt: at };
    s.purchaseDocs.push(doc);
    this.note(s, 'producto', user, `Empezó el comprobante de compra ${purchaseDocText(doc)}`);
    this.save(s);
    return structuredClone(doc);
  }

  /** Descarta un borrador (nunca movió stock) junto con su foto. Los aplicados no se borran: se anulan (bloque 125). */
  async deletePurchaseDraft(id: string, user: string): Promise<void> {
    const s = this.load();
    const prev = s.purchaseDocs.find((x) => x.id === id);
    if (!prev) throw new PosError('Comprobante no encontrado');
    if (prev.status !== 'borrador') throw new PosError('Solo se descarta un borrador; un comprobante aplicado se anula');
    s.purchaseDocs = s.purchaseDocs.filter((x) => x.id !== id);
    this.note(s, 'producto', user, `Descartó el borrador ${purchaseDocText(prev)}`);
    this.save(s);
    this.store.removeItem?.(purchasePhotoKey(id));
  }

  /** Foto del comprobante: vive en su propia clave, fuera del estado (como las fotos de productos). */
  async getPurchaseDocPhoto(id: string): Promise<string | null> {
    return normalizePurchasePhoto(this.store.getItem(purchasePhotoKey(id)));
  }

  /** Pone (data URL ya reducido) o quita (null) la foto. Se puede poner aunque esté aplicado, pero no quitar. */
  async setPurchaseDocPhoto(id: string, photo: string | null, user: string): Promise<void> {
    const s = this.load();
    const doc = s.purchaseDocs.find((x) => x.id === id);
    if (!doc) throw new PosError('Comprobante no encontrado');
    if (photo === null) {
      if (!doc.hasPhoto) return;
      if (doc.status !== 'borrador') throw new PosError('La foto de un comprobante aplicado es su respaldo: no se quita');
      this.store.removeItem?.(purchasePhotoKey(id));
      doc.hasPhoto = false;
      this.save(s);
      return;
    }
    const clean = normalizePurchasePhoto(photo);
    if (!clean) throw new PosError('La foto no es válida o pesa demasiado');
    try {
      this.store.setItem(purchasePhotoKey(id), clean);
    } catch (e) {
      if (isQuotaError(e)) throw new PosError('No queda espacio en este navegador para la foto. Descarga un respaldo en Equipo › Respaldo y avisa al administrador.');
      throw e;
    }
    const had = doc.hasPhoto;
    doc.hasPhoto = true;
    this.note(s, 'producto', user, `${had ? 'Cambió' : 'Puso'} la foto de ${purchaseDocText(doc)}`);
    this.save(s);
  }

  /**
   * Aplica un comprobante (bloque 125): exige que pasen todos los chequeos de nivel `error`, registra la recepción
   * (ingreso con proveedor y documento, como en Inventario), actualiza el costo de los productos elegidos en
   * `updateCosts` (al costo con IGV del comprobante, con nota en la bitácora) y lo deja aplicado. Todo en una sola
   * escritura: entra completo o no entra. Un comprobante aplicado o anulado no se vuelve a aplicar.
   */
  async applyPurchaseDoc(input: { id: string; updateCosts?: string[]; user: string }): Promise<PurchaseDoc> {
    const s = this.load();
    const doc = s.purchaseDocs.find((x) => x.id === input.id);
    if (!doc) throw new PosError('Comprobante no encontrado');
    if (doc.status === 'aplicado') throw new PosError('Este comprobante ya está aplicado: no se aplica dos veces');
    if (doc.status === 'anulado') throw new PosError('Este comprobante está anulado: regístralo de nuevo si corresponde');
    const today = localDayKey(this.opts.now().toISOString());
    const problem = purchaseDocProblem(doc, { products: s.products, docs: s.purchaseDocs, today });
    if (problem) throw new PosError(`No se puede aplicar: ${problem}`);
    const text = purchaseDocText(doc);
    const movements = this.receive(s, {
      lines: doc.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}) })),
      supplier: doc.supplierName,
      document: purchaseDocReference(doc),
      user: input.user,
      purchaseDocId: doc.id,
    });
    const wanted = new Set(input.updateCosts ?? []);
    const costNotes: string[] = [];
    for (const o of costUpdateOffers(doc, s.products)) {
      if (!wanted.has(o.productId) || !o.changed) continue;
      const p = s.products.find((x) => x.id === o.productId)!;
      p.costCents = o.newCents;
      costNotes.push(costChangeText(o));
    }
    const at = this.opts.now().toISOString();
    Object.assign(doc, { status: 'aplicado', updatedAt: at, applied: { at, user: input.user, movementIds: movements.map((m) => m.id) } });
    this.note(s, 'producto', input.user, `Aplicó ${text}: ingresaron ${doc.lines.length} ${doc.lines.length === 1 ? 'producto' : 'productos'}`);
    for (const c of costNotes) this.note(s, 'producto', input.user, `${c} (${purchaseDocReference(doc)})`);
    this.save(s);
    return structuredClone(doc);
  }

  /**
   * Anula un comprobante aplicado (bloque 125): por cada ingreso que generó deja un ajuste que lo revierte (el kardex
   * no se borra), y lo marca anulado con quién, cuándo y el motivo. Los costos actualizados no se tocan. Una sola
   * escritura.
   */
  async voidPurchaseDoc(input: { id: string; reason: string; user: string }): Promise<PurchaseDoc> {
    const s = this.load();
    const doc = s.purchaseDocs.find((x) => x.id === input.id);
    if (!doc) throw new PosError('Comprobante no encontrado');
    const problem = voidPurchaseProblem(doc, input.reason);
    if (problem) throw new PosError(problem);
    const reason = input.reason.trim();
    const ids = new Set(doc.applied?.movementIds ?? []);
    const received = s.movements.filter((m) => ids.has(m.id));
    const note = purchaseVoidNote(doc, reason);
    for (const m of received) {
      const p = s.products.find((x) => x.id === m.productId);
      if (!p) continue; // producto que ya no existe: no hay stock que revertir
      p.stock = roundQty(p.stock - m.quantity);
      s.movements.push(this.movement(p.id, 'adjustment', -m.quantity, p.stock, input.user, undefined, note));
    }
    const at = this.opts.now().toISOString();
    Object.assign(doc, { status: 'anulado', updatedAt: at, voided: { at, user: input.user, reason } });
    this.note(s, 'producto', input.user, `Anuló ${purchaseDocText(doc)}: ${reason}`);
    this.save(s);
    return structuredClone(doc);
  }

  async listSupplierPayments(): Promise<SupplierPayment[]> {
    return structuredClone(this.load().supplierPayments).sort((a, b) => a.at.localeCompare(b.at));
  }

  /**
   * Pago a un proveedor (bloque 127): parcial o total, de un comprobante aplicado a crédito y sin pasar el saldo.
   * En efectivo el dinero sale de la caja: exige un turno abierto con suficiente y deja la salida en ese turno
   * (marcada con el pago, para que no cuente como gasto). Pago, salida y bitácora en una sola escritura.
   */
  async registerSupplierPayment(input: { docId: string; amountCents: number; method: string; reference?: string; note?: string; user: string }): Promise<SupplierPayment> {
    const s = this.load();
    const doc = s.purchaseDocs.find((d) => d.id === input.docId);
    if (!doc) throw new PosError('Comprobante no encontrado');
    const at = this.opts.now().toISOString();
    const shift = s.shifts.find((x) => !x.closed);
    const cash = shift ? shiftCash(s.sales, shift.openingFloatCents, shift.openedAt, at + '￿', s.creditPayments, s.cashMoves).expectedCents : null;
    const balance = docBalance(doc, s.supplierPayments);
    const problem = supplierPaymentProblem(doc, input, balance, cash);
    if (problem) throw new PosError(problem);
    const reference = input.reference?.trim() ?? '';
    const note = input.note?.trim() ?? '';
    const p: SupplierPayment = {
      id: this.opts.newId(), docId: doc.id, at, amountCents: input.amountCents, method: input.method as SupplierPayment['method'], user: input.user,
      ...(reference ? { reference } : {}), ...(note ? { note } : {}),
    };
    if (p.method === 'efectivo' && shift) {
      const m: CashMove = { id: this.opts.newId(), at, shiftId: shift.id, direction: 'out', amountCents: p.amountCents, reason: supplierCashMoveReason(doc), user: input.user, supplierPaymentId: p.id };
      s.cashMoves.push(m);
      p.cashMoveId = m.id;
    }
    s.supplierPayments.push(p);
    this.note(s, 'producto', input.user, supplierPaymentText(doc, p, balance - p.amountCents));
    this.save(s);
    return structuredClone(p);
  }

  async listFinanceEntries(): Promise<FinanceEntry[]> {
    return structuredClone(this.load().financeEntries).sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt));
  }

  async saveFinanceEntry(input: FinanceInput & { id?: string }, user: string): Promise<FinanceEntry> {
    const s = this.load();
    const at = this.opts.now().toISOString();
    const { id, ...fields } = input;
    let entry: FinanceEntry;
    try {
      if (id) {
        const i = s.financeEntries.findIndex((e) => e.id === id);
        if (i < 0) throw new Error('Registro no encontrado');
        entry = correctFinanceEntry(s.financeEntries[i], fields, { at, user });
        s.financeEntries[i] = entry;
        this.note(s, 'finanzas', user, `Corrigió ${financeEntryText(entry)}`);
      } else {
        if (fields.source && s.financeEntries.some((e) => e.source === fields.source)) throw new Error('Ese registro automático ya fue corregido: edita el registro guardado');
        entry = newFinanceEntry(fields, { id: this.opts.newId(), at, user });
        s.financeEntries.push(entry);
        this.note(s, 'finanzas', user, `Registró ${financeEntryText(entry)}`);
      }
    } catch (e) {
      throw new PosError((e as Error).message);
    }
    this.save(s);
    return structuredClone(entry);
  }

  async voidFinanceEntry(input: { id: string; reason: string; user: string }): Promise<FinanceEntry> {
    const s = this.load();
    const i = s.financeEntries.findIndex((e) => e.id === input.id);
    if (i < 0) throw new PosError('Registro no encontrado');
    let entry: FinanceEntry;
    try {
      entry = voidFinanceEntry(s.financeEntries[i], input.reason, { at: this.opts.now().toISOString(), user: input.user });
    } catch (e) {
      throw new PosError((e as Error).message);
    }
    s.financeEntries[i] = entry;
    this.note(s, 'finanzas', input.user, `Anuló ${financeEntryText(entry)}: ${entry.voided!.reason}`);
    this.save(s);
    return structuredClone(entry);
  }

  /** Bitácora de actividad: quién hizo qué y cuándo, lo más reciente primero. */
  async listActivity() {
    return buildActivity(this.load());
  }

  /** Anota en la bitácora lo que no deja otro rastro. */
  private note(s: State, kind: ActivityRecord['kind'], user: string, detail: string) {
    s.activity.push({ id: this.opts.newId(), at: this.opts.now().toISOString(), user, kind, detail });
    if (s.activity.length > MAX_ACTIVITY_RECORDS) s.activity.splice(0, s.activity.length - MAX_ACTIVITY_RECORDS);
  }

  async findProductByPlu(plu: string) {
    return this.load().products.find((p) => p.plu === plu && p.active && p.unit === 'kg') ?? null;
  }

  async findProductByBarcode(barcode: string) {
    const products = withComboStock(this.load().products);
    return findByCode(products, barcode);
  }

  async listProducts() {
    return withComboStock(this.load().products).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async saveProduct(input: ProductInput, user: string, opts: SaveProductOptions = {}) {
    const s = this.load();
    const product = this.applyProduct(s, input, user, 'Stock inicial', opts.via ?? (opts.authorized ? 'caja' : 'formulario'));
    if (!input.id) this.note(s, 'producto', user, `Creó ${product.name} (código ${product.barcode}, ${formatPEN(product.priceCents)})`);
    this.save(s);
    return product;
  }

  /** Dinero que entra o sale de la caja sin ser venta, en el turno abierto (bloque 65). */
  async registerCashMove(input: { direction: 'in' | 'out'; amountCents: number; reason: string; user: string }): Promise<CashMove> {
    const s = this.load();
    const shift = s.shifts.find((x) => !x.closed);
    if (!shift) throw new PosError('Abre un turno para registrar dinero que entra o sale');
    const at = this.opts.now().toISOString();
    const now = shiftCash(s.sales, shift.openingFloatCents, shift.openedAt, at + '\uffff', s.creditPayments, s.cashMoves);
    const problem = cashMoveProblem(input, now.expectedCents);
    if (problem) throw new PosError(problem);
    const m: CashMove = { id: this.opts.newId(), at, shiftId: shift.id, direction: input.direction, amountCents: input.amountCents, reason: input.reason.trim(), user: input.user };
    s.cashMoves.push(m);
    this.save(s);
    return m;
  }

  async listCashMoves(): Promise<CashMove[]> {
    return [...this.load().cashMoves];
  }

  /**
   * Cambio de precios en lote (bloque 63): se recalcula con los precios de ahora y se aplica todo junto.
   * Los productos con problema (por ejemplo, un precio por mayor que dejaría de ser menor) quedan igual.
   */
  async applyBulkPrices(input: BulkPriceInput, user: string): Promise<BulkPricePlan> {
    const problem = bulkPriceProblem(input);
    if (problem) throw new PosError(problem);
    const s = this.load();
    const plan = bulkPricePlan(s.products, input);
    if (!plan.apply.length) throw new PosError(plan.blocked.length ? 'Ningún producto se puede cambiar: revisa los avisos' : 'Ningún precio cambia con ese ajuste');
    const at = this.opts.now().toISOString();
    for (const r of plan.apply) {
      const p = s.products.find((x) => x.id === r.productId)!;
      s.priceChanges.push({ id: this.opts.newId(), productId: p.id, oldPriceCents: p.priceCents, newPriceCents: r.newCents, user, createdAt: at });
      p.priceCents = r.newCents;
      p.audit = auditOnUpdate(p.audit, user, at);
    }
    const scopeName = input.scope.kind === 'all' ? 'todos los productos'
      : input.scope.kind === 'category' ? `categoría ${input.scope.category.trim()}`
      : `proveedor ${s.suppliers.find((x) => x.id === (input.scope as { supplierId: string }).supplierId)?.name ?? 'borrado'}`;
    this.note(s, 'producto', user, bulkPriceText(input, plan.apply.length, scopeName));
    this.save(s);
    return plan;
  }

  /** Precios del mercado (bloque 228): en este equipo, fuera del estado de la app (no van en respaldos ni migraciones). */
  async listMarketPrices(): Promise<MarketPrice[]> {
    try {
      const raw = this.store.getItem(MARKET_PRICES_KEY);
      return raw ? mergeLatest((JSON.parse(raw) as unknown[]).map(cleanMarketPrice).filter((p): p is MarketPrice => p !== null)) : [];
    } catch {
      return [];
    }
  }

  async importMarketPrices(prices: MarketPrice[]): Promise<number> {
    const all = mergeLatest(await this.listMarketPrices(), prices.map(cleanMarketPrice).filter((p): p is MarketPrice => p !== null));
    this.store.setItem(MARKET_PRICES_KEY, JSON.stringify(all));
    return all.length;
  }

  /** El catálogo base vive solo en la nube (bloque 188): aquí no hay, sin error. */
  async listCatalogBase(_since?: string): Promise<CatalogBaseItem[]> {
    return [];
  }

  async findCatalogBase(_code: string): Promise<CatalogBaseItem | null> {
    return null;
  }

  async saveCatalogBaseItem(_input: CatalogItemInput, _user: string): Promise<string> {
    throw new PosError('El catálogo base vive en la nube: se corrige con la nube encendida');
  }

  /** Precio sugerido desde el costo (bloque 156): se recalcula con los productos de ahora y se aplica todo junto. */
  async applySuggestedPrices(input: SuggestedPriceInput, user: string): Promise<SuggestedPlan> {
    const problem = suggestedProblem(input);
    if (problem) throw new PosError(problem);
    const s = this.load();
    const plan = suggestedPlan(s.products, input);
    if (!plan.apply.length) throw new PosError(plan.blocked.length ? 'Ningún producto se puede cambiar: revisa los avisos' : 'Ningún producto necesita precio sugerido');
    const at = this.opts.now().toISOString();
    for (const r of plan.apply) {
      const p = s.products.find((x) => x.id === r.productId)!;
      s.priceChanges.push({ id: this.opts.newId(), productId: p.id, oldPriceCents: p.priceCents, newPriceCents: r.newCents, user, createdAt: at });
      p.priceCents = r.newCents;
      p.audit = auditOnUpdate(p.audit, user, at);
    }
    const sc = input.scope;
    const scopeName = sc.kind === 'all' ? 'todos los productos' : sc.kind === 'category' ? `categoría ${sc.category.trim()}` : `proveedor ${s.suppliers.find((x) => x.id === sc.supplierId)?.name ?? 'borrado'}`;
    this.note(s, 'producto', user, suggestedPriceText(input, plan.apply.length, scopeName));
    this.save(s);
    return plan;
  }

  /** Alta masiva: todo o nada, una sola escritura. */
  async importProducts(inputs: ProductInput[], user: string, opts: { via?: ProductVia } = {}) {
    const s = this.load();
    const out: Product[] = [];
    inputs.forEach((input, i) => {
      if (input.id) throw new PosError('La importación solo crea productos nuevos');
      try {
        out.push(this.applyProduct(s, input, user, 'Stock inicial (importación)', opts.via ?? 'importacion'));
      } catch (e) {
        throw new PosError(`Producto ${i + 1} (${input.barcode}): ${(e as Error).message}`);
      }
    });
    if (out.length) this.note(s, 'producto', user, `Importó ${out.length} productos desde CSV`);
    this.save(s);
    return out;
  }

  /** Importar que crea y actualiza (bloque 114): todo o nada, una sola escritura. */
  async applyImport(input: { rows: ImportRow[]; mode: ImportStockMode; access: ImportAccess; user: string }): Promise<ImportPlan> {
    const s = this.load();
    const plan = planImport(input.rows, s.products, input.mode, input.access);
    const problem = importPlanProblem(plan);
    if (problem) throw new PosError(problem);
    const note = importMovementNote(input.mode);
    for (const l of plan.lines) {
      try {
        if (l.create) {
          this.applyProduct(s, { ...l.create, unit: 'und', active: true }, input.user, 'Stock inicial (importación)', 'importacion');
        } else if (l.update) {
          const { productId, movement, ...fields } = l.update;
          const prev = s.products.find((x) => x.id === productId)!;
          if (Object.keys(fields).length) this.applyProduct(s, { ...prev, ...fields }, input.user);
          if (movement) {
            const p = s.products.find((x) => x.id === productId)!;
            noCombo(p);
            p.stock = roundQty(p.stock + movement.quantity);
            s.movements.push(this.movement(p.id, movement.type, movement.quantity, p.stock, input.user, undefined, note));
          }
        }
      } catch (e) {
        throw new PosError(`Fila ${l.line} (${l.barcode}): ${(e as Error).message}`);
      }
    }
    this.note(s, 'producto', input.user, importSummaryText(plan, input.mode));
    this.save(s);
    return plan;
  }

  /** Valida (`resolveProductSave`, igual que en la nube) y aplica un alta o edición sobre el estado en memoria (no guarda). */
  private applyProduct(s: State, input: ProductInput, user: string, initialNote = 'Stock inicial', via: ProductVia = 'formulario'): Product {
    // La trazabilidad la pone el repositorio: lo que mande la pantalla en `audit` no cuenta (bloque 193).
    const { audit: _ignored, ...clean } = input;
    const r = resolveProductSave(s, clean);
    if ('error' in r) throw new PosError(r.error);
    const at = this.opts.now().toISOString();
    let product: Product;
    if (r.kind === 'update') {
      const { prev } = r;
      product = { ...r.product, audit: auditOnUpdate(prev.audit, user, at) };
      const i = s.products.findIndex((p) => p.id === prev.id);
      if (prev.priceCents !== product.priceCents) {
        s.priceChanges.push({ id: this.opts.newId(), productId: prev.id, oldPriceCents: prev.priceCents, newPriceCents: product.priceCents, user, createdAt: this.opts.now().toISOString() });
      }
      s.products[i] = product;
      const changed = productChangeText(prev, product, (id) => s.suppliers.find((x) => x.id === id)?.name ?? 'otro');
      if (changed) this.note(s, 'producto', user, changed);
    } else {
      product = { ...r.product, id: this.opts.newId(), audit: auditOnCreate(user, at, via) };
      s.products.push(product);
      if (r.initialStock !== 0) s.movements.push(this.movement(product.id, 'purchase', r.initialStock, r.initialStock, user, undefined, initialNote));
    }
    return product;
  }

  async listPriceChanges(productId: string) {
    return this.load().priceChanges.filter((c) => c.productId === productId).reverse();
  }

  async listAllPriceChanges() {
    return [...this.load().priceChanges].reverse();
  }

  async addStockMovement(input: { productId: string; type: 'purchase' | 'adjustment'; quantity: number; note?: string; user: string }) {
    if (!Number.isFinite(input.quantity) || input.quantity === 0) throw new PosError('Cantidad inválida');
    if (input.type === 'purchase' && input.quantity < 0) throw new PosError('Un ingreso debe ser positivo');
    const s = this.load();
    const p = s.products.find((x) => x.id === input.productId);
    if (!p) throw new PosError('Producto no encontrado');
    noCombo(p);
    p.stock = roundQty(p.stock + input.quantity);
    const m = this.movement(p.id, input.type, input.quantity, p.stock, input.user, undefined, input.note);
    s.movements.push(m);
    this.save(s);
    return m;
  }

  /** Aplica los precios programados que ya rigen hoy (bloque 72). Devuelve true si cambió algo. */
  private applyDuePrices(s: State): boolean {
    const now = this.opts.now().toISOString();
    const due = duePrices(s.scheduledPrices, localDayKey(now));
    for (const sp of due) {
      const p = s.products.find((x) => x.id === sp.productId);
      const problem = !p ? 'El producto ya no existe' : wholesaleConflict(p, sp.priceCents);
      if (problem || !p) {
        Object.assign(sp, { status: 'omitido', doneAt: now, reason: problem ?? 'El producto ya no existe' });
        this.note(s, 'producto', sp.user, `Precio programado no aplicado (${sp.startsOn}): ${problem}`);
        continue;
      }
      const old = p.priceCents;
      Object.assign(sp, { status: 'aplicado', doneAt: now, previousPriceCents: old });
      if (old === sp.priceCents) continue;
      p.priceCents = sp.priceCents;
      p.audit = auditOnUpdate(p.audit, `${sp.user} (programado)`, now);
      s.priceChanges.push({ id: this.opts.newId(), productId: p.id, oldPriceCents: old, newPriceCents: sp.priceCents, user: `${sp.user} (programado)`, createdAt: now });
      this.note(s, 'producto', sp.user, `Precio programado aplicado: ${scheduledPriceText(p.name, old, sp.priceCents, sp.startsOn)}`);
    }
    return due.length > 0;
  }

  async schedulePrice(input: { productId: string; priceCents: number; startsOn: string; user: string }): Promise<ScheduledPrice> {
    const s = this.load();
    const today = localDayKey(this.opts.now().toISOString());
    const problem = scheduledPriceProblem(input, s.products, today, s.scheduledPrices);
    if (problem) throw new PosError(problem);
    const p = s.products.find((x) => x.id === input.productId)!;
    const sp: ScheduledPrice = {
      id: this.opts.newId(),
      productId: p.id,
      priceCents: input.priceCents,
      startsOn: input.startsOn,
      createdAt: this.opts.now().toISOString(),
      user: input.user,
      status: 'pendiente',
    };
    s.scheduledPrices.push(sp);
    this.note(s, 'producto', input.user, `Precio programado: ${scheduledPriceText(p.name, p.priceCents, sp.priceCents, sp.startsOn)}`);
    this.save(s);
    return sp;
  }

  async cancelScheduledPrice(id: string, user: string): Promise<ScheduledPrice> {
    const s = this.load();
    const sp = s.scheduledPrices.find((x) => x.id === id);
    if (!sp) throw new PosError('Precio programado no encontrado');
    if (sp.status !== 'pendiente') throw new PosError('Ese precio ya no está pendiente');
    Object.assign(sp, { status: 'cancelado', doneAt: this.opts.now().toISOString(), doneBy: user });
    const name = s.products.find((x) => x.id === sp.productId)?.name ?? 'Producto';
    this.note(s, 'producto', user, `Precio programado cancelado: ${name} a ${formatPEN(sp.priceCents)} desde el ${sp.startsOn}`);
    this.save(s);
    return sp;
  }

  async listScheduledPrices(): Promise<ScheduledPrice[]> {
    return [...this.load().scheduledPrices].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Conteo por categoría (bloque 70): ajusta juntas las diferencias de lo contado; lo no contado no cambia. */
  async applyCategoryCount(input: { category: string; entries: CategoryCountEntry[]; reason: string; user: string }): Promise<CategoryCountPlan> {
    const s = this.load();
    const plan = categoryCountPlan(s.products, input.category, input.entries);
    const problem = categoryCountProblem(input.category, input.reason, plan);
    if (problem) throw new PosError(problem);
    const note = categoryCountNote(input.category, input.reason);
    for (const r of plan.rows) {
      if (r.diff === 0) continue;
      const p = s.products.find((x) => x.id === r.productId)!;
      p.stock = roundQty(p.stock + r.diff);
      s.movements.push(this.movement(p.id, 'adjustment', r.diff, p.stock, input.user, undefined, note));
    }
    this.note(s, 'producto', input.user, `${note} · ${plan.withDiff} ajuste${plan.withDiff === 1 ? '' : 's'} de ${plan.counted} contado${plan.counted === 1 ? '' : 's'}`);
    this.save(s);
    return plan;
  }

  async registerWaste(input: { productId: string; quantity: number; reason: WasteReason; note?: string; user: string }): Promise<StockMovement> {
    const s = this.load();
    const p = s.products.find((x) => x.id === input.productId);
    if (!p) throw new PosError('Producto no encontrado');
    noCombo(p);
    const problem = wasteProblem(input, p.unit);
    if (problem) throw new PosError(problem);
    p.stock = roundQty(p.stock - input.quantity);
    const m: StockMovement = {
      ...this.movement(p.id, 'adjustment', -input.quantity, p.stock, input.user, undefined, wasteNote(input.reason, input.note)),
      waste: { reason: input.reason, ...(p.costCents != null ? { unitCostCents: p.costCents } : {}) },
    };
    s.movements.push(m);
    this.save(s);
    return m;
  }

  /** Devolución a proveedor (bloque 66): todas las líneas juntas, cada una con el costo de ese momento. */
  async returnToSupplier(input: SupplierReturnInput & { user: string }): Promise<StockMovement[]> {
    const s = this.load();
    const problem = supplierReturnProblem(input, s.products);
    if (problem) throw new PosError(problem);
    for (const l of input.lines) noCombo(s.products.find((x) => x.id === l.productId)!);
    const reason = input.reason as SupplierReturnReason;
    const id = this.opts.newId();
    const note = supplierReturnNote(input.supplier, input.document, reason, input.note);
    const created: StockMovement[] = [];
    for (const l of input.lines) {
      const p = s.products.find((x) => x.id === l.productId)!;
      p.stock = roundQty(p.stock - l.quantity);
      const supplierReturn = {
        id,
        supplier: input.supplier.trim(),
        ...(input.document?.trim() ? { document: input.document.trim() } : {}),
        reason,
        ...(p.costCents != null ? { unitCostCents: p.costCents } : {}),
      };
      const m: StockMovement = { ...this.movement(p.id, 'adjustment', -l.quantity, p.stock, input.user, undefined, note), supplierReturn };
      s.movements.push(m);
      created.push(m);
    }
    this.save(s);
    return created;
  }

  async registerReceipt(input: { lines: { productId: string; quantity: number; expiresOn?: string }[]; supplier?: string; document?: string; user: string }) {
    const s = this.load();
    const created = this.receive(s, input);
    this.save(s); // una sola escritura: la recepción entra completa o no entra
    return created;
  }

  /**
   * La recepción sobre el estado en memoria (no guarda): un movimiento `purchase` por línea con proveedor y documento.
   * La usan la recepción de Inventario y el aplicar de un comprobante (bloque 125, con `purchaseDocId`).
   */
  private receive(s: State, input: { lines: { productId: string; quantity: number; expiresOn?: string }[]; supplier?: string; document?: string; user: string; purchaseDocId?: string }): StockMovement[] {
    const problem = receiptProblem(input.lines);
    if (problem) throw new PosError(problem);
    for (const l of input.lines) {
      const p = s.products.find((x) => x.id === l.productId);
      if (!p) throw new PosError('Producto no encontrado');
      noCombo(p);
    }
    const note = receiptNote(input.supplier, input.document);
    // Datos de la recepción también como campos, para agrupar compras sin leer la nota.
    const receipt: NonNullable<StockMovement['receipt']> = {
      id: this.opts.newId(),
      ...(input.supplier?.trim() ? { supplier: input.supplier.trim() } : {}),
      ...(input.document?.trim() ? { document: input.document.trim() } : {}),
      ...(input.purchaseDocId ? { purchaseDocId: input.purchaseDocId } : {}),
    };
    const created: StockMovement[] = [];
    for (const l of input.lines) {
      const p = s.products.find((x) => x.id === l.productId)!;
      p.stock = roundQty(p.stock + l.quantity);
      const m: StockMovement = { ...this.movement(p.id, 'purchase', l.quantity, p.stock, input.user, undefined, note), receipt, ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}) };
      s.movements.push(m);
      created.push(m);
    }
    return created;
  }

  async findCustomer(docType: DocType, docNumber: string) {
    return this.load().customers.find((c) => c.docType === docType && c.docNumber === docNumber) ?? null;
  }

  async listCustomers() {
    return [...this.load().customers];
  }

  async listCreditAccounts(): Promise<CreditAccount[]> {
    const s = this.load();
    return creditAccounts(s.sales, s.creditPayments, s.customers);
  }

  async creditStatement(docType: DocType, docNumber: string): Promise<StatementEntry[]> {
    const s = this.load();
    return creditStatement(s.sales, s.creditPayments, { docType, docNumber });
  }

  async listCreditPayments(): Promise<CreditPayment[]> {
    return [...this.load().creditPayments];
  }

  async registerCreditPayment(input: { docType: DocType; docNumber: string; amountCents: number; method: PaymentMethod; reference?: string; note?: string; user: string }): Promise<CreditPayment> {
    const s = this.load();
    if (input.docType === 'NONE') throw new PosError('Cliente sin documento');
    const balance = creditBalance(s.sales, s.creditPayments, input);
    const problem = creditPaymentProblem(input.amountCents, input.method, balance);
    if (problem) throw new PosError(problem);
    const reference = input.reference?.trim() ?? '';
    const note = input.note?.trim() ?? '';
    if (reference.length > 60) throw new PosError('La referencia es muy larga (máx. 60 caracteres)');
    if (note.length > 200) throw new PosError('La nota es muy larga (máx. 200 caracteres)');
    const p: CreditPayment = {
      id: this.opts.newId(), docType: input.docType, docNumber: input.docNumber, at: this.opts.now().toISOString(),
      amountCents: input.amountCents, method: input.method as CreditPayment['method'], user: input.user,
      ...(reference ? { reference } : {}), ...(note ? { note } : {}),
    };
    s.creditPayments.push(p);
    const name = s.customers.find((x) => custKey(x) === custKey(input))?.name;
    this.note(s, 'fiado', input.user, `Abono de ${formatPEN(p.amountCents)} (${p.method}) de ${name || `${input.docType} ${input.docNumber}`}; debe ${formatPEN(balance - p.amountCents)}`);
    this.save(s);
    return p;
  }

  async setCreditLimit(input: { docType: DocType; docNumber: string; limitCents: number | null; user: string }): Promise<Customer> {
    if (input.limitCents != null && (!Number.isInteger(input.limitCents) || input.limitCents < 0)) throw new PosError('Tope de fiado inválido');
    const s = this.load();
    const c = s.customers.find((x) => custKey(x) === custKey(input));
    if (!c) throw new PosError('Cliente no encontrado');
    const before = c.creditLimitCents;
    if (input.limitCents == null) delete c.creditLimitCents;
    else c.creditLimitCents = input.limitCents;
    const fmt = (v: number | undefined) => (v == null ? 'sin tope' : formatPEN(v));
    if (before !== c.creditLimitCents) this.note(s, 'fiado', input.user, `Tope de fiado de ${c.name || `${c.docType} ${c.docNumber}`}: ${fmt(before)} → ${fmt(c.creditLimitCents)}`);
    this.save(s);
    return { ...c };
  }

  async renameCustomer(input: { docType: DocType; docNumber: string; name: string }) {
    const err = nameProblem(input.name);
    if (err) throw new PosError(err);
    const s = this.load();
    const c = s.customers.find((x) => x.docType === input.docType && x.docNumber === input.docNumber);
    if (!c) throw new PosError('Cliente no encontrado');
    c.name = input.name.trim();
    this.save(s);
    return { ...c };
  }

  async listPromotions() {
    return [...this.load().promotions];
  }

  async savePromotion(input: PromotionInput & { id?: string }, user: string) {
    const s = this.load();
    const problem = promotionProblem(input, s.products.find((p) => p.id === input.productId));
    if (problem) throw new PosError(problem);
    const clean: PromotionInput = {
      productId: input.productId, kind: input.kind, n: input.n, active: input.active,
      ...(input.kind === 'nxm' ? { m: input.m } : { priceCents: input.priceCents }),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
    };
    if (input.id) {
      const i = s.promotions.findIndex((p) => p.id === input.id);
      if (i < 0) throw new PosError('Promoción no encontrada');
      const prev = s.promotions[i];
      s.promotions[i] = { ...clean, id: prev.id, createdBy: prev.createdBy, createdAt: prev.createdAt };
      const changed = promotionChangeText(prev, s.promotions[i], s.products.find((p) => p.id === prev.productId)?.name ?? 'producto');
      if (changed) this.note(s, 'promocion', user, changed);
      this.save(s);
      return s.promotions[i];
    }
    const promo: Promotion = { ...clean, id: this.opts.newId(), createdBy: user, createdAt: this.opts.now().toISOString() };
    s.promotions.push(promo);
    this.save(s);
    return promo;
  }

  async listSuppliers() {
    return [...this.load().suppliers].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async saveSupplier(input: SupplierInput, user: string) {
    const s = this.load();
    const r = cleanSupplier(input, s.suppliers);
    if ('error' in r) throw new PosError(r.error);
    if (input.id) {
      const i = s.suppliers.findIndex((x) => x.id === input.id);
      if (i < 0) throw new PosError('Proveedor no encontrado');
      const prev = s.suppliers[i];
      s.suppliers[i] = { ...r.supplier, id: prev.id };
      if (prev.name !== r.supplier.name || prev.phone !== r.supplier.phone || prev.note !== r.supplier.note || prev.leadDays !== r.supplier.leadDays) {
        this.note(s, 'producto', user, prev.name !== r.supplier.name ? `Proveedor "${prev.name}" ahora se llama "${r.supplier.name}"` : `Editó el proveedor ${r.supplier.name}`);
      }
      this.save(s);
      return s.suppliers[i];
    }
    const supplier: Supplier = { ...r.supplier, id: this.opts.newId() };
    s.suppliers.push(supplier);
    this.note(s, 'producto', user, `Agregó el proveedor ${supplier.name}`);
    this.save(s);
    return supplier;
  }

  async deleteSupplier(id: string, user: string) {
    const s = this.load();
    const prev = s.suppliers.find((x) => x.id === id);
    if (!prev) throw new PosError('Proveedor no encontrado');
    s.suppliers = s.suppliers.filter((x) => x.id !== id);
    let n = 0;
    for (const p of s.products) {
      if (p.supplierId === id) {
        delete p.supplierId;
        n++;
      }
    }
    this.note(s, 'producto', user, `Quitó el proveedor ${prev.name}${n ? ` (${n} productos quedan sin proveedor habitual)` : ''}`);
    this.save(s);
  }

  async registerSale(input: NewSaleInput): Promise<Sale> {
    if (input.lines.length === 0) throw new PosError('El carrito está vacío');
    const s = this.load();

    // Junta líneas repetidas y recalcula todo desde el catálogo.
    const qtyById = new Map<string, number>();
    const discById = new Map<string, DiscountInput>();
    const bulkById = new Map<string, NewSaleInput['lines'][number]['bulk']>();
    for (const l of input.lines) {
      if (!(l.quantity > 0)) throw new PosError('Cantidad inválida');
      if (l.bulk) {
        if (input.lines.filter((x) => x.productId === l.productId).length > 1) throw new PosError('Producto a granel repetido: júntalo en una sola línea');
        bulkById.set(l.productId, l.bulk);
      }
      if (qtyById.has(l.productId) && (l.discount || discById.has(l.productId))) throw new PosError('Producto repetido con descuento: júntalo en una sola línea');
      qtyById.set(l.productId, roundQty((qtyById.get(l.productId) ?? 0) + l.quantity));
      // Un descuento que dice venir de una promoción no se acepta de la caja: se recalcula abajo.
      if (l.discount && !isAutoDiscount(l.discount)) discById.set(l.productId, l.discount);
    }
    const lines: SaleLine[] = [];
    for (const [productId, quantity] of qtyById) {
      const p = s.products.find((x) => x.id === productId);
      if (!p || !p.active) throw new PosError('Producto no disponible');
      // Un combo (bloque 68) copia sus partes y su costo es el de ellas.
      const unitCost = p.combo?.length ? comboUnitCost(p.combo, s.products) : p.costCents;
      // A granel (bloque 151): cantidad y total salen del catálogo, no de la caja; por monto o porción el total es exacto.
      let lineQty = quantity;
      let lineTotalCents = lineTotal({ unitPriceCents: p.priceCents, quantity });
      const bulkRef = bulkById.get(productId);
      if (bulkRef) {
        const b = sellFromRef(p, { form: bulkRef.form, quantity, amountCents: bulkRef.amountCents, portionId: bulkRef.portionId, count: bulkRef.count });
        if ('error' in b) throw new PosError(b.error);
        lineQty = b.quantity;
        lineTotalCents = b.totalCents;
      }
      lines.push({
        productId, barcode: p.barcode, name: productLabel(p), unitPriceCents: p.priceCents, quantity: lineQty, lineTotalCents,
        ...(bulkRef && isStockFree(p) ? { noStock: true as const } : {}),
        ...(unitCost != null ? { unitCostCents: unitCost } : {}),
        ...(p.combo?.length ? { combo: p.combo.map((it) => ({ ...it })) } : {}),
      });
    }
    if (!this.opts.allowNegativeStock) {
      // Lo que se necesita de cada producto, con los combos abiertos en sus partes.
      for (const [productId, need] of expandQty(lines.filter((l) => !l.noStock))) {
        const p = s.products.find((x) => x.id === productId);
        if (!p) throw new PosError('Una parte del combo ya no existe');
        if (p.stock < need) {
          const combo = lines.find((l) => l.combo?.some((it) => it.productId === productId));
          throw new PosError(`Stock insuficiente de "${p.name}" (hay ${p.stock})${combo ? `: es parte del combo "${combo.name}"` : ''}`);
        }
      }
    }
    // Descuentos: se validan aquí con los precios del catálogo y quedan con motivo y usuario.
    // Promociones vigentes donde no hay descuento manual (no se suman).
    const prodOf = (id: string) => s.products.find((x) => x.id === id)!;
    const priced = withPromotions(
      lines.map((l) => ({
        ...l,
        unit: prodOf(l.productId).unit,
        // A granel por monto o porción el precio ya está dicho: sin precio por mayor (bloque 151).
        wholesale: bulkById.get(l.productId) && bulkById.get(l.productId)!.form !== 'weight' ? undefined : prodOf(l.productId).wholesale,
        bulk: bulkById.has(l.productId) ? { form: bulkById.get(l.productId)!.form, amountCents: l.lineTotalCents } : undefined,
        discount: discById.get(l.productId),
      })),
      s.promotions,
      localDayKey(this.opts.now().toISOString()),
    );
    for (const l of priced) {
      if (!l.discount) continue;
      const problem = discountProblem(l.discount, l.lineTotalCents);
      if (problem) throw new PosError(`${l.name}: ${problem}`);
    }
    const totals = checkoutTotals(priced, input.saleDiscount);
    if (input.saleDiscount) {
      const problem = discountProblem(input.saleDiscount, totals.grossCents - totals.lineDiscountCents);
      if (problem) throw new PosError(`Descuento a la venta: ${problem}`);
    }
    const applied = (d: DiscountInput, cents: number): AppliedDiscount => ({ kind: d.kind, value: d.value, reason: d.reason.trim(), cents, user: d.approvedBy?.trim() || input.cashier, ...(d.promotionId ? { promotionId: d.promotionId } : {}), ...(d.wholesale ? { wholesale: true } : {}) });
    priced.forEach((l, i) => {
      if (l.discount) lines[i].discount = applied(l.discount, totals.lineDiscounts[i]);
    });

    const customerErr = validateCustomer(input.customer, totals.totalCents);
    if (customerErr) throw new PosError(customerErr);
    if (!paymentsCover(input.payments, totals.totalCents)) throw new PosError('Los pagos no cubren el total exacto');
    if (input.payments.some((p) => p.method === 'fiado')) {
      const known = input.customer ? s.customers.find((x) => custKey(x) === custKey(input.customer!)) : undefined;
      const who = input.customer ? { ...input.customer, name: input.customer.name?.trim() || known?.name } : null;
      const problem = creditSaleProblem(input.payments, who, creditBalance(s.sales, s.creditPayments, who ?? { docType: 'NONE', docNumber: '' }), known?.creditLimitCents);
      if (problem) throw new PosError(problem);
      if (who && !input.customer!.name?.trim()) input = { ...input, customer: who };
    }

    const sale: Sale = {
      id: this.opts.newId(),
      number: s.nextSaleNumber++,
      createdAt: this.opts.now().toISOString(),
      cashier: input.cashier,
      customer: input.customer && input.customer.docType !== 'NONE' ? { docType: input.customer.docType, docNumber: input.customer.docNumber, ...(input.customer.name ? { name: input.customer.name } : {}) } : null,
      lines,
      subtotalCents: totals.subtotalCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      payments: input.payments,
      status: 'completed',
    };
    if (input.saleDiscount && totals.saleDiscountCents > 0) sale.discount = applied(input.saleDiscount, totals.saleDiscountCents);

    for (const l of lines) {
      for (const part of this.stockParts(l)) {
        const p = s.products.find((x) => x.id === part.productId);
        if (!p) continue;
        p.stock = roundQty(p.stock - part.quantity);
        s.movements.push(this.movement(p.id, 'sale', -part.quantity, p.stock, input.cashier, sale.id, `Venta #${sale.number}${l.combo?.length ? ` · combo ${l.name}` : ''}`));
      }
    }
    if (sale.customer) {
      const c = sale.customer;
      const i = s.customers.findIndex((x) => x.docType === c.docType && x.docNumber === c.docNumber);
      if (i < 0) s.customers.push({ ...c });
      else if (c.name) s.customers[i] = { ...s.customers[i], name: c.name };
    }
    s.sales.push(sale);
    this.save(s); // una sola escritura = la venta entra completa o no entra
    return sale;
  }

  async voidSale(saleId: string, reason: string, user: string): Promise<Sale> {
    const why = reason.trim();
    if (why.length < 3) throw new PosError('Escribe el motivo de la anulación');
    if (why.length > 200) throw new PosError('El motivo es muy largo (máx. 200 caracteres)');
    const s = this.load();
    const sale = s.sales.find((x) => x.id === saleId);
    if (!sale) throw new PosError('Venta no encontrada');
    if (sale.status === 'voided') throw new PosError(`La venta #${sale.number} ya estaba anulada`);
    // Lo ya devuelto en devoluciones parciales no vuelve a entrar.
    for (const [productId, back] of returnableQty(sale)) {
      if (back <= 0) continue;
      const line = sale.lines.find((l) => l.productId === productId);
      for (const part of this.stockParts({ productId, quantity: back, combo: line?.combo, noStock: line?.noStock })) {
        const p = s.products.find((x) => x.id === part.productId);
        if (!p) continue; // producto borrado: la venta se anula igual, sin movimiento
        p.stock = roundQty(p.stock + part.quantity);
        s.movements.push(this.movement(p.id, 'void', part.quantity, p.stock, user, sale.id, `Anulación #${sale.number}: ${why}`));
      }
    }
    const voided: Sale = { ...sale, status: 'voided', voided: { reason: why, user, at: this.opts.now().toISOString() } };
    s.sales[s.sales.indexOf(sale)] = voided;
    this.save(s);
    return voided;
  }

  async returnItems(input: { saleId: string; lines: { productId: string; quantity: number }[]; reason: string; refundMethod: PaymentMethod; user: string }): Promise<Sale> {
    const why = input.reason.trim();
    if (why.length < 3) throw new PosError('Escribe el motivo de la devolución');
    if (why.length > 200) throw new PosError('El motivo es muy largo (máx. 200 caracteres)');
    const s = this.load();
    const sale = s.sales.find((x) => x.id === input.saleId);
    if (!sale) throw new PosError('Venta no encontrada');
    const plan = planReturn(sale, input.lines);
    if ('error' in plan) throw new PosError(plan.error);
    if (input.refundMethod === 'fiado') {
      // Descontar del fiado solo si la venta fue fiada, y hasta lo que se fió en ella.
      const left = saleCreditCents(sale) - saleCreditRefundCents(sale);
      if (left <= 0) throw new PosError('Esta venta no fue fiada: devuelve con otro medio');
      if (plan.refundCents > left) throw new PosError(`Solo se fiaron ${formatPEN(left)} en esta venta: devuelve el resto con otro medio`);
    }
    const ret: SaleReturn = { id: this.opts.newId(), at: this.opts.now().toISOString(), user: input.user, reason: why, lines: plan.lines, refundCents: plan.refundCents, refundMethod: input.refundMethod };
    for (const l of plan.lines) {
      const line = sale.lines.find((x) => x.productId === l.productId);
      for (const part of this.stockParts({ productId: l.productId, quantity: l.quantity, combo: line?.combo, noStock: line?.noStock })) {
        const p = s.products.find((x) => x.id === part.productId);
        if (!p) continue;
        p.stock = roundQty(p.stock + part.quantity);
        s.movements.push(this.movement(p.id, 'return', part.quantity, p.stock, input.user, sale.id, `Devolución #${sale.number}: ${why}`));
      }
    }
    const updated: Sale = { ...sale, returns: [...(sale.returns ?? []), ret] };
    s.sales[s.sales.indexOf(sale)] = updated;
    this.save(s);
    return updated;
  }

  async listSales(limit = 50) {
    return [...this.load().sales].reverse().slice(0, limit);
  }

  async listMovements(productId?: string, limit = 200) {
    const all = this.load().movements.filter((m) => !productId || m.productId === productId);
    return all.reverse().slice(0, limit);
  }

  async getAdminPinHash() {
    return this.load().adminPinHash;
  }

  async setAdminPinHash(hash: string) {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new PosError('Hash de PIN inválido');
    const s = this.load();
    this.note(s, 'seguridad', 'Admin', s.adminPinHash ? 'Cambió el PIN de Admin' : 'Creó el PIN de Admin');
    s.adminPinHash = hash;
    // Mientras descuento, anulación y registro en caja pidan el PIN de Admin (hasta el bloque 109), el dueño lo comparte.
    const owner = s.users.find((u) => u.id === MIGRATED_OWNER_ID);
    if (owner) owner.pinHash = hash;
    this.save(s);
  }

  /** Usuarios del equipo, en el orden en que se crearon (bloque 106). */
  async listUsers() {
    return this.load().users.map((u) => ({ ...u, permissions: [...u.permissions] }));
  }

  /** Quién hace el cambio: debe existir y estar activo. */
  private actor(s: State, actorId: string): User {
    const a = s.users.find((u) => u.id === actorId);
    if (!a || !a.active) throw new PosError('Usuario no válido o desactivado');
    return a;
  }

  async saveUser(input: UserInput, actorId: string) {
    const s = this.load();
    const actor = this.actor(s, actorId);
    const before = input.id ? s.users.find((u) => u.id === input.id) ?? null : null;
    if (input.id && !before) throw new PosError('No existe ese usuario');
    let next: User;
    try {
      next = buildUser(input, before, { id: this.opts.newId(), now: this.opts.now().toISOString() });
    } catch (e) {
      throw new PosError((e as Error).message);
    }
    const nameProblem = userNameProblem(next.name, s.users, next.id);
    if (nameProblem) throw new PosError(nameProblem);
    const problem = userChangeProblem(actor, s.users, next);
    if (problem) throw new PosError(problem);
    const text = userChangeText(before, next);
    if (!text) return { ...next };
    if (before) s.users = s.users.map((u) => (u.id === next.id ? next : u));
    else s.users.push(next);
    this.note(s, 'equipo', actor.name, text);
    this.save(s);
    return { ...next };
  }

  /**
   * Pone o cambia el PIN (se guarda su hash SHA-256). Cada uno puede poner el suyo; el de otro lo cambia quien puede
   * editar a ese usuario (mismas reglas que al guardarlo).
   */
  async setUserPin(userId: string, pin: string, actorId: string) {
    const pinBad = pinProblem(pin);
    if (pinBad) throw new PosError(pinBad);
    const pinHash = await hashPin(pin);
    const s = this.load();
    const actor = this.actor(s, actorId);
    const target = s.users.find((u) => u.id === userId);
    if (!target) throw new PosError('No existe ese usuario');
    if (!target.active) throw new PosError('El usuario está desactivado');
    if (actor.id !== target.id) {
      const problem = userChangeProblem(actor, s.users, target);
      if (problem) throw new PosError(problem);
    }
    const self = actor.id === target.id;
    const what = target.pinHash ? 'Cambió el PIN' : 'Puso el PIN';
    this.note(s, 'equipo', actor.name, self ? `${what} propio` : `${what} de ${target.name}`);
    target.pinHash = pinHash;
    if (target.id === MIGRATED_OWNER_ID) s.adminPinHash = pinHash;
    this.save(s);
  }

  /** PIN de quien entra, contra el hash de este equipo y con el bloqueo de 5 errados (domain/login.ts). */
  async checkPin(userId: string, pin: string): Promise<LoginResult> {
    const u = this.load().users.find((x) => x.id === userId && x.active);
    if (!u) throw new PosError('Ese usuario no existe o está desactivado');
    return tryLogin(u, pin, this.attempts, this.opts.now());
  }

  /** Autorización de un paso (domain/authorize.ts): sin PIN si es quien está en la caja; si no, con el PIN del que autoriza. */
  async authorizeStep(input: { currentId: string | null; authorizerId: string; permission: PermissionId; pin: string }): Promise<AuthorizeStepResult> {
    const users = this.load().users;
    const current = users.find((u) => u.id === input.currentId) ?? null;
    const r = await authorize({ users, current, authorizerId: input.authorizerId, permission: input.permission, pin: input.pin, store: this.attempts, now: this.opts.now() });
    if (!r.ok) return r;
    return { ok: true, user: { ...r.user, permissions: [...r.user.permissions] }, by: authorizedByText(r.user, current) };
  }

  async deactivateUser(userId: string, actorId: string) {
    const s = this.load();
    const actor = this.actor(s, actorId);
    const problem = deactivateProblem(actor, s.users, userId);
    if (problem) throw new PosError(problem);
    const target = s.users.find((u) => u.id === userId)!;
    if (!target.active) return { ...target };
    target.active = false;
    this.note(s, 'equipo', actor.name, `Desactivó el usuario ${target.name}`);
    this.save(s);
    return { ...target };
  }

  async getSettings() {
    return this.load().settings;
  }

  async saveSettings(settings: Settings, user = 'Admin', opts?: AppearanceSaveOptions) {
    const clean = trimSettings(normalizeSettings(settings));
    const problem = settingsProblem(clean);
    if (problem) throw new PosError(problem);
    const s = this.load();
    const changed = settingsChangeText(s.settings, clean);
    const how = appearanceSaveNote(opts, formatVersionDate);
    if (changed) this.note(s, 'configuracion', user, how ? `${how} · ${changed}` : changed);
    s.appearanceVersions = addAppearanceVersion(s.appearanceVersions, appearanceDataOf(s.settings), appearanceDataOf(clean), { at: this.opts.now().toISOString(), user, newId: this.opts.newId, ...opts });
    s.settings = clean;
    this.save(s);
    return clean;
  }

  async listAppearanceVersions() {
    return structuredClone(this.load().appearanceVersions);
  }

  async getOpenShift() {
    return this.load().shifts.find((x) => !x.closed) ?? null;
  }

  async listShifts(limit = 30) {
    return [...this.load().shifts].sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, limit);
  }

  async openShift(input: { openingFloatCents: number; user: string }) {
    if (!Number.isInteger(input.openingFloatCents) || input.openingFloatCents < 0) throw new PosError('Fondo inicial inválido');
    const s = this.load();
    if (s.shifts.some((x) => !x.closed)) throw new PosError('Ya hay un turno abierto: ciérralo primero');
    const shift: CashShift = { id: this.opts.newId(), openedAt: shiftOpeningAt(this.opts.now(), s.shifts), openedBy: input.user, openingFloatCents: input.openingFloatCents };
    s.shifts.push(shift);
    this.save(s);
    return shift;
  }

  async closeShift(input: { countedCents: number; note?: string; user: string; count?: CashCount }) {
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
    const s = this.load();
    const shift = s.shifts.find((x) => !x.closed);
    if (!shift) throw new PosError('No hay un turno abierto');
    const at = this.opts.now().toISOString();
    // Hasta el instante del cierre, incluido (el sufijo hace que una venta del mismo milisegundo cuente).
    const cash = shiftCash(s.sales, shift.openingFloatCents, shift.openedAt, at + '\uffff', s.creditPayments, s.cashMoves);
    const differenceCents = input.countedCents - cash.expectedCents;
    if (differenceCents !== 0 && note.length < 3) throw new PosError('Hay diferencia: escribe una nota (por ejemplo, qué pasó)');
    shift.closed = { at, by: input.user, countedCents: input.countedCents, expectedCents: cash.expectedCents, differenceCents, salesCount: cash.salesCount, ...(note ? { note } : {}), ...(count ? { count } : {}) };
    this.save(s);
    return shift;
  }

  /** Qué stock mueve una línea: el producto, o las partes de un combo (bloque 68). */
  private stockParts(l: { productId: string; quantity: number; combo?: { productId: string; quantity: number }[]; noStock?: boolean }): { productId: string; quantity: number }[] {
    if (l.noStock) return []; // granel sin control de stock (bloque 151)
    if (!l.combo?.length) return [{ productId: l.productId, quantity: l.quantity }];
    return l.combo.map((it) => ({ productId: it.productId, quantity: roundQty(l.quantity * it.quantity) }));
  }

  private movement(productId: string, type: StockMovement['type'], quantity: number, stockAfter: number, user: string, saleId?: string, note?: string): StockMovement {
    const m: StockMovement = { id: this.opts.newId(), productId, type, quantity, stockAfter, user, createdAt: this.opts.now().toISOString() };
    if (saleId) m.saleId = saleId;
    if (note) m.note = note;
    return m;
  }
}
