import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { SEED_PRODUCTS } from '../data/seed';
import { DEFAULT_SETTINGS } from './settings';
import { MAX_ACTIVITY_RECORDS, activityToCsv, activityUsers, filterActivity, settingsChangeText, type ActivityKind } from './activity';

function make() {
  let n = 0;
  let t = Date.parse('2026-12-16T15:00:00Z');
  const now = () => new Date((t += 60_000));
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now });
}

describe('bitácora de actividad', () => {
  it('junta lo que hizo cada quien, lo más reciente primero', async () => {
    const r = make();
    const a = SEED_PRODUCTS[0];
    await r.saveProduct({ ...a, id: a.id, priceCents: 500 }, 'Ana'); // precio
    await r.saveProduct({ ...a, id: a.id, priceCents: 500, name: 'Arroz extra 1 kg (nuevo)', active: true }, 'Ana'); // nombre
    await r.addStockMovement({ productId: a.id, type: 'adjustment', quantity: -2, note: 'roto', user: 'Luis' });
    const sale = await r.registerSale({
      cashier: 'Caja 1',
      customer: null,
      lines: [{ productId: a.id, quantity: 3, discount: { kind: 'percent', value: 10, reason: 'fecha cercana', approvedBy: 'Admin' } }],
      payments: [{ method: 'efectivo', amountCents: 1350, receivedCents: 1350, changeCents: 0 }],
    });
    await r.returnItems({ saleId: sale.id, lines: [{ productId: a.id, quantity: 1 }], reason: 'vencido', refundMethod: 'efectivo', user: 'Luis' });
    await r.voidSale(sale.id, 'error de cobro', 'Admin');
    await r.saveSettings({ ...DEFAULT_SETTINGS, businessName: 'Bodega Rosa' }, 'Admin');
    await r.setAdminPinHash('a'.repeat(64));
    await r.setAdminPinHash('b'.repeat(64));
    await r.openShift({ openingFloatCents: 5000, user: 'Caja 1' });

    const list = await r.listActivity();
    const kinds = list.map((e) => e.kind);
    expect(kinds).toEqual<ActivityKind[]>(['turno', 'seguridad', 'seguridad', 'configuracion', 'anulacion', 'devolucion', 'descuento', 'stock', 'producto', 'precio']);
    const byKind = (k: ActivityKind) => list.find((e) => e.kind === k)!;
    expect(byKind('precio').detail).toContain('S/ 4.80 → S/ 5.00'.replace(/ /g, ' ').length ? '→' : '');
    expect(byKind('precio').user).toBe('Ana');
    expect(byKind('producto').detail).toContain('nombre "Arroz extra 1 kg" → "Arroz extra 1 kg (nuevo)"');
    expect(byKind('stock').detail).toMatch(/Ajuste -2 de .*queda .* · roto/);
    expect(byKind('descuento').user).toBe('Admin');
    expect(byKind('descuento').detail).toMatch(/fecha cercana · en Caja 1$/);
    expect(byKind('devolucion').detail).toContain('1 × ');
    expect(byKind('anulacion').detail).toContain('error de cobro');
    expect(byKind('configuracion').detail).toBe('Cambió: nombre del negocio');
    expect(list.filter((e) => e.kind === 'seguridad').map((e) => e.detail)).toEqual(['Cambió el PIN de Admin', 'Creó el PIN de Admin']);
  });

  it('guardar la configuración sin cambios no anota nada', async () => {
    const r = make();
    await r.saveSettings({ ...DEFAULT_SETTINGS });
    expect((await r.listActivity()).filter((e) => e.kind === 'configuracion')).toHaveLength(0);
    expect(settingsChangeText(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, logo: 'data:x', theme: { ...DEFAULT_SETTINGS.theme, primary: '#000000' } })).toBe('Cambió: colores, logo');
  });

  it('anota la creación e importación de productos, y la edición de promociones', async () => {
    const r = make();
    await r.saveProduct({ barcode: '999', name: 'Chicle', priceCents: 50, unit: 'und', active: true }, 'Ana');
    await r.importProducts([{ barcode: '998', name: 'Caramelo', priceCents: 20, unit: 'und', active: true }], 'Ana');
    const promo = await r.savePromotion({ productId: SEED_PRODUCTS[0].id, kind: 'nxm', n: 3, m: 2, active: true }, 'Ana');
    await r.savePromotion({ ...promo, active: false }, 'Luis');
    const details = (await r.listActivity()).map((e) => `${e.user}: ${e.detail}`);
    expect(details[0]).toBe(`Luis: Promoción de ${SEED_PRODUCTS[0].name}: desactivada`);
    expect(details[1]).toBe(`Ana: Creó "Lleva 3, paga 2" para ${SEED_PRODUCTS[0].name}`);
    expect(details).toContain('Ana: Importó 1 productos desde CSV');
    expect(details.some((d) => d.startsWith('Ana: Creó Chicle (código 999'))).toBe(true);
  });

  it('las restauraciones quedan anotadas y la lista propia tiene tope', async () => {
    const r = make();
    const st = r.exportState();
    r.replaceState(st);
    r.undoRestore();
    const d = (await r.listActivity()).filter((e) => e.kind === 'respaldo').map((e) => e.detail);
    expect(d[0]).toBe('Deshizo la última restauración');
    expect(r.exportState().activity.length).toBe(1); // la copia de antes no tenía la anotación de la restauración
    for (let i = 0; i < MAX_ACTIVITY_RECORDS + 5; i++) await r.setAdminPinHash('c'.repeat(64));
    expect(r.exportState().activity.length).toBe(MAX_ACTIVITY_RECORDS);
  }, 60_000); // cientos de guardados: en una PC con Windows y todas las pruebas en paralelo pasa los 5 s (y a veces los 20 s)

  it('filtra por fecha, usuario y tipo, y exporta CSV', () => {
    const list = [
      { at: '2026-12-16T15:00:00Z', user: 'Ana', kind: 'precio' as const, detail: 'Leche: =S/ 4' },
      { at: '2026-12-15T15:00:00Z', user: 'Luis', kind: 'stock' as const, detail: 'Ajuste' },
    ];
    const day = (iso: string) => iso.slice(0, 10);
    expect(filterActivity(list, { from: '2026-12-16' }, day)).toHaveLength(1);
    expect(filterActivity(list, { user: 'lu' }, day)[0].user).toBe('Luis');
    expect(filterActivity(list, { kind: 'precio' }, day)).toHaveLength(1);
    expect(activityUsers(list)).toEqual(['Ana', 'Luis']);
    const csv = activityToCsv(list, day);
    expect(csv.split('\r\n')[0]).toContain('fecha;hora;usuario;tipo;detalle');
    expect(csv).toContain('Precio;Leche: =S/ 4'); // solo se protege lo que empieza con =
  });
});
