import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import { SEED_PRODUCTS } from './seed';

const make = (allowNegativeStock = true) => {
  let n = 0;
  return new LocalRepository(new MemoryStore(), { allowNegativeStock, newId: () => `id${++n}` });
};

describe('LocalRepository', () => {
  it('encuentra productos por código', async () => {
    const r = make();
    expect((await r.findProductByBarcode(SEED_PRODUCTS[0].barcode))?.name).toBe(SEED_PRODUCTS[0].name);
    expect(await r.findProductByBarcode('000')).toBeNull();
  });

  it('registra venta, descuenta stock y deja movimientos', async () => {
    const r = make();
    const [a, b] = SEED_PRODUCTS;
    const total = a.priceCents * 2 + b.priceCents;
    const sale = await r.registerSale({
      cashier: 'Caja 1',
      customer: { docType: 'DNI', docNumber: '12345678' },
      lines: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }, { productId: a.id, quantity: 1 }],
      payments: [{ method: 'efectivo', amountCents: total, receivedCents: 5000, changeCents: 5000 - total }],
    });
    expect(sale.number).toBe(1);
    expect(sale.totalCents).toBe(total);
    expect(sale.lines).toHaveLength(2);
    const prods = await r.listProducts();
    expect(prods.find((x) => x.id === a.id)!.stock).toBe(a.stock - 2);
    const movs = await r.listMovements(a.id);
    expect(movs[0]).toMatchObject({ type: 'sale', quantity: -2, stockAfter: a.stock - 2, saleId: sale.id });
    expect(await r.findCustomer('DNI', '12345678')).not.toBeNull();
  });

  it('corrige el nombre del cliente sin tocar las ventas ya emitidas', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    const sale = await r.registerSale({ cashier: 'c', customer: { docType: 'DNI', docNumber: '12345678', name: 'Ana' }, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: a.priceCents }] });
    await expect(r.renameCustomer({ docType: 'DNI', docNumber: '12345678', name: 'A' })).rejects.toThrow(/al menos/);
    await expect(r.renameCustomer({ docType: 'DNI', docNumber: '87654321', name: 'Otra' })).rejects.toThrow(/no encontrado/);
    expect(await r.renameCustomer({ docType: 'DNI', docNumber: '12345678', name: '  Ana Núñez ' })).toMatchObject({ name: 'Ana Núñez' });
    expect((await r.listCustomers()).map((c) => c.name)).toEqual(['Ana Núñez']);
    expect((await r.listSales(10)).find((x) => x.id === sale.id)!.customer!.name).toBe('Ana');
  });

  it('aplica la promoción vigente sola y no la suma al descuento manual', async () => {
    const r = make();
    const [a, b] = SEED_PRODUCTS;
    await expect(r.savePromotion({ productId: 'p11', kind: 'nxm', n: 3, m: 2, active: true }, 'Admin')).rejects.toThrow(/por unidad/);
    const promo = await r.savePromotion({ productId: a.id, kind: 'nxm', n: 3, m: 2, active: true }, 'Admin');
    const gross = a.priceCents * 4 + b.priceCents * 3;
    const total = gross - a.priceCents; // 4 de a: un grupo de 3 → 1 gratis
    // La caja manda un "descuento de promoción" inflado en b: se ignora y b no tiene promoción.
    const sale = await r.registerSale({
      cashier: 'c', customer: null,
      lines: [{ productId: a.id, quantity: 4 }, { productId: b.id, quantity: 3, discount: { kind: 'amount', value: 50, reason: 'Promo falsa', promotionId: 'zzz' } }],
      payments: [{ method: 'yape', amountCents: total }],
    });
    expect(sale.totalCents).toBe(total);
    expect(sale.lines[0].discount).toMatchObject({ cents: a.priceCents, user: 'Promoción', promotionId: promo.id, reason: 'Promo: Lleva 3, paga 2' });
    expect(sale.lines[1].discount).toBeUndefined();
    // Con descuento manual, la promoción no se aplica.
    const manual = await r.registerSale({
      cashier: 'c', customer: null,
      lines: [{ productId: a.id, quantity: 3, discount: { kind: 'amount', value: 10, reason: 'golpeado', approvedBy: 'Admin' } }],
      payments: [{ method: 'yape', amountCents: a.priceCents * 3 - 10 }],
    });
    expect(manual.lines[0].discount).toMatchObject({ cents: 10, reason: 'golpeado' });
    // Desactivada, deja de aplicarse.
    await r.savePromotion({ ...promo, active: false }, 'Admin');
    const off = await r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: 3 }], payments: [{ method: 'yape', amountCents: a.priceCents * 3 }] });
    expect(off.lines[0].discount).toBeUndefined();
    expect((await r.listPromotions())[0]).toMatchObject({ active: false, createdBy: 'Admin' });
  });

  it('rechaza pagos que no cubren el total', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    await expect(r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: 1 }] })).rejects.toThrow(/total/);
    expect(await r.listSales()).toHaveLength(0);
  });

  it('puede bloquear stock negativo', async () => {
    const r = make(false);
    const a = SEED_PRODUCTS[0];
    const q = a.stock + 1;
    await expect(r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: q }], payments: [{ method: 'tarjeta', amountCents: a.priceCents * q }] })).rejects.toThrow(/Stock/);
  });

  it('ingreso de mercadería suma stock con movimiento', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    const m = await r.addStockMovement({ productId: a.id, type: 'purchase', quantity: 5, user: 'admin' });
    expect(m.stockAfter).toBe(a.stock + 5);
  });

  it('no permite códigos de barras duplicados', async () => {
    const r = make();
    await expect(r.saveProduct({ barcode: SEED_PRODUCTS[0].barcode, name: 'X', priceCents: 100, unit: 'und', active: true }, 'admin')).rejects.toThrow(/ya es/);
  });
});

describe('migración de datos guardados', () => {
  it('lleva la versión 1 a la actual sin perder ventas', () => {
    const v1 = { version: 1, products: [], customers: [], sales: [{ id: 's1' }], movements: [], nextSaleNumber: 2 };
    const m = migrateState(v1);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.adminPinHash).toBeNull();
    expect(m.priceChanges).toEqual([]);
    expect(m.settings.businessName).toBe('Mi Tienda');
    expect(m.sales).toHaveLength(1);
    expect(m.promotions).toEqual([]);
  });
  it('lee datos viejos desde el almacenamiento y los guarda migrados', async () => {
    const store = new MemoryStore();
    store.setItem('pos-app/state/v1', JSON.stringify({ version: 1, products: [], customers: [], sales: [], movements: [], nextSaleNumber: 1 }));
    const r = new LocalRepository(store);
    expect(await r.getAdminPinHash()).toBeNull();
    expect(JSON.parse(store.getItem('pos-app/state/v1')!).version).toBe(SCHEMA_VERSION);
  });
  it('guarda el hash del PIN', async () => {
    const r = make();
    await r.setAdminPinHash('a'.repeat(64));
    expect(await r.getAdminPinHash()).toBe('a'.repeat(64));
    await expect(r.setAdminPinHash('nope')).rejects.toThrow();
  });
});

describe('productos (ERP básico)', () => {
  it('guarda historial cuando cambia el precio y no cuando no cambia', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    await r.saveProduct({ ...a, priceCents: a.priceCents + 50 }, 'admin');
    await r.saveProduct({ ...a, priceCents: a.priceCents + 50, name: 'Otro nombre' }, 'admin');
    await r.saveProduct({ ...a, priceCents: a.priceCents + 100 }, 'ana');
    const h = await r.listPriceChanges(a.id);
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ oldPriceCents: a.priceCents + 50, newPriceCents: a.priceCents + 100, user: 'ana' });
  });
  it('editar no cambia el stock', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    const p = await r.saveProduct({ ...a, stock: 999 }, 'admin');
    expect(p.stock).toBe(a.stock);
  });
  it('desactivar oculta el producto en la caja pero conserva su código', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    await r.saveProduct({ ...a, active: false }, 'admin');
    expect(await r.findProductByBarcode(a.barcode)).toBeNull();
    expect((await r.listProducts()).find((p) => p.id === a.id)?.active).toBe(false);
    await expect(r.saveProduct({ barcode: a.barcode, name: 'Nuevo', priceCents: 1, unit: 'und', active: true }, 'admin')).rejects.toThrow(/ya es/);
  });
  it('guarda categoría y costo, y los quita si se borran', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    let p = await r.saveProduct({ ...a, category: ' Abarrotes ', costCents: 300 }, 'admin');
    expect(p).toMatchObject({ category: 'Abarrotes', costCents: 300 });
    p = await r.saveProduct({ id: a.id, barcode: a.barcode, name: a.name, priceCents: a.priceCents, unit: 'und', active: true }, 'admin');
    expect(p.category).toBeUndefined();
    expect(p.costCents).toBeUndefined();
  });
  it('producto nuevo con stock inicial deja movimiento', async () => {
    const r = make();
    const p = await r.saveProduct({ barcode: '123', name: 'Nuevo', priceCents: 100, unit: 'und', active: true, stock: 7 }, 'admin');
    expect(p.stock).toBe(7);
    expect((await r.listMovements(p.id))[0]).toMatchObject({ type: 'purchase', quantity: 7 });
  });
});

describe('recepción de mercadería', () => {
  it('suma stock con un movimiento por línea y la nota del documento', async () => {
    const r = make();
    const [a, b] = SEED_PRODUCTS;
    const ms = await r.registerReceipt({ lines: [{ productId: a.id, quantity: 12 }, { productId: b.id, quantity: 6 }], supplier: 'Dist. Sur', document: 'G001-9', user: 'admin' });
    expect(ms).toHaveLength(2);
    expect(ms[0]).toMatchObject({ type: 'purchase', quantity: 12, stockAfter: a.stock + 12, note: 'Recepción · Dist. Sur · doc. G001-9' });
    expect((await r.listProducts()).find((p) => p.id === b.id)!.stock).toBe(b.stock + 6);
    expect(ms[0].receipt).toMatchObject({ supplier: 'Dist. Sur', document: 'G001-9' });
    expect(ms[1].receipt!.id).toBe(ms[0].receipt!.id);
  });
  it('no guarda nada si una línea es inválida', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    await expect(r.registerReceipt({ lines: [{ productId: a.id, quantity: 2 }, { productId: 'nope', quantity: 1 }], user: 'admin' })).rejects.toThrow();
    expect((await r.listProducts()).find((p) => p.id === a.id)!.stock).toBe(a.stock);
  });
});

describe('configuración guardada', () => {
  it('devuelve valores por defecto y guarda cambios validados', async () => {
    const r = make();
    expect((await r.getSettings()).businessName).toBe('Mi Tienda');
    const saved = await r.saveSettings({ ...(await r.getSettings()), businessName: '  Bodega Rosita ', ruc: '20100070970' });
    expect(saved.businessName).toBe('Bodega Rosita');
    expect((await r.getSettings()).ruc).toBe('20100070970');
    await expect(r.saveSettings({ ...saved, ruc: '123' })).rejects.toThrow(/RUC/);
    const withLogo = await r.saveSettings({ ...saved, logo: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(withLogo.logo).toMatch(/^data:image\/png/);
    const bad = await r.saveSettings({ ...saved, logo: 'data:text/html;base64,PGh0bWw+' });
    expect(bad.logo).toBeNull();
    expect((await r.getSettings()).ruc).toBe('20100070970');
  });
});

describe('anular venta', () => {
  async function sell(r: LocalRepository) {
    const [a, b] = SEED_PRODUCTS;
    const total = a.priceCents * 3 + b.priceCents;
    return r.registerSale({ cashier: 'Caja 1', customer: null, lines: [{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: total }] });
  }
  const stockOf = async (r: LocalRepository, id: string) => (await r.listProducts()).find((p) => p.id === id)!.stock;

  it('devuelve el stock, deja movimientos void y guarda motivo y usuario', async () => {
    const r = make();
    const [a, b] = SEED_PRODUCTS;
    const sale = await sell(r);
    expect(await stockOf(r, a.id)).toBe(a.stock - 3);
    const v = await r.voidSale(sale.id, '  cliente se arrepintió ', 'Admin');
    expect(v.status).toBe('voided');
    expect(v.voided).toMatchObject({ reason: 'cliente se arrepintió', user: 'Admin' });
    expect(await stockOf(r, a.id)).toBe(a.stock);
    expect(await stockOf(r, b.id)).toBe(b.stock);
    const voids = (await r.listMovements()).filter((m) => m.type === 'void');
    expect(voids.map((m) => m.quantity).sort()).toEqual([1, 3]);
    expect(voids.every((m) => m.saleId === sale.id && m.user === 'Admin')).toBe(true);
    expect((await r.listSales())[0].status).toBe('voided');
  });

  it('no permite anular dos veces ni sin motivo', async () => {
    const r = make();
    const sale = await sell(r);
    await expect(r.voidSale(sale.id, '', 'Admin')).rejects.toThrow('motivo');
    await r.voidSale(sale.id, 'error de cobro', 'Admin');
    await expect(r.voidSale(sale.id, 'otra vez', 'Admin')).rejects.toThrow('ya estaba anulada');
    expect((await r.listMovements()).filter((m) => m.type === 'void')).toHaveLength(2);
    await expect(r.voidSale('nope', 'x y z', 'Admin')).rejects.toThrow('no encontrada');
  });
});

describe('devolución parcial', () => {
  const [a, b] = SEED_PRODUCTS;
  async function sell(r: LocalRepository) {
    const total = a.priceCents * 3 + b.priceCents;
    return r.registerSale({ cashier: 'Caja 1', customer: null, lines: [{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: total }] });
  }
  const stockOf = async (r: LocalRepository, id: string) => (await r.listProducts()).find((p) => p.id === id)!.stock;

  it('reingresa unidades, calcula el reembolso al precio de la venta y deja movimiento return', async () => {
    const r = make();
    const sale = await sell(r);
    const after = await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 2 }], reason: 'vencido', refundMethod: 'efectivo', user: 'Admin' });
    expect(after.returns).toHaveLength(1);
    expect(after.returns![0]).toMatchObject({ refundCents: a.priceCents * 2, refundMethod: 'efectivo', reason: 'vencido' });
    expect(await stockOf(r, a.id)).toBe(a.stock - 1);
    const ret = (await r.listMovements(a.id)).find((m) => m.type === 'return')!;
    expect(ret).toMatchObject({ quantity: 2, saleId: sale.id });
  });

  it('no deja devolver más de lo vendido, sumando devoluciones anteriores', async () => {
    const r = make();
    const sale = await sell(r);
    await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 2 }], reason: 'vencido', refundMethod: 'efectivo', user: 'Admin' });
    await expect(r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 2 }], reason: 'otra', refundMethod: 'efectivo', user: 'Admin' })).rejects.toThrow('solo se pueden devolver 1');
    await expect(r.returnItems({ saleId: sale.id, lines: [{ productId: 'p9x', quantity: 1 }], reason: 'otra', refundMethod: 'efectivo', user: 'Admin' })).rejects.toThrow('no está en la venta');
    await expect(r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 0 }], reason: 'otra', refundMethod: 'efectivo', user: 'Admin' })).rejects.toThrow('Indica');
  });

  it('anular después de una devolución solo reingresa lo que quedaba', async () => {
    const r = make();
    const sale = await sell(r);
    await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 2 }], reason: 'vencido', refundMethod: 'efectivo', user: 'Admin' });
    await r.voidSale(sale.id, 'error', 'Admin');
    expect(await stockOf(r, a.id)).toBe(a.stock);
    expect(await stockOf(r, b.id)).toBe(b.stock);
    await expect(r.returnItems({ saleId: sale.id, lines: [{ productId: b.id, quantity: 1 }], reason: 'tarde', refundMethod: 'efectivo', user: 'Admin' })).rejects.toThrow('vigente');
  });
});

describe('stock mínimo (esquema v5)', () => {
  it('migra productos guardados sin minStock a 0 y conserva el resto', () => {
    const v4 = { version: 4, products: [{ id: 'x', barcode: '1', name: 'Viejo', priceCents: 100, stock: 3, unit: 'und', active: true }, { id: 'y', barcode: '2', name: 'Con', priceCents: 1, stock: 1, unit: 'und', active: true, minStock: 4 }], customers: [], sales: [], movements: [], nextSaleNumber: 1, adminPinHash: null, priceChanges: [] };
    const m = migrateState(v4);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.products.map((p) => p.minStock)).toEqual([0, 4]);
    expect(m.products[0].name).toBe('Viejo');
  });
  it('guarda el mínimo, lo conserva si no se envía y valida', async () => {
    const r = make();
    const [a] = SEED_PRODUCTS;
    let p = await r.saveProduct({ ...a, minStock: 12 }, 'admin');
    expect(p.minStock).toBe(12);
    const { minStock: _m, ...withoutMin } = a;
    p = await r.saveProduct(withoutMin, 'admin');
    expect(p.minStock).toBe(12);
    await expect(r.saveProduct({ ...a, minStock: -1 }, 'admin')).rejects.toThrow('mínimo');
    expect((await r.saveProduct({ barcode: '999', name: 'N', priceCents: 1, unit: 'und', active: true }, 'admin')).minStock).toBe(0);
  });
});

describe('importación de productos', () => {
  it('crea todos con su stock inicial como ingreso, o ninguno si uno falla', async () => {
    const r = make();
    const before = (await r.listProducts()).length;
    const ok = await r.importProducts([
      { barcode: '9001', name: 'Uno', priceCents: 100, unit: 'und', active: true, stock: 4 },
      { barcode: '9002', name: 'Dos', priceCents: 200, unit: 'und', active: true },
    ], 'admin');
    expect(ok).toHaveLength(2);
    expect((await r.listProducts()).length).toBe(before + 2);
    const mv = await r.listMovements(ok[0].id);
    expect(mv).toMatchObject([{ type: 'purchase', quantity: 4, note: 'Stock inicial (importación)' }]);
    await expect(r.importProducts([
      { barcode: '9003', name: 'Tres', priceCents: 100, unit: 'und', active: true },
      { barcode: '9001', name: 'Repetido', priceCents: 100, unit: 'und', active: true },
    ], 'admin')).rejects.toThrow(/Producto 2 \(9001\).*ya es/);
    expect((await r.listProducts()).length).toBe(before + 2);
  });
});

describe('granel (kg)', () => {
  it('encuentra por PLU, vende con decimales y el stock queda redondeado a gramos', async () => {
    const r = make();
    const kg = SEED_PRODUCTS.find((p) => p.unit === 'kg')!;
    expect((await r.findProductByPlu(kg.plu!))?.id).toBe(kg.id);
    expect(await r.findProductByPlu('99999')).toBeNull();
    const total = Math.round(kg.priceCents * 0.335);
    await r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: kg.id, quantity: 0.335 }], payments: [{ method: 'efectivo', amountCents: total }] });
    await r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: kg.id, quantity: 0.1 }], payments: [{ method: 'efectivo', amountCents: Math.round(kg.priceCents * 0.1) }] });
    expect((await r.listProducts()).find((p) => p.id === kg.id)!.stock).toBe(kg.stock - 0.435);
  });
  it('valida el PLU: formato, único y solo para productos por kg', async () => {
    const r = make();
    const kg = SEED_PRODUCTS.find((p) => p.unit === 'kg')!;
    await expect(r.saveProduct({ barcode: '777', name: 'X', priceCents: 1, unit: 'kg', active: true, plu: '12' }, 'a')).rejects.toThrow('4 a 6');
    await expect(r.saveProduct({ barcode: '777', name: 'X', priceCents: 1, unit: 'kg', active: true, plu: kg.plu }, 'a')).rejects.toThrow('ya es');
    const p = await r.saveProduct({ barcode: '778', name: 'Y', priceCents: 1, unit: 'und', active: true, plu: '1234' }, 'a');
    expect(p.plu).toBeUndefined();
  });
});

describe('descuentos con motivo', () => {
  const [a, b] = SEED_PRODUCTS;
  it('aplica descuento por línea y a la venta, recalcula el IGV y guarda motivo y usuario', async () => {
    const r = make();
    const gross = a.priceCents * 2 + b.priceCents;
    const lineDisc = Math.round(a.priceCents * 2 * 0.1);
    const afterLines = gross - lineDisc;
    const total = afterLines - 100;
    const sale = await r.registerSale({
      cashier: 'Caja 1',
      customer: null,
      lines: [{ productId: a.id, quantity: 2, discount: { kind: 'percent', value: 10, reason: 'fecha próxima', approvedBy: 'Admin' } }, { productId: b.id, quantity: 1 }],
      saleDiscount: { kind: 'amount', value: 100, reason: 'cliente frecuente' },
      payments: [{ method: 'yape', amountCents: total }],
    });
    expect(sale.totalCents).toBe(total);
    expect(sale.subtotalCents + sale.taxCents).toBe(total);
    expect(sale.subtotalCents).toBe(Math.round(total / 1.18));
    expect(sale.lines[0].lineTotalCents).toBe(a.priceCents * 2);
    expect(sale.lines[0].discount).toMatchObject({ cents: lineDisc, reason: 'fecha próxima', user: 'Admin' });
    expect(sale.discount).toMatchObject({ cents: 100, reason: 'cliente frecuente', user: 'Caja 1' });
  });

  it('rechaza descuentos sin motivo o mayores que el importe', async () => {
    const r = make();
    const base = { cashier: 'c', customer: null, payments: [{ method: 'yape' as const, amountCents: 1 }] };
    await expect(r.registerSale({ ...base, lines: [{ productId: a.id, quantity: 1, discount: { kind: 'amount', value: 50, reason: '' } }] })).rejects.toThrow(/motivo/);
    await expect(r.registerSale({ ...base, lines: [{ productId: a.id, quantity: 1 }], saleDiscount: { kind: 'amount', value: a.priceCents + 1, reason: 'error' } })).rejects.toThrow(/mayor/);
    await expect(r.registerSale({ ...base, lines: [{ productId: a.id, quantity: 1, discount: { kind: 'percent', value: 10, reason: 'xyz' } }, { productId: a.id, quantity: 1 }] })).rejects.toThrow(/repetido/);
  });

  it('la devolución reembolsa lo que se pagó con descuento, y las parciales suman lo pagado', async () => {
    const r = make();
    const gross = a.priceCents * 3 + b.priceCents;
    const total = gross - 333;
    const sale = await r.registerSale({ cashier: 'c', customer: null, lines: [{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }], saleDiscount: { kind: 'amount', value: 333, reason: 'promo' }, payments: [{ method: 'efectivo', amountCents: total }] });
    let s = await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 1 }], reason: 'roto', refundMethod: 'efectivo', user: 'Admin' });
    s = await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }], reason: 'roto', refundMethod: 'efectivo', user: 'Admin' });
    const refunded = s.returns!.reduce((x, y) => x + y.refundCents, 0);
    expect(refunded).toBe(total);
    expect(s.returns![0].refundCents).toBeLessThan(a.priceCents);
  });
});

describe('turnos de caja (esquema v6)', () => {
  const [a] = SEED_PRODUCTS;
  const clock = () => {
    let t = Date.parse('2026-12-16T13:00:00Z');
    return { now: () => new Date((t += 60_000)) };
  };
  it('abre con fondo, cuenta efectivo neto del turno y guarda la diferencia con nota', async () => {
    let n = 0;
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, ...clock() });
    expect(await r.getOpenShift()).toBeNull();
    await r.openShift({ openingFloatCents: 5000, user: 'Ana' });
    await expect(r.openShift({ openingFloatCents: 0, user: 'Ana' })).rejects.toThrow(/Ya hay un turno/);
    const s1 = await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: a.id, quantity: 2 }], payments: [{ method: 'efectivo', amountCents: a.priceCents * 2, receivedCents: 2000, changeCents: 2000 - a.priceCents * 2 }] });
    await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: a.priceCents }] });
    await r.returnItems({ saleId: s1.id, lines: [{ productId: a.id, quantity: 1 }], reason: 'roto', refundMethod: 'efectivo', user: 'Admin' });
    const expected = 5000 + a.priceCents * 2 - a.priceCents;
    await expect(r.closeShift({ countedCents: expected - 100, user: 'Ana' })).rejects.toThrow(/nota/);
    const closed = await r.closeShift({ countedCents: expected - 100, note: 'vuelto mal dado', user: 'Ana' });
    expect(closed.closed).toMatchObject({ expectedCents: expected, countedCents: expected - 100, differenceCents: -100, salesCount: 2, note: 'vuelto mal dado', by: 'Ana' });
    expect(await r.getOpenShift()).toBeNull();
    await expect(r.closeShift({ countedCents: 0, user: 'Ana' })).rejects.toThrow(/No hay un turno/);
  });

  it('la recepción guarda el vencimiento de cada línea', async () => {
    const r = new LocalRepository(new MemoryStore(), clock());
    const [p, q] = await r.listProducts();
    const moves = await r.registerReceipt({ lines: [{ productId: p.id, quantity: 5, expiresOn: '2027-01-10' }, { productId: q.id, quantity: 2 }], user: 'Admin' });
    expect(moves.map((m) => m.expiresOn)).toEqual(['2027-01-10', undefined]);
    await expect(r.registerReceipt({ lines: [{ productId: p.id, quantity: 1, expiresOn: '10/01/2027' }], user: 'Admin' })).rejects.toThrow('Fecha de vencimiento inválida');
  });

  it('guarda en la línea el costo que tenía el producto al vender', async () => {
    const r = new LocalRepository(new MemoryStore(), clock());
    const p = (await r.listProducts())[0];
    await r.saveProduct({ ...p, costCents: 321 }, 'Admin');
    const sold = await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: p.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: p.priceCents }] });
    expect(sold.lines[0].unitCostCents).toBe(321);
    await r.saveProduct({ ...p, costCents: 400 }, 'Admin');
    expect((await r.listSales())[0].lines[0].unitCostCents).toBe(321);
    const q = (await r.listProducts())[1];
    const other = await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: q.id, quantity: 1 }], payments: [{ method: 'yape', amountCents: q.priceCents }] });
    expect('unitCostCents' in other.lines[0]).toBe(q.costCents != null);
  });

  it('cierra el turno con conteo por billetes y monedas, que se guarda con el turno', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store, clock());
    await r.openShift({ openingFloatCents: 5000, user: 'Ana' });
    await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: a.priceCents }] });
    const expected = 5000 + a.priceCents;
    await expect(r.closeShift({ countedCents: expected, user: 'Ana', count: { '5000': 1 } })).rejects.toThrow(/no suma/);
    await expect(r.closeShift({ countedCents: 5000, user: 'Ana', count: { '3': 1 } })).rejects.toThrow(/Denominación/);
    // Fondo: un billete de 50; la venta: el resto en monedas de 0.10.
    const count = { '5000': 1, '10': a.priceCents / 10 };
    const closed = await r.closeShift({ countedCents: expected, user: 'Ana', count });
    expect(closed.closed).toMatchObject({ differenceCents: 0, count });
    const again = new LocalRepository(store);
    expect((await again.listShifts())[0].closed!.count).toEqual(count);
  });

  it('las ventas de antes del turno no cuentan y el historial va del más reciente al más antiguo', async () => {
    let n = 0;
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, ...clock() });
    await r.registerSale({ cashier: 'Ana', customer: null, lines: [{ productId: a.id, quantity: 1 }], payments: [{ method: 'efectivo', amountCents: a.priceCents }] });
    await r.openShift({ openingFloatCents: 1000, user: 'Ana' });
    const first = await r.closeShift({ countedCents: 1000, user: 'Ana' });
    expect(first.closed).toMatchObject({ differenceCents: 0, salesCount: 0 });
    await r.openShift({ openingFloatCents: 2000, user: 'Luis' });
    const list = await r.listShifts();
    expect(list.map((x) => x.openedBy)).toEqual(['Luis', 'Ana']);
    await expect(r.openShift({ openingFloatCents: -1, user: 'x' })).rejects.toThrow();
  });

  it('migra datos v5 agregando la lista de turnos vacía', () => {
    const m = migrateState({ version: 5, products: [], customers: [], sales: [], movements: [], nextSaleNumber: 1, adminPinHash: null, priceChanges: [] });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.shifts).toEqual([]);
  });
});

describe('migración a la versión 21 (bloque 193: quién registró cada producto)', () => {
  it('recupera quién y cuándo de la nota «Creó…»; los demás quedan sin dato; lo raro guardado se descarta', () => {
    const base = { customers: [], sales: [], movements: [], nextSaleNumber: 1, adminPinHash: null, priceChanges: [] };
    const p = (id: string, barcode: string, extra: Record<string, unknown> = {}) => ({ id, barcode, name: `P${id}`, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...extra });
    const m = migrateState({
      version: 20,
      ...base,
      products: [p('1', '7750000000011'), p('2', '7750000000028'), p('3', '7750000000035', { audit: { createdBy: '', createdVia: 'magia' } })],
      activity: [{ id: 'a', at: '2026-12-10T15:00:00.000Z', user: 'Ana', kind: 'producto', detail: 'Creó P1 (código 7750000000011, S/ 1.00)' }],
    });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.products[0].audit).toEqual({ createdAt: '2026-12-10T15:00:00.000Z', createdBy: 'Ana' });
    expect(m.products[1]).not.toHaveProperty('audit');
    expect(m.products[2]).not.toHaveProperty('audit');
  });

  it('un producto nuevo después de migrar ya nace con su registro', async () => {
    const r = new LocalRepository(new MemoryStore());
    const created = await r.saveProduct({ barcode: '7751271001342', name: 'Nuevo', priceCents: 200, unit: 'und', active: true }, 'Luis', { via: 'voz' });
    expect(created.audit).toMatchObject({ createdBy: 'Luis', createdVia: 'voz' });
    expect(r.exportState().products.find((x) => x.id === created.id)?.audit?.createdBy).toBe('Luis');
  });
});
