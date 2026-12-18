/**
 * Alta o edición de un producto: valida la entrada y arma el producto final (bloque 174). Lo usan los dos backends:
 * `LocalRepository` lo aplica sobre su estado y `SupabaseRepository` manda el resultado a `save_products` (la base
 * vuelve a revisar todo con sus triggers). Así el mismo producto da los mismos errores en el navegador y en la nube.
 *
 * Reglas: código y nombre obligatorios; precio y costo enteros no negativos; PLU de 4 a 6 dígitos solo en granel y
 * sin repetir; códigos extra sin choques; precios por mayor (`cleanTiers`); combos (`cleanCombo`) por unidad, sin
 * precio por mayor, sin ser parte de otro combo y sin stock propio; proveedor existente. El stock nunca cambia al
 * editar; al crear, el stock inicial queda aparte (`initialStock`) para dejarlo como movimiento.
 */
import { cleanBulk } from './bulk';
import { cleanCombo } from './combos';
import { cleanAltCodes, codeClash } from './productCodes';
import type { Product } from './types';
import { cleanProfile, profileOf, withProfile } from './productProfile';
import { cleanTiers } from './wholesale';

/** Lo que llega del formulario (igual que `ProductInput` del repositorio). */
export type ProductSaveInput = Omit<Product, 'id' | 'stock' | 'minStock'> & { id?: string; stock?: number; minStock?: number };

export interface ProductSaveContext {
  products: readonly Product[];
  suppliers: readonly { id: string }[];
}

export type ProductSaveResult =
  | { kind: 'create'; product: Omit<Product, 'id'>; initialStock: number }
  | { kind: 'update'; prev: Product; product: Product }
  | { error: string };

export function resolveProductSave(ctx: ProductSaveContext, input: ProductSaveInput): ProductSaveResult {
  const fail = (error: string): ProductSaveResult => ({ error });
  const barcode = input.barcode.trim();
  const name = input.name.trim();
  if (!barcode || !name) return fail('El código y el nombre son obligatorios');
  if (!Number.isInteger(input.priceCents) || input.priceCents < 0) return fail('El precio no puede ser negativo');
  if (input.costCents != null && (!Number.isInteger(input.costCents) || input.costCents < 0)) return fail('El costo no puede ser negativo');
  if (input.minStock != null && (!Number.isInteger(input.minStock) || input.minStock < 0)) return fail('El stock mínimo debe ser un entero desde 0');
  if (input.unit !== 'und' && input.unit !== 'kg') return fail('Unidad inválida');
  const plu = input.unit === 'kg' ? input.plu?.trim() || undefined : undefined;
  if (plu != null) {
    if (!/^\d{4,6}$/.test(plu)) return fail('El código de balanza (PLU) debe tener de 4 a 6 dígitos');
    const other = ctx.products.find((p) => p.plu === plu && p.id !== input.id);
    if (other) return fail(`El PLU ${plu} ya es de "${other.name}"`);
  }
  const alts = cleanAltCodes(barcode, input.altBarcodes);
  if ('error' in alts) return fail(alts.error);
  const clash = codeClash(ctx.products as Product[], [barcode, ...alts.codes], input.id);
  if (clash) return fail(`El código ${clash.code} ya es de "${clash.owner.name}"`);
  let wholesale: Product['wholesale'];
  if (input.wholesale !== undefined) {
    const w = cleanTiers(input.wholesale, input.priceCents, input.unit);
    if ('error' in w) return fail(w.error);
    wholesale = w.tiers;
  }
  let combo: Product['combo'];
  if (input.combo !== undefined) {
    const c = cleanCombo(input.combo, { id: input.id, unit: input.unit }, ctx.products as Product[]);
    if ('error' in c) return fail(c.error);
    combo = c.combo;
    if (combo.length && input.id) {
      const parent = ctx.products.find((p) => p.combo?.some((it) => it.productId === input.id));
      if (parent) return fail(`Este producto es parte del combo "${parent.name}": no puede ser combo`);
    }
    if (combo.length && input.wholesale?.length) return fail('Un combo no lleva precio por mayor');
  }
  let bulk: Product['bulk'];
  if (input.bulk !== undefined) {
    const b = cleanBulk(input.bulk, input.unit);
    if ('error' in b) return fail(b.error);
    bulk = b.bulk;
  }
  const supplierId = input.supplierId?.trim() || undefined;
  if (supplierId && !ctx.suppliers.some((x) => x.id === supplierId)) return fail('Ese proveedor ya no existe');
  const category = input.category?.trim() || undefined;
  const clean: ProductSaveInput = { ...input, barcode, name, category, plu, ...(input.altBarcodes !== undefined ? { altBarcodes: alts.codes } : {}) };
  if (clean.altBarcodes?.length === 0) delete clean.altBarcodes;
  if (clean.category === undefined) delete clean.category;
  if (clean.plu === undefined) delete clean.plu;
  if (clean.costCents == null) delete clean.costCents;
  if (input.wholesale !== undefined) {
    if (wholesale?.length) clean.wholesale = wholesale;
    else delete clean.wholesale;
  }
  if ('supplierId' in input) {
    if (supplierId) clean.supplierId = supplierId;
    else delete clean.supplierId;
  }
  if (input.combo !== undefined) {
    if (combo?.length) clean.combo = combo;
    else delete clean.combo;
  }
  if (input.bulk !== undefined) {
    if (bulk) clean.bulk = bulk;
    else delete clean.bulk;
  }

  if (input.id) {
    const prev = ctx.products.find((p) => p.id === input.id);
    if (!prev) return fail('Producto no encontrado');
    const { stock: _ignored, ...rest } = clean;
    void _ignored;
    // El stock solo cambia por movimientos, nunca editando el producto.
    const product: Product = { ...prev, ...rest, id: prev.id, stock: prev.stock, minStock: rest.minStock ?? prev.minStock };
    if (!('category' in rest)) delete product.category;
    if (!('plu' in rest)) delete product.plu;
    if (!('costCents' in rest)) delete product.costCents;
    // Si el formulario mandó la lista de códigos extra (aunque vacía), manda esa lista.
    if (input.altBarcodes !== undefined && !('altBarcodes' in rest)) delete product.altBarcodes;
    // Igual con el proveedor: si vino el campo vacío, el producto queda sin proveedor habitual.
    if ('supplierId' in input && !('supplierId' in rest)) delete product.supplierId;
    if (input.wholesale !== undefined && !('wholesale' in rest)) delete product.wholesale;
    if (input.combo !== undefined && !('combo' in rest)) delete product.combo;
    if (input.bulk !== undefined && !('bulk' in rest)) delete product.bulk;
    // Si el producto deja de ser de kg, ya no hay formas de venta a granel.
    if (product.unit !== 'kg') delete product.bulk;
    // La ficha (bloque 154) se limpia completa con el producto ya armado: así un campo borrado en el formulario se quita.
    const prof = cleanProfile(profileOf(product), { unit: product.unit, minStock: product.minStock });
    if ('error' in prof) return fail(prof.error);
    const full = withProfile(product, prof.profile);
    if (full.combo?.length && full.unit !== 'und') return fail('Un combo se vende por unidad');
    if (full.combo?.length && !prev.combo?.length && prev.stock !== 0) return fail(`"${prev.name}" tiene stock propio (${prev.stock}): déjalo en 0 con un ajuste antes de volverlo combo`);
    // Un cambio de precio que deja un precio por mayor igual o más caro se rechaza.
    if (full.wholesale?.length) {
      const w = cleanTiers(full.wholesale, full.priceCents, full.unit);
      if ('error' in w) return fail(w.error);
    }
    return { kind: 'update', prev, product: full };
  }
  const { stock: initial = 0, id: _noId, ...rest } = clean;
  void _noId;
  if (!Number.isFinite(initial) || initial < 0) return fail('Stock inicial inválido');
  if (rest.combo?.length && initial !== 0) return fail('Un combo no lleva stock propio: se cuenta con el de sus partes');
  const created = { ...rest, stock: initial, minStock: rest.minStock ?? 0 };
  const prof = cleanProfile(profileOf(created), { unit: created.unit, minStock: created.minStock });
  if ('error' in prof) return fail(prof.error);
  return { kind: 'create', product: withProfile(created, prof.profile), initialStock: initial };
}
