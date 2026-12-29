import { describe, expect, it } from 'vitest';
import { matchSupplierLine, presentationClash, presentationOf, supplierCodeKey } from './productMatch';
import type { Product } from './types';

const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id, barcode: `20000000000${id.padStart(2, '0')}`, name, priceCents: 300, stock: 10, unit: 'und', active: true, minStock: 0, ...extra,
});
const catalog: Product[] = [
  prod('1', 'Gaseosa', { brand: 'Coca Cola', content: '500 ml', barcode: '7750182000123' }),
  prod('2', 'Gaseosa', { brand: 'Coca Cola', content: '3 L' }),
  prod('3', 'Inca Kola sin azúcar 500 ml'),
  prod('4', 'Galleta Soda Field', { active: false }),
];

describe('unir línea del proveedor con un producto (bloque 253)', () => {
  it('presentación normalizada: 500 ML = 0.5 LT = 500ML = 500MLX12', () => {
    for (const t of ['COCA COLA 500 ML.', 'COCA COLA PET 0.5 LT.', 'GASEOSA COCA COLA 500ML', 'FANTA PET 500MLX12 RF', 'COCA COLA 0,5 LT']) expect(presentationOf(t)).toEqual({ amount: 500, unit: 'ml' });
  });

  it('1) código de barras manda; 2) código del proveedor ya asociado', () => {
    expect(matchSupplierLine({ code: '7750182000123', description: 'CUALQUIER COSA' }, catalog)).toMatchObject({ level: 'ean', confidence: 'alta' });
    const codes = new Map([[supplierCodeKey('20557079441', 'pc-01'), '2']]);
    const m = matchSupplierLine({ code: 'PC-01', description: 'CC 3LT' }, catalog, { supplierRuc: '20557079441', supplierCodes: codes });
    expect(m).toMatchObject({ level: 'codigo-proveedor', confidence: 'alta' });
    expect(m!.product.id).toBe('2');
    expect(matchSupplierLine({ code: 'PC-01', description: 'CC 3LT' }, catalog, { supplierRuc: 'otro', supplierCodes: codes })).toBeNull();
  });

  it('3) marca + producto + presentación: las tres maneras de escribir la de 500 ml van a la de 500 ml', () => {
    for (const d of ['COCA COLA 500 ML. GASEOSA', 'GASEOSA COCA COLA PET 0.5 LT.', 'GASEOSA COCA COLA 500ML']) {
      const m = matchSupplierLine({ description: d }, catalog);
      expect(m, d).toMatchObject({ level: 'marca-presentacion', confidence: 'alta' });
      expect(m!.product.id).toBe('1');
    }
    expect(matchSupplierLine({ description: 'GASEOSA COCA COLA 3LT' }, catalog)!.product.id).toBe('2');
  });

  it('nunca une una presentación o variante distinta, ni un «PERSONAL» que no dice cuánto trae', () => {
    expect(matchSupplierLine({ description: 'GASEOSA COCA COLA PERSONAL' }, catalog)).toBeNull();
    expect(presentationClash('COCA COLA 3 L', catalog[0])).toMatch(/presentación distinta/);
    expect(presentationClash('INCA KOLA 500 ML', catalog[2])).toBeNull();
    expect(matchSupplierLine({ description: 'INCA KOLA 500 ML' }, [prod('5', 'Inca Kola 500 ml')])).toMatchObject({ level: 'nombre' });
    expect(presentationClash('INCA KOLA 500 ML', prod('6', 'Inca Kola zero 500 ml'))).toBeNull();
    expect(presentationClash('INCA KOLA ZERO 500 ML', prod('7', 'Inca Kola 500 ml'))).toMatch(/variante/);
  });

  it('4) por nombre también encuentra inactivos (los de la plantilla esperan su costo)', () => {
    expect(matchSupplierLine({ description: 'GALLETA SODA FIELD X6' }, catalog)!.product.id).toBe('4');
  });
});
