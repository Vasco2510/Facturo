import type { SupplierReturnReason } from './supplierReturns';
import type { ComboItem } from './combos';
import type { WasteReason } from './waste';
import type { WholesaleTier } from './wholesale';
import type { BulkSelling } from './bulk';
import type { ProductProfile } from './productProfile';
import type { ProductAudit } from './productAudit';
/** Montos siempre en céntimos (enteros) para evitar errores de redondeo. */
export type Cents = number;

import type { AppliedDiscount, DiscountInput } from './discount';

export type Unit = 'und' | 'kg';

/** La ficha completa (bloque 154: marca, contenido, nota, unidades por caja, IGV, perecible, ubicación, stock máximo, alias, unidad SUNAT) viene de `ProductProfile`. */
export interface Product extends ProductProfile {
  id: string;
  barcode: string;
  name: string;
  priceCents: Cents; // precio de venta, IGV incluido
  stock: number;
  unit: Unit;
  active: boolean;
  category?: string;
  costCents?: Cents; // costo de compra opcional, para ver margen
  plu?: string; // código del producto en la balanza (solo granel)
  minStock: number; // aviso de reposición cuando stock <= minStock; 0 = sin aviso
  altBarcodes?: string[]; // códigos extra que también encuentran el producto (bloque 46)
  supplierId?: string; // proveedor habitual (bloque 51)
  wholesale?: WholesaleTier[]; // precios por mayor (bloque 52), de menor a mayor cantidad
  /** Combo (bloque 68): al venderse descuenta estas partes. Su stock se lee como lo que alcanza con ellas. */
  combo?: ComboItem[];
  /** Formas de vender a granel (bloque 150); solo en kg. Sin este campo se vende por peso con stock exacto. */
  bulk?: BulkSelling;
  /** Quién lo registró y cuándo, y su último cambio (bloque 193). Lo pone el repositorio, nunca la pantalla. */
  audit?: ProductAudit;
}

/** Historial de precios: cada cambio de precio queda registrado (trazabilidad). */
export interface PriceChange {
  id: string;
  productId: string;
  oldPriceCents: Cents;
  newPriceCents: Cents;
  user: string;
  createdAt: string;
}

/** 'fiado' (bloque 58): no entra dinero; el cliente queda debiendo y paga después con abonos. */
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'yape' | 'plin' | 'transferencia' | 'fiado';

export type DocType = 'DNI' | 'CE' | 'RUC' | 'NONE';

export interface Customer {
  docType: DocType;
  docNumber: string;
  name?: string;
  creditLimitCents?: Cents; // tope de fiado (bloque 58); solo en la lista de clientes, no en las ventas
}

export interface CartLine {
  productId: string;
  barcode: string;
  name: string;
  unitPriceCents: Cents;
  quantity: number;
  stock: number; // stock conocido al momento de escanear (solo para avisos)
  unit?: Unit;
  discount?: DiscountInput;
  wholesale?: WholesaleTier[]; // copia del producto, para mostrar el precio por mayor en la caja
  /** Venta a granel desde «Sin código» (bloque 151): lo que se cobra exacto y de qué forma salió. */
  bulk?: BulkLine;
}

/** Cómo se vendió a granel una línea (bloque 151): por peso, por monto o por porción. */
export interface BulkLine {
  form: 'weight' | 'amount' | 'portion';
  amountCents: Cents; // lo que se cobra por la línea, exacto (en peso, el precio por kg × peso)
  portionId?: string;
  count?: number; // porciones
  text: string; // lo que hay que entregar, para el vendedor
}

export interface Payment {
  method: PaymentMethod;
  amountCents: Cents;
  receivedCents?: Cents; // solo efectivo
  changeCents?: Cents; // vuelto, solo efectivo
  reference?: string; // N° de operación Yape/Plin/tarjeta
}

export interface SaleLine {
  productId: string;
  barcode: string;
  name: string; // copia del nombre al momento de la venta
  unitPriceCents: Cents;
  quantity: number;
  lineTotalCents: Cents; // precio × cantidad, antes de descuentos
  discount?: AppliedDiscount; // descuento de esta línea
  unitCostCents?: Cents; // costo del producto al momento de vender (bloque 56), si tenía
  /** Partes de un combo por unidad, copiadas al vender (bloque 68): devoluciones y anulaciones las usan. */
  combo?: ComboItem[];
  /** Granel sin control de stock (bloque 151): vender, anular y devolver no mueven el stock. */
  noStock?: true;
}

export type SaleStatus = 'completed' | 'voided';

export interface Sale {
  id: string;
  number: number; // correlativo interno del ticket
  mergedFrom?: { number: number; at: string }; // vino de datos guardados aparte (bloque 48): número original y cuándo se unió
  createdAt: string; // ISO
  cashier: string;
  customer: Customer | null;
  lines: SaleLine[];
  subtotalCents: Cents; // op. gravada (sin IGV)
  taxCents: Cents; // IGV
  totalCents: Cents;
  payments: Payment[];
  status: SaleStatus;
  voided?: { reason: string; user: string; at: string }; // solo si status = 'voided'
  returns?: SaleReturn[]; // devoluciones parciales, en orden
  discount?: AppliedDiscount; // descuento a toda la venta (después de los de línea)
}

export interface SaleReturnLine {
  productId: string;
  name: string;
  quantity: number;
  amountCents: Cents; // lo que se reembolsa por esta línea (precio de la venta × cantidad)
}

export interface SaleReturn {
  id: string;
  at: string; // ISO
  user: string;
  reason: string;
  lines: SaleReturnLine[];
  refundCents: Cents;
  refundMethod: PaymentMethod;
}

export type MovementType = 'sale' | 'purchase' | 'adjustment' | 'return' | 'void';

export interface StockMovement {
  id: string;
  productId: string;
  type: MovementType;
  quantity: number; // con signo: negativo sale, positivo entra
  stockAfter: number;
  saleId?: string;
  note?: string;
  user: string;
  createdAt: string;
  /** Solo en ingresos por recepción. `purchaseDocId`: el comprobante de compra que la generó al aplicarse (bloque 125). */
  receipt?: { id: string; supplier?: string; document?: string; purchaseDocId?: string };
  expiresOn?: string; // AAAA-MM-DD: vencimiento de lo recibido (bloque 57), opcional
  /** Merma con motivo (bloque 62): solo en ajustes negativos hechos como merma. */
  waste?: { reason: WasteReason; unitCostCents?: Cents };
  /** Devolución a proveedor (bloque 66): solo en ajustes negativos; el costo es el de ese momento. */
  supplierReturn?: { id: string; supplier: string; document?: string; reason: SupplierReturnReason; unitCostCents?: Cents };
}

/** Lo que la caja envía para registrar una venta. Los totales los recalcula el repositorio. */
export interface NewSaleInput {
  cashier: string;
  customer: Customer | null;
  lines: { productId: string; quantity: number; discount?: DiscountInput; bulk?: Pick<BulkLine, 'form' | 'amountCents' | 'portionId' | 'count'> }[];
  saleDiscount?: DiscountInput | null;
  payments: Payment[];
}
